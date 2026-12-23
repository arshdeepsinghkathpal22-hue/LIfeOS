"""Local accounts, session expiration and password reauthentication."""
import hashlib
import re
import secrets
import sqlite3
from database import begin, postgres_connection, postgres_scope
import time
import uuid
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass

from argon2 import PasswordHasher
from argon2.exceptions import VerificationError

SESSION_COOKIE = "lifegraph_session"
SESSION_SECONDS = 12 * 3600
IDLE_SECONDS = 30 * 60
VERIFY_SECONDS = 5 * 60
FAIL_WINDOW = 15 * 60
PASSWORDS = PasswordHasher(time_cost=3, memory_cost=65536, parallelism=2)
USERNAME = re.compile(r"[a-z0-9][a-z0-9._-]{2,39}\Z")
TOKEN = re.compile(r"[A-Za-z0-9_-]{43}\Z")
WORKSPACE = re.compile(r"[a-f0-9]{32}\Z")
current_workspace = ContextVar("lifegraph_workspace", default="")
current_session = ContextVar("lifegraph_session", default=None)


@dataclass(frozen=True)
class Session:
    token_hash: str
    user_id: str
    username: str
    workspace: str
    verified_until: int

    def verified(self, now=None):
        return self.verified_until > (int(time.time()) if now is None else now)


class AccessError(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


class Security:
    def __init__(self, root, required=False, clock=lambda: int(time.time()), database_url=None):
        self.root = root
        self.required = required
        self.clock = clock
        self.dummy = None
        self.database_url = database_url

    @staticmethod
    def ensure_schema(connection):
        for statement in """
          CREATE TABLE IF NOT EXISTS accounts(user_id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE,
             password_hash TEXT NOT NULL, workspace TEXT NOT NULL UNIQUE);
          CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES accounts(user_id) ON DELETE CASCADE,
             expiry BIGINT NOT NULL, last_seen BIGINT NOT NULL, verified_until BIGINT NOT NULL);
          CREATE TABLE IF NOT EXISTS login_failures(scope TEXT PRIMARY KEY, attempts INTEGER NOT NULL, since BIGINT NOT NULL);
          CREATE TABLE IF NOT EXISTS account_flags(id INTEGER PRIMARY KEY CHECK(id=1), enabled INTEGER NOT NULL);
          CREATE TABLE IF NOT EXISTS account_preferences(user_id TEXT PRIMARY KEY REFERENCES accounts(user_id) ON DELETE CASCADE,
             idle_minutes INTEGER NOT NULL);
        """.split(";"):
            if statement.strip():
                connection.execute(statement)

    @contextmanager
    def db(self):
        if self.database_url:
            with postgres_connection(self.database_url) as raw, postgres_scope(raw, "lifeos_accounts") as connection:
                connection.row_factory = sqlite3.Row
                self.ensure_schema(connection)
                yield connection
            return
        connection = sqlite3.connect(self.root / "accounts.sqlite3")
        connection.row_factory = sqlite3.Row
        try:
            connection.execute("PRAGMA foreign_keys=ON")
            with connection:
                self.ensure_schema(connection)
                yield connection
        finally:
            connection.close()

    def enabled(self):
        with self.db() as db:
            return self.required or db.execute("SELECT 1 FROM account_flags WHERE id=1").fetchone() is not None

    def workspaces(self):
        with self.db() as db:
            rows = db.execute("SELECT workspace FROM accounts").fetchall()
            if not rows and not self.required and not db.execute("SELECT 1 FROM account_flags WHERE id=1").fetchone():
                return [""]
            return [row[0] for row in rows]

    def workspace_file(self, key, legacy):
        if not key:
            return legacy
        if not WORKSPACE.fullmatch(key):
            raise AccessError("Workspace is unavailable.", 404)
        return self.root / ("workspace-" + key + ".sqlite3")

    def _credentials(self, username, password, register=False):
        name = username.strip().lower() if isinstance(username, str) else ""
        if not USERNAME.fullmatch(name) or not isinstance(password, str) or len(password) > 128:
            raise AccessError("Enter a valid account name and password.", 400 if register else 401)
        if register and len(password) < 12:
            raise AccessError("Use a password with at least 12 characters.")
        return name, password

    def register(self, username, password):
        name, password = self._credentials(username, password, True)
        digest = PASSWORDS.hash(password)
        userid = uuid.uuid4().hex
        with self.db() as db:
            begin(db, write=True)
            if db.execute("SELECT 1 FROM accounts WHERE username=?", (name,)).fetchone():
                raise AccessError("This account name is unavailable.", 409)
            # The first registration explicitly adopts the legacy local workspace.
            initialized = db.execute("SELECT 1 FROM account_flags WHERE id=1").fetchone()
            workspace = userid if initialized else ""
            db.execute("INSERT INTO accounts VALUES(?,?,?,?)", (userid, name, digest, workspace))
            db.execute("INSERT INTO account_flags VALUES(1,1) ON CONFLICT(id) DO NOTHING")
            return self.new_session(db, userid)

    def new_session(self, db, user_id):
        now = self.clock()
        token = secrets.token_urlsafe(32)
        db.execute("DELETE FROM sessions WHERE expiry<=? OR last_seen<=?", (now, now-IDLE_SECONDS))
        db.execute("INSERT INTO sessions VALUES(?,?,?,?,0)", (token_hash(token), user_id, now+SESSION_SECONDS, now))
        return token

    def _verify(self, digest, password):
        try:
            return PASSWORDS.verify(digest, password)
        except VerificationError:
            return False

    def _limited(self, db, scopes, now):
        for scope in scopes:
            failure = db.execute("SELECT attempts,since FROM login_failures WHERE scope=?", (scope,)).fetchone()
            ceiling = 30 if scope.startswith("peer:") else 5
            if failure and failure["since"] + FAIL_WINDOW > now and failure["attempts"] >= ceiling:
                raise AccessError("Too many attempts. Try again in 15 minutes.", 429)

    def _failure(self, db, scopes, now):
        db.execute("DELETE FROM login_failures WHERE since<=?", (now-FAIL_WINDOW,))
        db.executemany("INSERT INTO login_failures VALUES(?,1,?) "
                       "ON CONFLICT(scope) DO UPDATE SET attempts=login_failures.attempts+1", ((scope,now) for scope in scopes))

    def login(self, username, password, peer="local"):
        name, password = self._credentials(username, password)
        scopes = ("name:"+name, "peer:"+peer)
        with self.db() as db:
            begin(db, write=True)
            now = self.clock()
            self._limited(db, scopes, now)
            user = db.execute("SELECT * FROM accounts WHERE username=?", (name,)).fetchone()
            if not user and not self.dummy:
                self.dummy = PASSWORDS.hash(secrets.token_urlsafe())
            valid = self._verify(user["password_hash"] if user else self.dummy, password)
            if user and valid:
                db.execute("DELETE FROM login_failures WHERE scope=?", (scopes[0],))
                if PASSWORDS.check_needs_rehash(user["password_hash"]):
                    db.execute("UPDATE accounts SET password_hash=? WHERE user_id=?", (PASSWORDS.hash(password), user["user_id"]))
                return self.new_session(db, user["user_id"])
            self._failure(db, scopes, now)
        raise AccessError("Account name or password is incorrect.", 401)

    def session(self, token, touch=True):
        if not isinstance(token, str) or not TOKEN.fullmatch(token):
            return None
        digest = token_hash(token)
        now = self.clock()
        with self.db() as db:
            result = db.execute("""SELECT a.user_id,a.username,a.workspace,s.verified_until,s.last_seen
               FROM sessions s JOIN accounts a USING(user_id)
               LEFT JOIN account_preferences p ON p.user_id=a.user_id
               WHERE s.token_hash=? AND s.expiry>? AND s.last_seen>?-COALESCE(p.idle_minutes,30)*60""",
                                (digest,now,now)).fetchone()
            if not result:
                return None
            if touch and now-result["last_seen"] >= 60:
                db.execute("UPDATE sessions SET last_seen=? WHERE token_hash=?", (now,digest))
            return Session(digest,result["user_id"],result["username"],result["workspace"],result["verified_until"])

    def revoke(self, session):
        if session:
            with self.db() as db:
                db.execute("DELETE FROM sessions WHERE token_hash=?", (session.token_hash,))

    def verify(self, session, password, peer="local"):
        if not session or not isinstance(password, str) or not 1 <= len(password) <= 128:
            raise AccessError("Enter your account password.", 401)
        scopes = ("verify:"+session.user_id, "peer:"+peer)
        now = self.clock()
        with self.db() as db:
            begin(db, write=True)
            self._limited(db, scopes, now)
            row = db.execute("SELECT password_hash FROM accounts WHERE user_id=?", (session.user_id,)).fetchone()
            if row and self._verify(row[0], password):
                db.execute("DELETE FROM login_failures WHERE scope=?", (scopes[0],))
                db.execute("UPDATE sessions SET verified_until=? WHERE token_hash=?", (now+VERIFY_SECONDS,session.token_hash))
                return now+VERIFY_SECONDS
            self._failure(db, scopes, now)
        raise AccessError("Password is incorrect.", 401)

    def lock_vault(self, session):
        if session:
            with self.db() as db:
                db.execute("UPDATE sessions SET verified_until=0 WHERE token_hash=?", (session.token_hash,))

    def idle_minutes(self, session):
        if not session:
            return 30
        with self.db() as db:
            row = db.execute("SELECT idle_minutes FROM account_preferences WHERE user_id=?", (session.user_id,)).fetchone()
            return row[0] if row else 30

    def set_idle_minutes(self, session, minutes):
        if not session:
            raise AccessError("Sign in to change app lock preferences.",401)
        if type(minutes) is not int or minutes not in (5,15,30):
            raise AccessError("Choose an idle timeout of 5, 15, or 30 minutes.")
        with self.db() as db:
            db.execute("INSERT INTO account_preferences VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET idle_minutes=excluded.idle_minutes",
                       (session.user_id,minutes))
            db.execute("UPDATE sessions SET last_seen=? WHERE token_hash=?", (self.clock(),session.token_hash))

    def delete(self, session):
        with self.db() as db:
            db.execute("DELETE FROM accounts WHERE user_id=?", (session.user_id,))


def token_hash(value):
    return hashlib.sha256(value.encode("ascii")).hexdigest()
