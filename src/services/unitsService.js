const db = require('../db');
const { normalizeName } = require('../lib/names');
const { domainError } = require('./errors');

function listUnits() {
  return db.prepare('SELECT * FROM units ORDER BY id ASC').all();
}

function getUnit(id) {
  const unitId = Number(id);
  if (!Number.isInteger(unitId)) return null;
  return db.prepare('SELECT * FROM units WHERE id = ?').get(unitId) || null;
}

function createUnit(name) {
  const cleanName = String(name || '').trim();
  if (!cleanName) throw domainError('اكتب اسم وحدة القياس.');
  if (cleanName.length > 40) throw domainError('اسم وحدة القياس طويل جدًا.');

  const normalized = normalizeName(cleanName);
  if (!normalized) throw domainError('اكتب اسم وحدة القياس.');

  const existing = db.prepare('SELECT * FROM units WHERE normalized_name = ?').get(normalized);
  if (existing) {
    return { ...existing, existing: true };
  }

  const result = db.prepare(`
    INSERT INTO units (name, normalized_name)
    VALUES (?, ?)
  `).run(cleanName, normalized);

  return {
    ...db.prepare('SELECT * FROM units WHERE id = ?').get(Number(result.lastInsertRowid)),
    existing: false
  };
}

module.exports = { listUnits, getUnit, createUnit };
