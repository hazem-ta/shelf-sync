const db = require('../db');

function getSettings() {
  return db.prepare('SELECT * FROM settings WHERE id = 1').get();
}

function saveSettings({ shopName, shopAddress, shopPhone }) {
  db.prepare(`
    UPDATE settings
    SET shop_name = ?, shop_address = ?, shop_phone = ?
    WHERE id = 1
  `).run(shopName, shopAddress, shopPhone);
}

module.exports = { getSettings, saveSettings };
