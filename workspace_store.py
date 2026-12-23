"""Shared schema for workspace records and private attachments."""
from database import binary_column, postgres
import privacy_vault as vault


def ensure_workspace_schema(db):
    db.execute("CREATE TABLE IF NOT EXISTS app_state (id INTEGER PRIMARY KEY CHECK(id=1), payload TEXT NOT NULL)")
    db.execute(f"CREATE TABLE IF NOT EXISTS attachments (id TEXT PRIMARY KEY, name TEXT NOT NULL, mime TEXT NOT NULL, payload {binary_column(db)} NOT NULL)")
    db.execute("CREATE TABLE IF NOT EXISTS workspace_revision (id INTEGER PRIMARY KEY CHECK(id=1), revision BIGINT NOT NULL)")
    if postgres(db):
        db.execute("""CREATE TABLE IF NOT EXISTS attachment_origins (
                   id TEXT PRIMARY KEY REFERENCES attachments(id) ON DELETE CASCADE, origin TEXT NOT NULL)""")
    else:
        db.execute("CREATE TABLE IF NOT EXISTS attachment_origins (id TEXT PRIMARY KEY, origin TEXT NOT NULL)")
        db.execute("""CREATE TRIGGER IF NOT EXISTS remove_attachment_origin AFTER DELETE ON attachments
                      BEGIN DELETE FROM attachment_origins WHERE id=OLD.id; END""")
    vault.ensure_vault(db)
