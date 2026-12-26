export const CURRENT_SCHEMA_VERSION = 3;

function fail(message, code) {
  const error = new Error(message);
  error.code = code;
  throw error;
}

const clone = value => JSON.parse(JSON.stringify(value));

function migrateV1ToV2(input) {
  const next = clone(input);
  next.version = 2;
  if (!Array.isArray(next.history)) next.history = [];
  if (!next.settings || typeof next.settings !== "object" || Array.isArray(next.settings)) {
    next.settings = { notifications: false };
  }
  return next;
}

function migrateV2ToV3(input) {
  const next = clone(input);
  const now = new Date().toISOString();
  next.spaces = next.spaces && typeof next.spaces === "object" ? next.spaces : {};
  next.spaces.personal = {
    id: "space-personal-local",
    type: "personal",
    ownerId: "local-user",
    ...(next.spaces.personal || {})
  };
  next.spaces.shared = Array.isArray(next.spaces.shared) ? next.spaces.shared : [];
  for (const collection of ["meetings", "notes", "tasks"]) {
    if (!Array.isArray(next[collection])) {
      fail("Коллекция " + collection + " отсутствует или повреждена.", "MAVIKA_INVALID_DATA");
    }
    next[collection] = next[collection].map(record => ({
      ...record,
      spaceId: typeof record.spaceId === "string" && record.spaceId ? record.spaceId : "space-personal-local",
      ownerId: typeof record.ownerId === "string" && record.ownerId ? record.ownerId : "local-user",
      visibility: record.visibility === "shared" ? "shared" : "private",
      createdAt: typeof record.createdAt === "string" ? record.createdAt : (record.updatedAtISO || now),
      updatedAt: typeof record.updatedAt === "string" ? record.updatedAt : (record.updatedAtISO || now)
    }));
  }
  next.version = 3;
  return next;
}

const MIGRATIONS = { 1: migrateV1ToV2, 2: migrateV2ToV3 };

export function migrateSnapshot(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    fail("Некорректная структура локальных данных.", "MAVIKA_INVALID_DATA");
  }
  let version = Number.isInteger(input.version) ? input.version : 1;
  if (version < 1) fail("Неизвестная версия данных.", "MAVIKA_INVALID_DATA");
  if (version > CURRENT_SCHEMA_VERSION) {
    fail("Данные созданы более новой версией MAVIKA. Запись заблокирована во избежание потери данных.", "MAVIKA_SCHEMA_NEWER");
  }
  let current = clone(input);
  while (version < CURRENT_SCHEMA_VERSION) {
    const migration = MIGRATIONS[version];
    if (typeof migration !== "function") {
      fail("Отсутствует миграция схемы " + version + ".", "MAVIKA_MIGRATION_MISSING");
    }
    current = migration(current);
    version = current.version;
    if (!Number.isInteger(version) || version <= 0) {
      fail("Миграция вернула некорректную версию схемы.", "MAVIKA_MIGRATION_INVALID");
    }
  }
  return current;
}
