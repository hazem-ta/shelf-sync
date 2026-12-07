const fs = require('fs');
const os = require('os');
const path = require('path');
const db = require('../db');
const { dataDir } = require('./paths');

const MAX_AUTO_BACKUPS = 30;
const REMINDER_DAYS = 7;
const infoPath = path.join(dataDir, 'backup-info.json');
const BACKUP_PATTERN = /^shop-backup-\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}(-\d+)?(-auto)?\.db$/;
const AUTO_BACKUP_PATTERN = /^shop-backup-(\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2})(?:-(\d+))?-auto\.db$/;

function pad(value) {
  return String(value).padStart(2, '0');
}

function localStamp(date = new Date()) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`;
}

function localDisplay(date = new Date()) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

// SHOP_BACKUP_DIR is for experiments only, so they never write to the real Documents folder.
function getDefaultBackupDir() {
  return process.env.SHOP_BACKUP_DIR
    ? path.resolve(process.env.SHOP_BACKUP_DIR)
    : path.join(os.homedir(), 'Documents', 'Shop Backups');
}

function readInfo() {
  try {
    const info = JSON.parse(fs.readFileSync(infoPath, 'utf8'));
    if (info && typeof info === 'object') return info;
  } catch (error) {
    // No backup settings have been saved yet.
  }

  return null;
}

function writeInfo(patch) {
  const current = readInfo() || {};
  fs.writeFileSync(infoPath, JSON.stringify({ ...current, ...patch }, null, 2));
}

function getBackupDir() {
  const info = readInfo();
  return info && typeof info.dir === 'string' && info.dir.trim()
    ? info.dir
    : getDefaultBackupDir();
}

function isAutoBackup(name) {
  return AUTO_BACKUP_PATTERN.test(name);
}

function backupLabel(name) {
  const match = name.match(/^shop-backup-(\d{4}-\d{2}-\d{2})_(\d{2})-(\d{2})-(\d{2})/);
  if (!match) return name;
  const base = `${match[1]} ${match[2]}:${match[3]}`;
  return isAutoBackup(name) ? `${base} (تلقائي)` : base;
}

function parseAutoSortKey(name) {
  const match = AUTO_BACKUP_PATTERN.exec(name);
  if (!match) return null;
  return {
    stamp: match[1],
    counter: match[2] ? Number(match[2]) : 1
  };
}

function pruneAutoBackups(dir, keep = MAX_AUTO_BACKUPS) {
  const autoFiles = fs.readdirSync(dir)
    .map((name) => ({ name, key: parseAutoSortKey(name) }))
    .filter((item) => item.key !== null)
    .sort((a, b) => {
      if (b.key.stamp !== a.key.stamp) {
        return b.key.stamp < a.key.stamp ? -1 : 1;
      }
      return b.key.counter - a.key.counter;
    });

  for (const file of autoFiles.slice(keep)) {
    try {
      fs.rmSync(path.join(dir, file.name), { force: true });
    } catch (error) {
      console.error('Failed to prune old auto backup:', file.name, error);
    }
  }
}

function ensureAutoBackupDir(backupDir) {
  const resolvedDir = path.resolve(backupDir);

  if (fs.existsSync(resolvedDir)) {
    if (!fs.statSync(resolvedDir).isDirectory()) {
      throw new Error(`Backup path is not a directory: ${resolvedDir}`);
    }
    return resolvedDir;
  }

  const parentDir = path.dirname(resolvedDir);
  if (!fs.existsSync(parentDir) || !fs.statSync(parentDir).isDirectory()) {
    throw new Error(`Backup parent folder does not exist: ${parentDir}`);
  }

  fs.mkdirSync(resolvedDir);
  return resolvedDir;
}

function hasAnyData(database = db) {
  const row = database.prepare(`
    SELECT EXISTS(SELECT 1 FROM products)
      OR EXISTS(SELECT 1 FROM customers)
      OR EXISTS(SELECT 1 FROM suppliers)
      OR EXISTS(SELECT 1 FROM sales)
      OR EXISTS(SELECT 1 FROM purchases)
      OR EXISTS(SELECT 1 FROM expenses)
      OR EXISTS(SELECT 1 FROM owner_cash)
      OR EXISTS(SELECT 1 FROM safe_transfers)
      OR EXISTS(
        SELECT 1 FROM settings
        WHERE id = 1 AND (
          shop_name != ''
          OR shop_address != ''
          OR shop_phone != ''
          OR opening_stock_done = 1
          OR opening_cash_balance > 0
          OR opening_wallet_balance > 0
        )
      ) AS has_data
  `).get();
  return Boolean(row && row.has_data);
}

async function runAutoBackup() {
  try {
    if (!hasAnyData(db)) return { skipped: true };

    const backupDir = ensureAutoBackupDir(getBackupDir());
    const stamp = localStamp();
    let fileName = `shop-backup-${stamp}-auto.db`;
    let counter = 2;

    while (fs.existsSync(path.join(backupDir, fileName))) {
      fileName = `shop-backup-${stamp}-${counter}-auto.db`;
      counter += 1;
    }

    const destination = path.join(backupDir, fileName);

    try {
      await db.backup(destination);
    } catch (error) {
      try {
        fs.rmSync(destination, { force: true });
      } catch (cleanupError) {
        // Ignore cleanup errors.
      }
      throw error;
    }

    pruneAutoBackups(backupDir, MAX_AUTO_BACKUPS);
    return { created: destination };
  } catch (error) {
    console.error('Automatic backup failed:', error);
    return { error };
  }
}

function parseBackupDay(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value || ''));
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(year, month - 1, day);

  if (
    parsed.getFullYear() !== year
    || parsed.getMonth() !== month - 1
    || parsed.getDate() !== day
  ) {
    return null;
  }

  return parsed;
}

function getBackupReminder(now = new Date()) {
  const info = readInfo();
  if (!info || !info.at || !info.path) {
    return { kind: 'missing', days: null };
  }

  const backupDay = parseBackupDay(info.at);
  if (!backupDay) {
    return { kind: 'missing', days: null };
  }

  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const days = Math.round((today - backupDay) / 86400000);

  if (days > REMINDER_DAYS) {
    return { kind: 'old', days };
  }

  return null;
}

module.exports = {
  BACKUP_PATTERN,
  MAX_AUTO_BACKUPS,
  localStamp,
  localDisplay,
  readInfo,
  writeInfo,
  getBackupDir,
  isAutoBackup,
  backupLabel,
  runAutoBackup,
  getBackupReminder
};
