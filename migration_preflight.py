"""Read-only source validation for a future PostgreSQL migration."""
import argparse
import json
import re
import sqlite3
from contextlib import closing
from pathlib import Path


WORKSPACE_TABLES = (
    "app_state", "workspace_revision", "attachments", "attachment_origins",
    "protected_files", "protected_captures", "notifications", "push_subscriptions",
    "push_deliveries",
)


def connect_snapshot(path):
    if not path.is_file() or path.is_symlink():
        raise ValueError("Expected a regular SQLite snapshot file")
    if any(path.with_name(path.name + suffix).exists() for suffix in ("-wal", "-shm", "-journal")):
        raise ValueError("Close the source service and use a consistent SQLite backup without sidecar files")
    return sqlite3.connect(path.resolve().as_uri() + "?mode=ro&immutable=1", uri=True)


def validate_database(db):
    if db.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
        raise ValueError("SQLite snapshot failed integrity validation")
    if db.execute("PRAGMA foreign_key_check").fetchone():
        raise ValueError("SQLite snapshot contains invalid foreign keys")


def counts(db, expected):
    existing = {row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    return {table: db.execute(f'SELECT count(*) FROM "{table}"').fetchone()[0]
            for table in expected if table in existing}


def workspace_report(path):
    with closing(connect_snapshot(path)) as db:
        validate_database(db)
        tables = counts(db, WORKSPACE_TABLES)
        if "app_state" not in tables or "attachments" not in tables:
            raise ValueError("Snapshot does not contain a LifeOS workspace")
        row = db.execute("SELECT payload FROM app_state WHERE id=1").fetchone()
        state = json.loads(row[0]) if row else {}
        if not isinstance(state, dict):
            raise ValueError("Workspace payload must be a JSON object")
        known = {row[0] for row in db.execute("SELECT id FROM attachments")}
        for capture in state.get("captures", ()):
            references = [capture.get("attachment")]
            for page in capture.get("pages", ()):
                references.extend((page.get("original"), page.get("enhanced")))
            if any(isinstance(ref, dict) and ref.get("id") not in known for ref in references):
                raise ValueError("A saved capture references an unavailable attachment")
        groups = ("tasks", "captures", "transactions", "obligations", "payments", "events", "contacts", "entities")
        endpoints = {f"{group}/{record['id']}" for group in groups for record in state.get(group, ())
                     if isinstance(record.get("id"), str)}
        if any(edge.get("from") not in endpoints or edge.get("to") not in endpoints
               for edge in state.get("relationships", ())):
            raise ValueError("A saved relationship references an unavailable record")
        if "protected_files" in tables and db.execute("""
            SELECT 1 FROM protected_files p LEFT JOIN attachments a ON a.id=p.id
                LEFT JOIN protected_captures c ON c.id=p.capture_id
            WHERE a.id IS NULL OR c.id IS NULL LIMIT 1
        """).fetchone():
            raise ValueError("A protected file references an unavailable record")
        if "attachment_origins" in tables and db.execute("""
            SELECT 1 FROM attachment_origins o LEFT JOIN attachments a ON a.id=o.id
            WHERE a.id IS NULL LIMIT 1
        """).fetchone():
            raise ValueError("Attachment provenance references an unavailable file")
        return {"tables": tables, "record_counts": {key: len(value) for key, value in state.items()
                                                   if isinstance(value, list)}}


def inspect_snapshot(root):
    workspaces = set()
    account_path = root / "accounts.sqlite3"
    account_report = {}
    if account_path.exists():
        with closing(connect_snapshot(account_path)) as db:
            validate_database(db)
            account_report = counts(db, ("accounts", "sessions", "account_flags", "account_preferences"))
            for (workspace,) in db.execute("SELECT workspace FROM accounts"):
                if workspace and not re.fullmatch(r"[0-9a-f]{32}", workspace):
                    raise ValueError("Snapshot contains an invalid workspace identifier")
                workspaces.add(workspace)
    if (root / "lifegraph.sqlite3").exists():
        workspaces.add("")
    if not workspaces:
        raise ValueError("Snapshot contains no LifeOS workspaces")
    reports = []
    for key in sorted(workspaces):
        path = root / (f"workspace-{key}.sqlite3" if key else "lifegraph.sqlite3")
        if path.exists():
            reports.append(workspace_report(path))
        else:
            # An account that never opened its workspace may have no file.
            reports.append({"uninitialized": True})
    return {"accounts": account_report, "workspaces": reports}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("snapshot", type=Path)
    args = parser.parse_args()
    try:
        print(json.dumps(inspect_snapshot(args.snapshot), indent=2))
    except (ValueError, sqlite3.Error, TypeError, AttributeError, OSError):
        parser.exit(1, "Snapshot validation failed. Check that it is a consistent offline LifeOS backup.\n")


if __name__ == "__main__":
    main()
