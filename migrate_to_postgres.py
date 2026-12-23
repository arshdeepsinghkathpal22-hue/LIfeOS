"""Import an offline SQLite snapshot into an empty PostgreSQL LifeOS namespace."""
import argparse
import json
import os
import sqlite3
from contextlib import closing
from pathlib import Path

from database import DatabaseUnavailable, postgres_connection, postgres_scope, workspace_schema
from lifegraph_security import Security
from migration_preflight import connect_snapshot, inspect_snapshot
from reminder_scheduler import ensure_tables
from search_index import sync_index
from workspace_store import ensure_workspace_schema


ACCOUNT_TABLES = {
    "accounts": ("user_id",), "account_flags": ("id",),
    "account_preferences": ("user_id",), "sessions": ("token_hash",),
    "login_failures": ("scope",),
}
WORKSPACE_TABLES = {
    "app_state": ("id",), "workspace_revision": ("id",), "attachments": ("id",),
    "attachment_origins": ("id",), "protected_captures": ("id",), "protected_files": ("id",),
    "notifications": ("id",), "push_subscriptions": ("endpoint",),
    "push_deliveries": ("notification_id", "endpoint"),
}


def copy_tables(source, target, tables):
    from psycopg import sql

    existing = {row[0] for row in source.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    counts = {}
    for table, primary_key in tables.items():
        if table not in existing:
            continue
        order = ", ".join(f'"{key}" COLLATE BINARY' for key in primary_key)
        rows = source.execute(f'SELECT * FROM "{table}" ORDER BY {order}')
        columns = [column[0] for column in rows.description]
        names = sql.SQL(", ").join(map(sql.Identifier, columns))
        insert = sql.SQL("INSERT INTO {} ({}) VALUES ({})").format(
            sql.Identifier(table), names, sql.SQL(", ").join(sql.Placeholder() for _ in columns)
        )
        batch_size = 2 if table in ("attachments", "protected_captures", "protected_files") else 200
        count = 0
        with target.raw.cursor() as cursor:
            while batch := rows.fetchmany(batch_size):
                cursor.executemany(insert, batch)
                count += len(batch)
        select = sql.SQL("SELECT {} FROM {} ORDER BY {}").format(
            names, sql.Identifier(table),
            sql.SQL(", ").join(sql.SQL('{}::text COLLATE "C"').format(sql.Identifier(key)) for key in primary_key)
        )
        originals = source.execute(f'SELECT * FROM "{table}" ORDER BY {order}')
        with target.raw.cursor(name="verify_migration_rows") as copied:
            copied.execute(select)
            while True:
                source_batch = originals.fetchmany(batch_size)
                target_batch = copied.fetchmany(batch_size)
                if source_batch != target_batch:
                    raise ValueError(f"Migration verification failed for {table}")
                if not source_batch:
                    break
        counts[table] = count
    return counts


def import_snapshot(root, url):
    report = inspect_snapshot(root)
    accounts = root / "accounts.sqlite3"
    workspaces = set()
    if (root / "lifegraph.sqlite3").exists():
        workspaces.add("")
    with postgres_connection(url) as connection:
        connection.execute("SELECT pg_advisory_xact_lock(hashtextextended('lifeos_accounts', 0))")
        if connection.execute("""
            SELECT 1 FROM pg_namespace
            WHERE nspname IN ('lifeos_accounts', 'lifeos_local') OR left(nspname, 17) = 'lifeos_workspace_'
        """).fetchone():
            raise ValueError("The PostgreSQL target already contains a LifeOS namespace")
        with postgres_scope(connection, "lifeos_accounts") as db:
            Security.ensure_schema(db)
            if accounts.exists():
                with closing(connect_snapshot(accounts)) as source:
                    workspaces.update(row[0] for row in source.execute("SELECT workspace FROM accounts"))
                    report["imported_account_tables"] = copy_tables(source, db, ACCOUNT_TABLES)
        transferred = []
        for key in sorted(workspaces):
            path = root / (f"workspace-{key}.sqlite3" if key else "lifegraph.sqlite3")
            with postgres_scope(connection, workspace_schema(key)) as db:
                ensure_workspace_schema(db)
                ensure_tables(db)
                if path.exists():
                    with closing(connect_snapshot(path)) as source:
                        transferred.append(copy_tables(source, db, WORKSPACE_TABLES))
                row = db.execute("SELECT payload FROM app_state WHERE id=1").fetchone()
                revision = db.execute("SELECT revision FROM workspace_revision WHERE id=1").fetchone()
                sync_index(db, json.loads(row[0]) if row else {}, revision[0] if revision else 0)
        report["imported_workspace_tables"] = transferred
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("snapshot", type=Path)
    parser.add_argument("--apply", action="store_true", help="Import into the configured empty PostgreSQL database")
    args = parser.parse_args()
    try:
        if args.apply:
            url = os.environ.get("LIFEGRAPH_DATABASE_URL") or os.environ.get("DATABASE_URL")
            if not url or not url.startswith(("postgresql://", "postgres://")):
                parser.error("A PostgreSQL URL must be configured before applying the import")
            report = import_snapshot(args.snapshot, url)
        else:
            report = inspect_snapshot(args.snapshot)
        print(json.dumps(report, indent=2))
    except (ValueError, TypeError, AttributeError, DatabaseUnavailable, OSError, sqlite3.Error) as error:
        # Source parsing failures and DB errors must not print payloads or credentials.
        parser.exit(1, f"Migration stopped ({type(error).__name__}). Verify the offline snapshot and empty destination.\n")


if __name__ == "__main__":
    main()
