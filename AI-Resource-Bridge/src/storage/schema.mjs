export const RESOURCE_STORAGE_SCHEMA_VERSION = 1;

export const RESOURCE_STORAGE_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS resources (
  local_resource_id TEXT PRIMARY KEY NOT NULL,
  candidate_id TEXT NOT NULL,
  source_id TEXT NOT NULL,
  source_url TEXT NOT NULL,
  display_name TEXT NOT NULL,
  media_type TEXT NOT NULL,
  extension TEXT NOT NULL CHECK (extension IN ('glb', 'png', 'jpg', 'jpeg')),
  byte_size INTEGER NOT NULL CHECK (byte_size > 0),
  sha256 TEXT NOT NULL CHECK (length(sha256) = 64 AND sha256 NOT GLOB '*[^a-f0-9]*'),
  relative_path TEXT NOT NULL UNIQUE,
  state TEXT NOT NULL CHECK (state IN ('STAGING', 'VERIFYING', 'COMMITTING', 'AVAILABLE', 'MISSING', 'QUARANTINED', 'DELETE_PENDING')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  verified_at INTEGER,
  last_error_code TEXT
);

CREATE TABLE IF NOT EXISTS download_operations (
  operation_id TEXT PRIMARY KEY NOT NULL,
  candidate_id TEXT NOT NULL,
  local_resource_id TEXT,
  staging_file_token TEXT,
  state TEXT NOT NULL CHECK (state IN ('AWAITING_APPROVAL', 'DOWNLOADING', 'VERIFYING', 'COMMITTING', 'COMPLETED', 'FAILED', 'CANCELLED')),
  expected_extension TEXT NOT NULL CHECK (expected_extension IN ('glb', 'png', 'jpg', 'jpeg')),
  max_bytes INTEGER NOT NULL CHECK (max_bytes > 0 AND max_bytes <= 52428800),
  approval_consumed_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  error_code TEXT,
  FOREIGN KEY (local_resource_id) REFERENCES resources(local_resource_id)
);

CREATE INDEX IF NOT EXISTS idx_resources_state_updated
  ON resources(state, updated_at);

CREATE INDEX IF NOT EXISTS idx_download_operations_state_updated
  ON download_operations(state, updated_at);

CREATE INDEX IF NOT EXISTS idx_download_operations_candidate
  ON download_operations(candidate_id, created_at);

CREATE INDEX IF NOT EXISTS idx_download_operations_staging_token
  ON download_operations(staging_file_token);
`;

/**
 * Apply the initial SQLite schema through an exclusive transaction.
 * The database is injected so migration behavior can be tested without
 * importing native Expo modules in the Node test runner.
 */
export async function migrateResourceStorage(database) {
  if (!database || typeof database.execAsync !== "function" ||
      typeof database.withExclusiveTransactionAsync !== "function") {
    throw new TypeError("A compatible Expo SQLite database is required.");
  }

  await database.execAsync("PRAGMA foreign_keys = ON;");

  await database.withExclusiveTransactionAsync(async transaction => {
    if (!transaction || typeof transaction.getFirstAsync !== "function" ||
        typeof transaction.execAsync !== "function") {
      throw new TypeError("The SQLite transaction interface is invalid.");
    }

    const row = await transaction.getFirstAsync("PRAGMA user_version");
    const currentVersion = Number(row?.user_version ?? 0);
    if (!Number.isSafeInteger(currentVersion) || currentVersion < 0) {
      throw new Error("The local storage schema version is invalid.");
    }
    if (currentVersion > RESOURCE_STORAGE_SCHEMA_VERSION) {
      throw new Error("The local storage schema is newer than this application supports.");
    }
    if (currentVersion === RESOURCE_STORAGE_SCHEMA_VERSION) return;

    if (currentVersion === 0) {
      await transaction.execAsync(RESOURCE_STORAGE_SCHEMA_SQL);
      await transaction.execAsync("PRAGMA user_version = 1;");
      return;
    }

    throw new Error("No migration path exists for the local storage schema version.");
  });

  return RESOURCE_STORAGE_SCHEMA_VERSION;
}
