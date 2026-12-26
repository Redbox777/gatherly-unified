import AsyncStorage from "@react-native-async-storage/async-storage";
import { openDatabaseAsync } from "expo-sqlite";
import * as Crypto from "expo-crypto";
import { decryptPrivateText, encryptPrivateText, isEncryptedPrivateText } from "../security/MavikaSecurity";
import { migrateSnapshot, CURRENT_SCHEMA_VERSION } from "../domain/MavikaMigrations";

const DATABASE_NAME = "mavika-local.db";
const LEGACY_KEYS = ["@mavika/local-space/encrypted/v1", "@mavika/local-space/v2", "@mavika/local-space/v1"];
let databasePromise = null;

function makeError(message, code) { const error = new Error(message); error.code = code; return error; }
function makeId(prefix) {
  const uuid = typeof Crypto.randomUUID === "function" ? Crypto.randomUUID() :
    "fallback-" + Math.random().toString(36).slice(2) + "-" + Date.now().toString(36);
  return prefix + "-" + uuid;
}

async function getDatabase() {
  if (!databasePromise) {
    databasePromise = (async () => {
      const db = await openDatabaseAsync(DATABASE_NAME);
      await migrateDatabase(db);
      return db;
    })().catch(error => { databasePromise = null; throw error; });
  }
  return databasePromise;
}

async function migrateDatabase(db) {
  const row = await db.getFirstAsync("PRAGMA user_version");
  let version = Number(row?.user_version || 0);
  if (version > CURRENT_SCHEMA_VERSION) {
    throw makeError("Локальная база создана более новой версией приложения. Запись заблокирована.", "MAVIKA_SCHEMA_NEWER");
  }
  if (version < 1) {
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS mavika_meta (key TEXT PRIMARY KEY NOT NULL, payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS mavika_records (id TEXT PRIMARY KEY NOT NULL, collection TEXT NOT NULL, payload TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS idx_mavika_records_collection ON mavika_records(collection);
    `);
    await db.execAsync("PRAGMA user_version = 1");
    version = 1;
  }
  if (version < 2) {
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS mavika_revisions (revision_id TEXT PRIMARY KEY NOT NULL, record_id TEXT NOT NULL, collection TEXT NOT NULL, operation TEXT NOT NULL, payload TEXT NOT NULL, created_at TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS idx_mavika_revisions_record ON mavika_revisions(record_id, created_at DESC);
    `);
    await db.execAsync("PRAGMA user_version = 2");
    version = 2;
  }
  if (version < 3) {
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS mavika_spaces (space_id TEXT PRIMARY KEY NOT NULL, space_type TEXT NOT NULL, payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS mavika_outbox (operation_id TEXT PRIMARY KEY NOT NULL, entity_type TEXT NOT NULL, entity_id TEXT NOT NULL, payload TEXT NOT NULL, created_at TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending');
    `);
    await db.execAsync("PRAGMA user_version = 3");
  }
}

function splitSnapshot(snapshot) {
  const records = [];
  for (const collection of ["meetings", "notes", "tasks"]) {
    if (!Array.isArray(snapshot[collection])) throw makeError("Коллекция " + collection + " повреждена.", "MAVIKA_INVALID_DATA");
    for (const record of snapshot[collection]) records.push({ collection, record });
  }
  return {
    records,
    metadata: {
      version: CURRENT_SCHEMA_VERSION, theme: snapshot.theme, profile: snapshot.profile,
      settings: snapshot.settings, history: snapshot.history, spaces: snapshot.spaces
    },
    spaces: snapshot.spaces || { personal: { id: "space-personal-local", type: "personal", ownerId: "local-user" }, shared: [] }
  };
}

async function readDatabaseSnapshot(db, defaults, normalize) {
  const metaRow = await db.getFirstAsync("SELECT payload FROM mavika_meta WHERE key = 'root'");
  if (!metaRow) return null;
  const metadata = JSON.parse(await decryptPrivateText(metaRow.payload));
  const rows = await db.getAllAsync("SELECT id, collection, payload FROM mavika_records ORDER BY rowid ASC");
  const snapshot = { ...metadata, version: CURRENT_SCHEMA_VERSION, meetings: [], notes: [], tasks: [] };
  for (const row of rows) {
    if (!["meetings", "notes", "tasks"].includes(row.collection)) {
      throw makeError("Неизвестный тип записи. Данные не изменены.", "MAVIKA_UNKNOWN_COLLECTION");
    }
    const record = JSON.parse(await decryptPrivateText(row.payload));
    if (record.id !== row.id) throw makeError("Несовпадение ID записи и ключа SQLite.", "MAVIKA_DATA_INTEGRITY");
    snapshot[row.collection].push(record);
  }
  return normalize(migrateSnapshot(snapshot), defaults());
}

async function persistSnapshot(db, input, normalize, defaults, options = {}) {
  const snapshot = normalize(migrateSnapshot(input), defaults());
  const { records, metadata, spaces } = splitSnapshot(snapshot);
  const oldRows = await db.getAllAsync("SELECT id, collection, payload FROM mavika_records");
  const oldById = new Map(oldRows.map(row => [row.id, row]));
  const nextById = new Map(records.map(entry => [entry.record.id, entry]));
  const revisions = [];
  const changedRows = [];

  for (const old of oldRows) {
    const next = nextById.get(old.id);
    let previous;
    try { previous = JSON.parse(await decryptPrivateText(old.payload)); }
    catch { throw makeError("Не удалось проверить предыдущую версию записи. Новые данные не записаны.", "MAVIKA_REVISION_READ_FAILED"); }
    const changed = !next || next.collection !== old.collection || JSON.stringify(previous) !== JSON.stringify(next.record);
    if (changed && options.captureRevisions !== false) {
      revisions.push({
        revisionId: makeId("revision"), recordId: old.id, collection: old.collection,
        operation: next ? "update" : "delete",
        payload: await encryptPrivateText(JSON.stringify(previous)),
        createdAt: new Date().toISOString()
      });
    }
  }

  for (const entry of records) {
    const old = oldById.get(entry.record.id);
    if (old && old.collection === entry.collection) {
      const previous = JSON.parse(await decryptPrivateText(old.payload));
      if (JSON.stringify(previous) === JSON.stringify(entry.record)) continue;
    }
    changedRows.push({
      id: entry.record.id, collection: entry.collection,
      payload: await encryptPrivateText(JSON.stringify(entry.record)),
      updatedAt: entry.record.updatedAt || new Date().toISOString()
    });
  }

  const encryptedMetadata = await encryptPrivateText(JSON.stringify(metadata));
  const allSpaces = (spaces.shared || []).concat(spaces.personal ? [spaces.personal] : []);
  const encryptedSpaces = await Promise.all(allSpaces.map(async space => ({
    id: space.id, type: space.type || "shared", payload: await encryptPrivateText(JSON.stringify(space))
  })));

  await db.withTransactionAsync(async () => {
    for (const revision of revisions) {
      await db.runAsync(
        "INSERT INTO mavika_revisions (revision_id, record_id, collection, operation, payload, created_at) VALUES (?, ?, ?, ?, ?, ?)",
        revision.revisionId, revision.recordId, revision.collection, revision.operation, revision.payload, revision.createdAt
      );
    }
    await db.runAsync("DELETE FROM mavika_revisions WHERE revision_id IN (SELECT revision_id FROM mavika_revisions ORDER BY created_at DESC LIMIT -1 OFFSET 1000)");
    for (const old of oldRows) {
      if (!nextById.has(old.id) || nextById.get(old.id).collection !== old.collection) {
        await db.runAsync("DELETE FROM mavika_records WHERE id = ?", old.id);
      }
    }
    for (const record of changedRows) {
      await db.runAsync(
        "INSERT OR REPLACE INTO mavika_records (id, collection, payload, updated_at) VALUES (?, ?, ?, ?)",
        record.id, record.collection, record.payload, record.updatedAt
      );
    }
    await db.runAsync("INSERT OR REPLACE INTO mavika_meta (key, payload) VALUES ('root', ?)", encryptedMetadata);
    await db.runAsync("DELETE FROM mavika_spaces");
    for (const space of encryptedSpaces) {
      await db.runAsync("INSERT INTO mavika_spaces (space_id, space_type, payload) VALUES (?, ?, ?)", space.id, space.type, space.payload);
    }
  });
  return snapshot;
}

async function importLegacyIfPresent(db, defaults, normalize) {
  const pairs = await AsyncStorage.multiGet(LEGACY_KEYS);
  const values = new Map(pairs);
  const encrypted = values.get(LEGACY_KEYS[0]);
  const raw = encrypted || values.get(LEGACY_KEYS[1]) || values.get(LEGACY_KEYS[2]);
  if (!raw) return null;

  let parsed;
  if (encrypted) {
    if (!isEncryptedPrivateText(encrypted)) {
      throw makeError("Неизвестный формат старого хранилища. Исходные данные сохранены.", "MAVIKA_LEGACY_ENVELOPE_UNKNOWN");
    }
    parsed = JSON.parse(await decryptPrivateText(encrypted));
  } else parsed = JSON.parse(raw);

  const normalized = normalize(migrateSnapshot(parsed), defaults());
  await persistSnapshot(db, normalized, normalize, defaults, { captureRevisions: false });
  const verified = await readDatabaseSnapshot(db, defaults, normalize);
  const ids = value => ["meetings", "notes", "tasks"].flatMap(key => value[key].map(record => record.id)).sort().join("|");
  if (!verified || ids(verified) !== ids(normalized)) {
    throw makeError("Проверка переноса не пройдена. Исходные данные сохранены.", "MAVIKA_LEGACY_IMPORT_VERIFY_FAILED");
  }
  await AsyncStorage.multiRemove(LEGACY_KEYS);
  return verified;
}

export async function loadLocalData({ defaults, normalize }) {
  const db = await getDatabase();
  const current = await readDatabaseSnapshot(db, defaults, normalize);
  if (current) return current;
  const imported = await importLegacyIfPresent(db, defaults, normalize);
  if (imported) return imported;
  const initial = normalize(migrateSnapshot(defaults()), defaults());
  await persistSnapshot(db, initial, normalize, defaults, { captureRevisions: false });
  return (await readDatabaseSnapshot(db, defaults, normalize)) || initial;
}

export async function saveLocalData(snapshot, { normalize, defaults }) {
  return persistSnapshot(await getDatabase(), snapshot, normalize, defaults);
}

export async function getRecordRevisions(recordId) {
  const db = await getDatabase();
  const rows = await db.getAllAsync(
    "SELECT revision_id, collection, operation, payload, created_at FROM mavika_revisions WHERE record_id = ? ORDER BY created_at DESC LIMIT 50",
    recordId
  );
  return Promise.all(rows.map(async row => ({
    id: row.revision_id, collection: row.collection, operation: row.operation,
    createdAt: row.created_at, snapshot: JSON.parse(await decryptPrivateText(row.payload))
  })));
}

export async function diagnoseLocalRepository() {
  const db = await getDatabase();
  const schema = await db.getFirstAsync("PRAGMA user_version");
  const rows = await db.getAllAsync("SELECT payload FROM mavika_records LIMIT 20");
  const meta = await db.getFirstAsync("SELECT payload FROM mavika_meta WHERE key = 'root'");
  let encrypted = Boolean(meta && isEncryptedPrivateText(meta.payload));
  for (const row of rows) encrypted = encrypted && isEncryptedPrivateText(row.payload);
  await db.execAsync("CREATE TEMP TABLE IF NOT EXISTS mavika_diagnostic_probe (value TEXT NOT NULL)");
  await db.runAsync("INSERT INTO mavika_diagnostic_probe (value) VALUES (?)", "ok");
  const probe = await db.getFirstAsync("SELECT value FROM mavika_diagnostic_probe LIMIT 1");
  await db.runAsync("DELETE FROM mavika_diagnostic_probe");
  return {
    ok: probe?.value === "ok", encrypted, schemaVersion: Number(schema?.user_version || 0),
    detail: "SQLite доступна; тестовая запись выполнена; проверено зашифрованных записей: " + rows.length
  };
}
