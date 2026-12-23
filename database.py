"""Database connection scopes and the shared SQL parameter convention."""
import re
import sqlite3
from contextlib import contextmanager


class DatabaseUnavailable(RuntimeError):
    """A configured PostgreSQL database could not complete an operation."""


def postgres(db):
    return isinstance(db, PostgresConnection)


def workspace_schema(key):
    if not key:
        return "lifeos_local"
    if not re.fullmatch(r"[0-9a-f]{32}", key):
        raise ValueError("Invalid workspace identifier")
    return "lifeos_workspace_" + key


class NamedRow(tuple):
    def __new__(cls, columns, values):
        row = super().__new__(cls, values)
        row.columns = columns
        return row

    def __getitem__(self, key):
        return super().__getitem__(self.columns.index(key) if isinstance(key, str) else key)


class PostgresConnection:
    def __init__(self, raw, scope):
        self.raw = raw
        self.scope = scope
        self.row_factory = None

    def _cursor(self):
        cursor = self.raw.cursor()
        if self.row_factory is sqlite3.Row:
            cursor.row_factory = lambda cur: (
                lambda row: NamedRow(tuple(column.name for column in cur.description), row)
            )
        elif self.row_factory:
            cursor.row_factory = lambda cur: lambda row: self.row_factory(cur, row)
        return cursor

    def execute(self, statement, params=None):
        cursor = self._cursor()
        if params is None:
            return cursor.execute(statement)
        # Shared statements use qmark binding. Parameters are never interpolated.
        return cursor.execute(statement.replace("%", "%%").replace("?", "%s"), params)

    def executemany(self, statement, params):
        cursor = self._cursor()
        cursor.executemany(statement.replace("%", "%%").replace("?", "%s"), params)
        return cursor


def begin(db, write=False):
    # PostgreSQL transactions start at scope entry and already hold the schema lock.
    if not postgres(db):
        db.execute("BEGIN IMMEDIATE" if write else "BEGIN")


def binary_column(db):
    return "BYTEA" if postgres(db) else "BLOB"


@contextmanager
def postgres_connection(url):
    try:
        import psycopg
    except ImportError:
        raise DatabaseUnavailable("Install the PostgreSQL project dependencies first") from None
    try:
        with psycopg.connect(url, connect_timeout=5) as connection:
            yield connection
    except psycopg.Error:
        raise DatabaseUnavailable("The configured PostgreSQL database is unavailable or rejected the operation") from None


@contextmanager
def postgres_scope(connection, schema, *, create=True):
    """Keep unqualified application SQL inside one isolated schema."""
    from psycopg import sql

    if not re.fullmatch(r"lifeos_(?:accounts|local|workspace_[0-9a-f]{32})", schema):
        raise ValueError("Invalid database scope")
    connection.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))", (schema,))
    if create and not connection.execute("SELECT to_regnamespace(%s)", (schema,)).fetchone()[0]:
        connection.execute(sql.SQL("CREATE SCHEMA {}").format(sql.Identifier(schema)))
    connection.execute(sql.SQL("SET LOCAL search_path TO {}, pg_catalog").format(sql.Identifier(schema)))
    yield PostgresConnection(connection, schema)


@contextmanager
def postgres_lease(url, worker):
    with postgres_connection(url) as connection:
        acquired = connection.execute("SELECT pg_try_advisory_lock(hashtextextended(%s, 0))",
                                      ("lifeos:" + worker,)).fetchone()[0]
        connection.commit()
        # A session lock is released automatically when this connection closes.
        yield acquired
