const fs = require('fs');
const os = require('os');
const path = require('path');

function setupTestEnv() {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'eq-shop-v2-test-'));
  const dataDir = path.join(tempRoot, 'data');
  const backupDir = path.join(tempRoot, 'backups');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(backupDir, { recursive: true });

  process.env.SHOP_DATA_DIR = dataDir;
  process.env.SHOP_BACKUP_DIR = backupDir;

  return {
    tempRoot,
    dataDir,
    backupDir,
    cleanup() {
      try {
        const db = require('../../src/db');
        db.close();
      } catch (err) {
        // Ignore if already closed.
      }
      fs.rmSync(tempRoot, { recursive: true, force: true });
    }
  };
}

module.exports = { setupTestEnv };
