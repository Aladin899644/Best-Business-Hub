PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS folders (id TEXT PRIMARY KEY, owner_uid TEXT NOT NULL, name TEXT NOT NULL, parent_id TEXT, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_folders_owner_parent ON folders(owner_uid,parent_id);
CREATE TABLE IF NOT EXISTS files (id TEXT PRIMARY KEY, owner_uid TEXT NOT NULL, name TEXT NOT NULL, mime_type TEXT NOT NULL, size INTEGER NOT NULL CHECK(size>=0), object_key TEXT NOT NULL UNIQUE, parent_id TEXT, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_files_owner_parent ON files(owner_uid,parent_id);
CREATE INDEX IF NOT EXISTS idx_files_created ON files(created_at);
CREATE TABLE IF NOT EXISTS shares (token TEXT PRIMARY KEY, file_id TEXT NOT NULL, owner_uid TEXT NOT NULL, expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL, FOREIGN KEY(file_id) REFERENCES files(id) ON DELETE CASCADE);
CREATE INDEX IF NOT EXISTS idx_shares_file ON shares(file_id);