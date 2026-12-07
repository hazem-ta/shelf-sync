const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const dataDir = path.join(__dirname, '..', 'data');
const migrationsDir = path.join(__dirname, 'migrations');
const dbPath = path.join(dataDir, 'shop.db');
const pendingRestorePath = path.join(dataDir, 'restore-pending.db');

fs.mkdirSync(dataDir, { recursive: true });

function removeIfExists(filePath) {
  try {
    fs.rmSync(filePath);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

function applyPendingRestore() {
  if (!fs.existsSync(pendingRestorePath)) return;

  try {
    removeIfExists(`${pendingRestorePath}-wal`);
    removeIfExists(`${pendingRestorePath}-shm`);

    const check = new Database(pendingRestorePath, { fileMustExist: true });

    try {
      const integrity = check.pragma('integrity_check', { simple: true });
      if (integrity !== 'ok') throw new Error('restore file failed integrity check');
      check.pragma('wal_checkpoint(TRUNCATE)');
    } finally {
      check.close();
    }

    removeIfExists(`${pendingRestorePath}-wal`);
    removeIfExists(`${pendingRestorePath}-shm`);

    for (const suffix of ['-wal', '-shm']) {
      removeIfExists(dbPath + suffix);
    }

    fs.copyFileSync(pendingRestorePath, dbPath);
    removeIfExists(pendingRestorePath);
  } catch (error) {
    console.error('Pending restore failed:', error);
    removeIfExists(`${pendingRestorePath}-wal`);
    removeIfExists(`${pendingRestorePath}-shm`);
    try {
      fs.renameSync(pendingRestorePath, `${pendingRestorePath}.bad`);
    } catch (renameError) {
      // Keep using the current database.
    }
  }
}

applyPendingRestore();

const db = new Database(dbPath);

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');

function pad(value) {
  return String(value).padStart(2, '0');
}

function backupStamp() {
  const now = new Date();
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

// Keeps a copy of the database before any schema change. If the copy fails we
// abort instead of migrating, so a bad migration can never destroy real data.
function backupBeforeMigrations(pendingCount) {
  if (!pendingCount) return;

  const appliedCount = db.prepare('SELECT COUNT(*) AS count FROM schema_migrations').get().count;
  if (!appliedCount) return;

  const stamp = backupStamp();
  let target = path.join(dataDir, `shop-before-migration-${stamp}.db`);
  let counter = 2;

  while (fs.existsSync(target)) {
    target = path.join(dataDir, `shop-before-migration-${stamp}-${counter}.db`);
    counter += 1;
  }

  try {
    db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
  } catch (error) {
    console.error('Pre-migration backup failed:', error);
    throw error;
  }
}

function migrate() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    )
  `);

  const applied = new Set(
    db.prepare('SELECT version FROM schema_migrations').all().map((row) => row.version)
  );

  const files = fs.readdirSync(migrationsDir)
    .filter((file) => file.endsWith('.sql'))
    .sort();

  const pending = files.filter((file) => !applied.has(file));
  backupBeforeMigrations(pending.length);

  const applyMigration = db.transaction((file) => {
    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
    db.exec(sql);
    db.prepare('INSERT INTO schema_migrations (version) VALUES (?)').run(file);
  });

  for (const file of pending) {
    applyMigration(file);
  }
}

migrate();

module.exports = db;
