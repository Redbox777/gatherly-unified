import AsyncStorage from "@react-native-async-storage/async-storage";
import { openDatabaseAsync } from "expo-sqlite";
import * as Crypto from "expo-crypto";
import { decryptPrivateText, encryptPrivateText, isEncryptedPrivateText } from "../security/MavikaSecurity";
import { migrateSnapshot, CURRENT_SCHEMA_VERSION } from "../domain/MavikaMigrations";

const DATABASE_NAME = "mavika-local.db";
const DATABASE_SCHEMA_VERSION = 5;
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
  if (version > DATABASE_SCHEMA_VERSION) {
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
    version = 3;
  }
  if (version < 4) {
    await db.execAsync(`
      ALTER TABLE mavika_outbox ADD COLUMN attempt_count INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE mavika_outbox ADD COLUMN next_attempt_at TEXT NULL;
      ALTER TABLE mavika_outbox ADD COLUMN last_error TEXT NULL;
      ALTER TABLE mavika_outbox ADD COLUMN updated_at TEXT NULL;

      CREATE TABLE IF NOT EXISTS mavika_local_conversations (
        id TEXT PRIMARY KEY NOT NULL,
        peer_mavika_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        last_message_sequence INTEGER NOT NULL DEFAULT 0,
        last_read_sequence INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_mavika_local_conversations_updated
        ON mavika_local_conversations(updated_at DESC);

      CREATE TABLE IF NOT EXISTS mavika_local_messages (
        id TEXT PRIMARY KEY NOT NULL,
        server_id TEXT NULL UNIQUE,
        conversation_id TEXT NOT NULL
          REFERENCES mavika_local_conversations(id) ON DELETE CASCADE,
        sequence INTEGER NULL,
        sender_id TEXT NOT NULL,
        client_operation_id TEXT NOT NULL UNIQUE,
        body_ciphertext TEXT NOT NULL,
        created_at TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('queued', 'sent', 'received', 'failed')),
        error TEXT NULL,
        UNIQUE(conversation_id, sequence)
      );
      CREATE INDEX IF NOT EXISTS idx_mavika_local_messages_conversation
        ON mavika_local_messages(conversation_id, sequence, created_at);
      CREATE INDEX IF NOT EXISTS idx_mavika_local_messages_status
        ON mavika_local_messages(status, created_at);

      CREATE TABLE IF NOT EXISTS mavika_local_sync_state (
        conversation_id TEXT PRIMARY KEY NOT NULL
          REFERENCES mavika_local_conversations(id) ON DELETE CASCADE,
        last_fetched_sequence INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_mavika_outbox_retry
        ON mavika_outbox(entity_type, status, next_attempt_at, created_at);
    `);
    await db.execAsync("PRAGMA user_version = 4");
    version = 4;
  }
  if (version < 5) {
    await db.execAsync(`
      ALTER TABLE mavika_local_conversations ADD COLUMN server_conversation_id TEXT NULL;
      ALTER TABLE mavika_local_conversations ADD COLUMN sync_status TEXT NOT NULL DEFAULT 'synced';
      UPDATE mavika_local_conversations SET server_conversation_id = id WHERE server_conversation_id IS NULL;
      CREATE UNIQUE INDEX IF NOT EXISTS idx_mavika_local_conversations_server_id
        ON mavika_local_conversations(server_conversation_id);
      CREATE TABLE IF NOT EXISTS mavika_local_friends (
        owner_user_id TEXT NOT NULL,
        mavika_id TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY(owner_user_id, mavika_id)
      );
    `);
    await db.execAsync("PRAGMA user_version = 5");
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


export async function saveLocalFriends(friends, ownerUserId) {
  if (!ownerUserId) return [];
  const db = await getDatabase();
  const now = new Date().toISOString();
  const normalized = (Array.isArray(friends) ? friends : [])
    .map(friend => ({ mavika_id: String(friend?.mavika_id || friend?.peer_mavika_id || "").trim() }))
    .filter(friend => friend.mavika_id);
  await db.withTransactionAsync(async () => {
    for (const friend of normalized) {
      await db.runAsync(
        "INSERT INTO mavika_local_friends(owner_user_id, mavika_id, updated_at) VALUES (?, ?, ?) ON CONFLICT(owner_user_id, mavika_id) DO UPDATE SET updated_at = excluded.updated_at",
        ownerUserId, friend.mavika_id, now
      );
    }
    const ids = normalized.map(friend => friend.mavika_id);
    if (ids.length) {
      const placeholders = ids.map(() => "?").join(",");
      await db.runAsync("DELETE FROM mavika_local_friends WHERE owner_user_id = ? AND mavika_id NOT IN (" + placeholders + ")", ownerUserId, ...ids);
    } else {
      await db.runAsync("DELETE FROM mavika_local_friends WHERE owner_user_id = ?", ownerUserId);
    }
  });
  return normalized;
}

export async function listLocalFriends(ownerUserId) {
  if (!ownerUserId) return [];
  const db = await getDatabase();
  const rows = await db.getAllAsync("SELECT mavika_id FROM mavika_local_friends WHERE owner_user_id = ? ORDER BY mavika_id COLLATE NOCASE", ownerUserId);
  return rows.map(row => ({ mavika_id: row.mavika_id }));
}

export async function createLocalDirectConversation(peerMavikaId) {
  const db = await getDatabase();
  const id = makeId("local-conversation");
  const now = new Date().toISOString();
  const payload = await encryptPrivateText(JSON.stringify({ mavika_id: peerMavikaId }));
  const operationId = makeId("create-conversation");
  await db.withTransactionAsync(async () => {
    await db.runAsync(
      "INSERT INTO mavika_local_conversations(id, peer_mavika_id, created_at, updated_at, last_message_sequence, last_read_sequence, server_conversation_id, sync_status) VALUES (?, ?, ?, ?, 0, 0, NULL, 'pending')",
      id, peerMavikaId, now, now
    );
    await db.runAsync(
      "INSERT INTO mavika_outbox(operation_id, entity_type, entity_id, payload, created_at, status, attempt_count, next_attempt_at, last_error, updated_at) VALUES (?, 'direct_conversation', ?, ?, ?, 'pending', 0, NULL, NULL, ?)",
      operationId, id, payload, now, now
    );
  });
  return {
    conversationId: id, peerMavikaId, createdAt: now, updatedAt: now,
    lastMessageSequence: 0, lastReadSequence: 0, serverConversationId: null,
    syncStatus: "pending", lastMessage: null
  };
}

export async function getPendingDirectConversationOperations(limit = 20) {
  const db = await getDatabase();
  const rows = await db.getAllAsync(
    "SELECT operation_id, entity_id, payload, attempt_count FROM mavika_outbox WHERE entity_type = 'direct_conversation' AND status = 'pending' ORDER BY created_at ASC LIMIT ?",
    Math.max(1, Math.min(50, Number(limit) || 20))
  );
  return Promise.all(rows.map(async row => ({
    operationId: row.operation_id,
    localConversationId: row.entity_id,
    attemptCount: Number(row.attempt_count || 0),
    payload: JSON.parse(await decryptPrivateText(row.payload))
  })));
}

export async function markLocalConversationSynced(operationId, localConversationId, remoteConversation) {
  const db = await getDatabase();
  const now = new Date().toISOString();
  await db.withTransactionAsync(async () => {
    await db.runAsync(
      "UPDATE mavika_local_conversations SET server_conversation_id = ?, sync_status = 'synced', peer_mavika_id = ?, updated_at = ? WHERE id = ?",
      remoteConversation.conversation_id, remoteConversation.peer_mavika_id,
      remoteConversation.updated_at || now, localConversationId
    );
    await db.runAsync(
      "UPDATE mavika_outbox SET status = 'sent', last_error = NULL, updated_at = ? WHERE operation_id = ?",
      now, operationId
    );
  });
}

export async function getLocalConversationServerId(localConversationId) {
  const db = await getDatabase();
  const row = await db.getFirstAsync("SELECT server_conversation_id FROM mavika_local_conversations WHERE id = ?", localConversationId);
  return row?.server_conversation_id || null;
}

export async function saveLocalConversation(conversation) {
  const db = await getDatabase();
  const now = new Date().toISOString();
  const serverConversationId = String(conversation?.conversation_id || "").trim();
  const peerMavikaId = String(conversation?.peer_mavika_id || "").trim();
  if (!serverConversationId || !peerMavikaId) {
    throw makeError("Сервер вернул неполные данные диалога.", "MAVIKA_INVALID_CONVERSATION");
  }

  // A locally-created draft keeps its local primary key after server sync.
  // Resolve by server ID first so a refresh updates that row instead of
  // inserting a second row with the same unique server_conversation_id.
  let localConversationId = serverConversationId;
  await db.withTransactionAsync(async () => {
    const existing = await db.getFirstAsync(
      `SELECT id FROM mavika_local_conversations
       WHERE server_conversation_id = ? OR id = ?
       ORDER BY CASE WHEN server_conversation_id = ? THEN 0 ELSE 1 END
       LIMIT 1`,
      serverConversationId, serverConversationId, serverConversationId
    );

    if (existing?.id) {
      localConversationId = existing.id;
      await db.runAsync(
        `UPDATE mavika_local_conversations
         SET peer_mavika_id = ?,
             server_conversation_id = ?,
             sync_status = 'synced',
             updated_at = CASE
               WHEN updated_at < ? THEN ?
               ELSE updated_at
             END,
             last_message_sequence = MAX(last_message_sequence, ?),
             last_read_sequence = MAX(last_read_sequence, ?)
         WHERE id = ?`,
        peerMavikaId,
        serverConversationId,
        conversation.updated_at || now,
        conversation.updated_at || now,
        Number(conversation.last_message_sequence || 0),
        Number(conversation.last_read_sequence || 0),
        localConversationId
      );
    } else {
      await db.runAsync(
        `INSERT INTO mavika_local_conversations(
          id, peer_mavika_id, created_at, updated_at, last_message_sequence,
          last_read_sequence, server_conversation_id, sync_status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'synced')`,
        serverConversationId,
        peerMavikaId,
        conversation.created_at || now,
        conversation.updated_at || now,
        Number(conversation.last_message_sequence || 0),
        Number(conversation.last_read_sequence || 0),
        serverConversationId
      );
    }

    await db.runAsync(
      `INSERT OR IGNORE INTO mavika_local_sync_state(
        conversation_id, last_fetched_sequence, updated_at
      ) VALUES (?, 0, ?)`,
      localConversationId,
      now
    );
  });

  return localConversationId;
}

export async function listLocalConversations() {
  const db = await getDatabase();
  const rows = await db.getAllAsync(
    `SELECT c.*,
      (SELECT body_ciphertext FROM mavika_local_messages m
       WHERE m.conversation_id = c.id ORDER BY COALESCE(m.sequence, 2147483647) DESC, m.created_at DESC LIMIT 1) AS last_body,
      (SELECT status FROM mavika_local_messages m
       WHERE m.conversation_id = c.id ORDER BY COALESCE(m.sequence, 2147483647) DESC, m.created_at DESC LIMIT 1) AS last_status
     FROM mavika_local_conversations c
     ORDER BY c.updated_at DESC, c.id DESC`
  );
  return Promise.all(rows.map(async row => ({
    conversationId: row.id,
    serverConversationId: row.server_conversation_id || null,
    syncStatus: row.sync_status || "synced",
    peerMavikaId: row.peer_mavika_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastMessageSequence: Number(row.last_message_sequence),
    lastReadSequence: Number(row.last_read_sequence),
    lastMessage: row.last_body ? {
      body: await decryptPrivateText(row.last_body),
      status: row.last_status
    } : null
  })));
}

export async function queueLocalMessage({ conversationId, senderId, body, clientOperationId }) {
  const db = await getDatabase();
  const messageId = makeId("message");
  const createdAt = new Date().toISOString();
  const bodyCiphertext = await encryptPrivateText(body);
  const outboxPayload = await encryptPrivateText(JSON.stringify({
    conversation_id: conversationId,
    client_operation_id: clientOperationId,
    body
  }));
  await db.withTransactionAsync(async () => {
    await db.runAsync(
      `INSERT INTO mavika_local_messages(
        id, conversation_id, sender_id, client_operation_id,
        body_ciphertext, created_at, status
      ) VALUES (?, ?, ?, ?, ?, ?, 'queued')`,
      messageId, conversationId, senderId, clientOperationId, bodyCiphertext, createdAt
    );
    await db.runAsync(
      `INSERT INTO mavika_outbox(
        operation_id, entity_type, entity_id, payload, created_at, status,
        attempt_count, next_attempt_at, last_error, updated_at
      ) VALUES (?, 'message', ?, ?, ?, 'pending', 0, NULL, NULL, ?)`,
      clientOperationId, messageId, outboxPayload, createdAt, createdAt
    );
    await db.runAsync(
      "UPDATE mavika_local_conversations SET updated_at = ? WHERE id = ?",
      createdAt, conversationId
    );
  });
  return {
    id: messageId, conversationId, senderId, clientOperationId,
    body, createdAt, status: "queued", sequence: null
  };
}

export async function listLocalMessages(conversationId, limit = 100) {
  const db = await getDatabase();
  const rows = await db.getAllAsync(
    `SELECT id, server_id, sequence, sender_id, client_operation_id,
      body_ciphertext, created_at, status, error
     FROM mavika_local_messages
     WHERE conversation_id = ?
     ORDER BY CASE WHEN sequence IS NULL THEN 1 ELSE 0 END,
       sequence ASC, created_at ASC
     LIMIT ?`,
    conversationId, Math.max(1, Math.min(200, Number(limit) || 100))
  );
  return Promise.all(rows.map(async row => ({
    id: row.server_id || row.id,
    localId: row.id,
    sequence: row.sequence === null ? null : Number(row.sequence),
    senderId: row.sender_id,
    clientOperationId: row.client_operation_id,
    body: await decryptPrivateText(row.body_ciphertext),
    createdAt: row.created_at,
    status: row.status,
    error: row.error
  })));
}

export async function getPendingMessageOperations(limit = 20) {
  const db = await getDatabase();
  const rows = await db.getAllAsync(
    `SELECT operation_id, entity_id, payload, attempt_count
     FROM mavika_outbox
     WHERE entity_type = 'message' AND status = 'pending'
       AND (next_attempt_at IS NULL OR next_attempt_at <= ?)
     ORDER BY created_at ASC LIMIT ?`,
    new Date().toISOString(), Math.max(1, Math.min(50, Number(limit) || 20))
  );
  return Promise.all(rows.map(async row => ({
    operationId: row.operation_id,
    localMessageId: row.entity_id,
    attemptCount: Number(row.attempt_count || 0),
    payload: JSON.parse(await decryptPrivateText(row.payload))
  })));
}

export async function markLocalMessageSent(operationId, serverMessage) {
  const db = await getDatabase();
  await db.withTransactionAsync(async () => {
    const row = await db.getFirstAsync(
      "SELECT conversation_id FROM mavika_local_messages WHERE client_operation_id = ?",
      operationId
    );
    if (!row) return;
    await db.runAsync(
      `UPDATE mavika_local_messages
       SET server_id = ?, sequence = ?, created_at = ?, status = 'sent', error = NULL
       WHERE client_operation_id = ?`,
      serverMessage.id, serverMessage.sequence, serverMessage.created_at, operationId
    );
    await db.runAsync(
      "UPDATE mavika_outbox SET status = 'sent', last_error = NULL, updated_at = ? WHERE operation_id = ?",
      new Date().toISOString(), operationId
    );
    await db.runAsync(
      `UPDATE mavika_local_conversations
       SET last_message_sequence = MAX(last_message_sequence, ?), updated_at = ?
       WHERE id = ?`,
      Number(serverMessage.sequence), serverMessage.created_at, row.conversation_id
    );
  });
}

export async function markLocalMessageFailed(operationId, errorMessage) {
  const db = await getDatabase();
  const now = new Date().toISOString();
  await db.withTransactionAsync(async () => {
    await db.runAsync(
      "UPDATE mavika_local_messages SET status = 'failed', error = ? WHERE client_operation_id = ?",
      String(errorMessage || "Не удалось отправить сообщение").slice(0, 300), operationId
    );
    await db.runAsync(
      "UPDATE mavika_outbox SET status = 'failed', last_error = ?, updated_at = ? WHERE operation_id = ?",
      String(errorMessage || "send_failed").slice(0, 300), now, operationId
    );
  });
}

export async function retryLocalMessage(operationId) {
  const db = await getDatabase();
  const now = new Date().toISOString();
  await db.withTransactionAsync(async () => {
    await db.runAsync(
      "UPDATE mavika_local_messages SET status = 'queued', error = NULL WHERE client_operation_id = ?",
      operationId
    );
    await db.runAsync(
      `UPDATE mavika_outbox
       SET status = 'pending', next_attempt_at = NULL, last_error = NULL, updated_at = ?
       WHERE operation_id = ? AND entity_type = 'message'`,
      now, operationId
    );
  });
}

export async function recordMessageRetry(operationId, attemptCount, errorMessage) {
  const db = await getDatabase();
  const exponent = Math.min(8, Math.max(0, Number(attemptCount) || 0));
  const delayMs = Math.min(5 * 60 * 1000, 1000 * (2 ** exponent));
  const nextAttempt = new Date(Date.now() + delayMs).toISOString();
  await db.runAsync(
    `UPDATE mavika_outbox
     SET attempt_count = attempt_count + 1, next_attempt_at = ?,
         last_error = ?, updated_at = ?
     WHERE operation_id = ? AND status = 'pending'`,
    nextAttempt, String(errorMessage || "network_error").slice(0, 300),
    new Date().toISOString(), operationId
  );
}

export async function saveIncomingMessage(conversationId, message, currentUserId) {
  const db = await getDatabase();
  const ciphertext = await encryptPrivateText(message.body);
  const localId = makeId("message");
  await db.withTransactionAsync(async () => {
    await db.runAsync(
      `INSERT OR IGNORE INTO mavika_local_messages(
        id, server_id, conversation_id, sequence, sender_id,
        client_operation_id, body_ciphertext, created_at, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      localId, message.id, conversationId, Number(message.sequence), message.sender_id,
      message.client_operation_id, ciphertext, message.created_at,
      message.sender_id === currentUserId ? "sent" : "received"
    );
    await db.runAsync(
      `UPDATE mavika_local_conversations
       SET last_message_sequence = MAX(last_message_sequence, ?), updated_at = ?
       WHERE id = ?`,
      Number(message.sequence), message.created_at, conversationId
    );
    await db.runAsync(
      `UPDATE mavika_local_sync_state
       SET last_fetched_sequence = MAX(last_fetched_sequence, ?), updated_at = ?
       WHERE conversation_id = ?`,
      Number(message.sequence), new Date().toISOString(), conversationId
    );
  });
}

export async function updateLocalReadCursor(conversationId, sequence) {
  const db = await getDatabase();
  await db.runAsync(
    `UPDATE mavika_local_conversations
     SET last_read_sequence = MAX(last_read_sequence, ?)
     WHERE id = ?`,
    Number(sequence), conversationId
  );
}
