/** Ordered migrations. Never edit a released one; add a new entry instead. */
export const MIGRATIONS: string[] = [
  /* 1: Phase 1 */ `
  CREATE TABLE admins (
    id INTEGER PRIMARY KEY,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    display_name TEXT NOT NULL,
    pw_hash TEXT NOT NULL,
    totp_secret_enc TEXT NOT NULL,
    totp_last_step INTEGER NOT NULL DEFAULT 0,
    recovery_hashes TEXT NOT NULL DEFAULT '[]',
    cert_fingerprint TEXT UNIQUE,
    failed_count INTEGER NOT NULL DEFAULT 0,
    lock_count INTEGER NOT NULL DEFAULT 0,
    locked_until INTEGER NOT NULL DEFAULT 0,
    lang TEXT NOT NULL DEFAULT 'en',
    created_at INTEGER NOT NULL
  );
  CREATE TABLE admin_sessions (
    id INTEGER PRIMARY KEY,
    admin_id INTEGER NOT NULL REFERENCES admins(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    cert_fingerprint TEXT NOT NULL,
    ip TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    last_used_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    revoked_at INTEGER
  );
  CREATE TABLE enrollment_tokens (
    id INTEGER PRIMARY KEY,
    token_hash TEXT NOT NULL UNIQUE,
    label TEXT,
    max_uses INTEGER NOT NULL,
    used_count INTEGER NOT NULL DEFAULT 0,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE enrollment_requests (
    id TEXT PRIMARY KEY,
    token_id INTEGER NOT NULL REFERENCES enrollment_tokens(id),
    poll_secret_hash TEXT NOT NULL,
    hostname TEXT NOT NULL,
    ip TEXT NOT NULL,
    csr_pem TEXT NOT NULL,
    key_fingerprint TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending','approved','rejected','collected')),
    device_id TEXT REFERENCES devices(id),
    cert_pem TEXT,
    created_at INTEGER NOT NULL,
    decided_at INTEGER
  );
  CREATE TABLE devices (
    id TEXT PRIMARY KEY,
    hostname TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('approved','revoked')),
    cert_fingerprint TEXT NOT NULL UNIQUE,
    mesh_node_id TEXT,
    os_name TEXT, os_version TEXT,
    last_boot_ts INTEGER,
    ips_json TEXT NOT NULL DEFAULT '[]',
    current_user TEXT,
    agent_version TEXT,
    last_seen INTEGER,
    last_cpu_pct REAL, last_ram_pct REAL,
    last_disks_json TEXT NOT NULL DEFAULT '[]',
    enrolled_at INTEGER NOT NULL,
    revoked_at INTEGER
  );
  CREATE TABLE employees (
    id INTEGER PRIMARY KEY,
    user_name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    lang TEXT NOT NULL DEFAULT 'en',
    privacy_ack_version INTEGER NOT NULL DEFAULT 0,
    privacy_ack_at INTEGER,
    last_device_id TEXT REFERENCES devices(id)
  );
  CREATE TABLE metric_samples (
    device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    ts INTEGER NOT NULL,
    cpu_pct REAL NOT NULL,
    ram_pct REAL NOT NULL,
    disk_min_free_pct REAL,
    disks_json TEXT NOT NULL,
    PRIMARY KEY (device_id, ts)
  ) WITHOUT ROWID;
  CREATE TABLE metric_hourly (
    device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    hour_ts INTEGER NOT NULL,
    cpu_avg REAL, cpu_max REAL, ram_avg REAL, ram_max REAL, disk_min_free_pct REAL,
    samples INTEGER NOT NULL,
    PRIMARY KEY (device_id, hour_ts)
  ) WITHOUT ROWID;
  CREATE TABLE software (
    device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    version TEXT NOT NULL DEFAULT '',
    publisher TEXT,
    installed_on TEXT,
    first_seen INTEGER NOT NULL,
    last_seen INTEGER NOT NULL,
    PRIMARY KEY (device_id, name, version)
  ) WITHOUT ROWID;
  CREATE TABLE settings (key TEXT PRIMARY KEY, value_json TEXT NOT NULL);
  CREATE TABLE audit_log (
    id INTEGER PRIMARY KEY,
    ts INTEGER NOT NULL,
    actor TEXT NOT NULL,
    action TEXT NOT NULL,
    target TEXT,
    details_json TEXT NOT NULL DEFAULT '{}',
    prev_hash TEXT NOT NULL,
    hash TEXT NOT NULL
  );
  CREATE INDEX audit_ts ON audit_log(ts);
  CREATE INDEX enroll_status ON enrollment_requests(status);
  `,
];
