// NEON DODGE — LocalStorage persistence with validation, backup and corruption recovery.
import { SAVE_KEY } from './config.js';
import { createDefaultSave, migrateSave, sanitizeSave } from './save-schema.js';

const BACKUP_KEY = `${SAVE_KEY}_backup`;

function defaultStorage() {
  try {
    if (typeof localStorage !== 'undefined') return localStorage;
  } catch (e) { /* access denied */ }
  return null;
}

export function createStorage(backend = defaultStorage(), key = SAVE_KEY) {
  const store = backend;
  const backupKey = `${key}_backup`;

  function safeGet(k) {
    try {
      return store ? store.getItem(k) : null;
    } catch (e) {
      return null;
    }
  }

  function safeSet(k, v) {
    try {
      if (store) {
        store.setItem(k, v);
        return true;
      }
    } catch (e) { /* quota or private mode */ }
    return false;
  }

  function load() {
    const raw = safeGet(key);
    if (!raw) {
      // Try backup if primary is missing.
      const backup = safeGet(backupKey);
      if (backup) {
        try {
          const parsed = JSON.parse(backup);
          const res = migrateSave(parsed);
          return { save: res.save, recovered: true, migrated: res.migrated };
        } catch (e) { /* ignore broken backup */ }
      }
      return { save: createDefaultSave(), recovered: false, migrated: false, fresh: true };
    }
    try {
      const parsed = JSON.parse(raw);
      const res = migrateSave(parsed);
      if (res.migrated) {
        save(res.save);
      } else {
        // Keep a backup copy of a valid save.
        safeSet(backupKey, JSON.stringify(res.save));
      }
      return { save: res.save, recovered: false, migrated: res.migrated };
    } catch (e) {
      // Corrupted JSON: try backup, otherwise reset to defaults but keep the broken data aside.
      const backup = safeGet(backupKey);
      if (backup) {
        try {
          const res = migrateSave(JSON.parse(backup));
          save(res.save);
          return { save: res.save, recovered: true, migrated: res.migrated };
        } catch (e2) { /* ignore */ }
      }
      safeSet(`${key}_corrupt`, raw);
      const fresh = createDefaultSave();
      save(fresh);
      return { save: fresh, recovered: false, corrupted: true, fresh: true };
    }
  }

  function save(saveObj) {
    const clean = sanitizeSave(saveObj);
    clean.updatedAt = Date.now();
    saveObj.updatedAt = clean.updatedAt;
    const json = JSON.stringify(clean);
    const ok = safeSet(key, json);
    if (ok) safeSet(backupKey, json);
    return ok;
  }

  function reset() {
    const fresh = createDefaultSave();
    save(fresh);
    return fresh;
  }

  function raw() {
    return safeGet(key);
  }

  return { load, save, reset, raw, key };
}
