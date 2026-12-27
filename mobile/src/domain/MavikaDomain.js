export const COLLECTIONS = ["meetings", "notes", "tasks"];
export const PERSONAL_SPACE_ID = "space-personal-local";
export const LOCAL_OWNER_ID = "local-user";
export const RECORD_VISIBILITY = ["private", "shared"];

export function canReadRecord(record, context = {}) {
  if (!record || typeof record !== "object") return false;
  if (record.visibility !== "shared") return record.ownerId === (context.ownerId || LOCAL_OWNER_ID);
  return Array.isArray(context.spaceIds) && context.spaceIds.includes(record.spaceId);
}

export function canWriteRecord(record, context = {}) {
  if (!canReadRecord(record, context)) return false;
  return record.ownerId === (context.ownerId || LOCAL_OWNER_ID) || context.role === "owner" || context.role === "editor";
}

export function localDateKey(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function isValidDateKey(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
}

export function isValidTime(value) {
  return typeof value === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
}

export function shiftMonthDateKey(dateKey, monthDelta) {
  if (!isValidDateKey(dateKey) || !Number.isInteger(monthDelta)) return localDateKey();
  const [year, month, day] = dateKey.split("-").map(Number);
  const targetMonth = new Date(year, month - 1 + monthDelta, 1);
  const lastDay = new Date(targetMonth.getFullYear(), targetMonth.getMonth() + 1, 0).getDate();
  return localDateKey(new Date(targetMonth.getFullYear(), targetMonth.getMonth(), Math.min(day, lastDay)));
}

export function removeRecordAndRelations(current, type, id) {
  const key = type === "meeting" ? "meetings" : type === "note" ? "notes" : "tasks";
  const next = { ...current };
  for (const collection of COLLECTIONS) {
    next[collection] = (current[collection] || [])
      .filter(item => !(collection === key && item.id === id))
      .map(item => ({
        ...item,
        relatedIds: (Array.isArray(item.relatedIds) ? item.relatedIds : []).filter(linkedId => linkedId !== id)
      }));
  }
  return next;
}

export function normalizeData(input, defaults, options = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Некорректная структура резервной копии.");
  for (const key of COLLECTIONS) {
    if (!Array.isArray(input[key])) throw new Error(`Коллекция ${key} отсутствует или повреждена.`);
    if (input[key].length > 10000) throw new Error("Слишком много записей в резервной копии.");
  }
  if (input.profile !== undefined && (!input.profile || typeof input.profile !== "object" || Array.isArray(input.profile))) throw new Error("Некорректный профиль.");
  if (input.settings !== undefined && (!input.settings || typeof input.settings !== "object" || Array.isArray(input.settings))) throw new Error("Некорректные настройки.");
  const all = COLLECTIONS.flatMap(key => input[key]);
  const ids = all.map(item => item && item.id);
  if (ids.some(id => typeof id !== "string" || !id.trim() || id.length > 128) || new Set(ids).size !== ids.length) {
    throw new Error("Найдены пустые или повторяющиеся идентификаторы.");
  }
  const known = new Set(ids);
  let totalAttachmentBytes = 0;
  const normalizeCollection = key => input[key].map(item => {
    if (!item || typeof item !== "object" || Array.isArray(item)) throw new Error("Повреждена запись.");
    if (typeof item.title !== "string" || !item.title.trim() || item.title.length > 500) throw new Error("Некорректное название записи.");
    if (item.category !== undefined && (typeof item.category !== "string" || item.category.length > 40)) throw new Error("Некорректная категория.");
    for (const field of ["body","description","place"]) {
      if (item[field] !== undefined && (typeof item[field] !== "string" || item[field].length > 50000)) throw new Error(`Некорректное поле: ${field}.`);
    }
    if (key === "meetings") {
      if (item.date !== undefined && (typeof item.date !== "string" || item.date.length > 40)) throw new Error("Некорректное поле даты встречи.");
      if (item.time !== undefined && (typeof item.time !== "string" || item.time.length > 20)) throw new Error("Некорректное поле времени встречи.");
      if (options.forRestore && item.repeatRule && !["none","daily","weekly","monthly"].includes(item.repeatRule)) throw new Error("Неизвестное правило повторения встречи.");
      if (options.forRestore && item.people !== undefined && (!Number.isInteger(Number(item.people)) || Number(item.people) < 1 || Number(item.people) > 50)) throw new Error("Некорректное количество участников.");
    }
    if (key === "tasks" && item.due !== undefined && (typeof item.due !== "string" || item.due.length > 40)) throw new Error("Некорректное поле срока задачи.");
    const relatedIds = Array.isArray(item.relatedIds) ? item.relatedIds.filter(id => typeof id === "string" && known.has(id) && id !== item.id) : [];
    const attachments = Array.isArray(item.attachments) ? item.attachments : [];
    if (attachments.length > 10) throw new Error("Слишком много вложений в одной записи.");
    const safeAttachments = attachments.map(attachment => {
      if (!attachment || typeof attachment !== "object" || typeof attachment.name !== "string" ||
          !attachment.name.trim() || attachment.name.length > 180 || typeof attachment.uri !== "string" || !attachment.uri.trim() ||
          !Number.isFinite(Number(attachment.size)) || Number(attachment.size) < 0 ||
          Number(attachment.size) > 5 * 1024 * 1024) throw new Error("Повреждены метаданные вложения.");
      totalAttachmentBytes += Number(attachment.size);
      if (totalAttachmentBytes > 15 * 1024 * 1024) throw new Error("Общий размер вложений превышает 15 МБ.");
      if (attachment.backupBase64 !== undefined &&
          (typeof attachment.backupBase64 !== "string" || attachment.backupBase64.length > 7 * 1024 * 1024 ||
           !/^[A-Za-z0-9+/]+={0,2}$/.test(attachment.backupBase64))) {
        throw new Error("Вложение в резервной копии превышает допустимый размер.");
      }
      return { ...attachment, size: Number(attachment.size) };
    });
    return {
      ...item,
      spaceId: typeof item.spaceId === "string" && item.spaceId ? item.spaceId : PERSONAL_SPACE_ID,
      ownerId: typeof item.ownerId === "string" && item.ownerId ? item.ownerId : LOCAL_OWNER_ID,
      visibility: RECORD_VISIBILITY.includes(item.visibility) ? item.visibility : "private",
      createdAt: typeof item.createdAt === "string" ? item.createdAt : new Date().toISOString(),
      updatedAt: typeof item.updatedAt === "string" ? item.updatedAt : (typeof item.updatedAtISO === "string" ? item.updatedAtISO : new Date().toISOString()),
      title: item.title.trim(),
      category: typeof item.category === "string" ? item.category.trim() : "",
      relatedIds: [...new Set(relatedIds)],
      attachments: safeAttachments,
      archived: item.archived === true,
      ...(key === "meetings" ? { people: Number.isInteger(Number(item.people)) && Number(item.people) >= 1 && Number(item.people) <= 50 ? Number(item.people) : 1, repeatRule: ["none","daily","weekly","monthly"].includes(item.repeatRule) ? item.repeatRule : "none" } : {}),
      ...(key === "tasks" ? { done: item.done === true, priority: ["Низкий","Обычный","Высокий"].includes(item.priority) ? item.priority : "Обычный" } : {}),
      ...(["meetings","tasks"].includes(key) ? { notificationIds: options.forRestore ? [] : (Array.isArray(item.notificationIds) ? item.notificationIds.filter(id => typeof id === "string").slice(0,12) : []) } : {})
    };
  });
  const normalized = {
    ...defaults,
    ...input,
    version: 3,
    theme: input.theme === "emerald" ? "emerald" : "light",
    spaces: input.spaces && typeof input.spaces === "object" ? {
      personal: { id: PERSONAL_SPACE_ID, type: "personal", ownerId: LOCAL_OWNER_ID, ...(input.spaces.personal || {}) },
      shared: Array.isArray(input.spaces.shared) ? input.spaces.shared.filter(space => space && typeof space.id === "string" && space.id !== PERSONAL_SPACE_ID) : []
    } : { personal: { id: PERSONAL_SPACE_ID, type: "personal", ownerId: LOCAL_OWNER_ID }, shared: [] },
    profile: {
      ...defaults.profile,
      ...(input.profile || {}),
      displayName: typeof input.profile?.displayName === "string" ? input.profile.displayName.slice(0,40) : defaults.profile.displayName
    },
    settings: { ...defaults.settings, ...(input.settings || {}), notifications: options.forRestore ? false : input.settings?.notifications === true },
    meetings: normalizeCollection("meetings"),
    notes: normalizeCollection("notes"),
    tasks: normalizeCollection("tasks"),
    history: Array.isArray(input.history) ? input.history.filter(entry => entry && typeof entry.action === "string" && entry.action.length <= 80 && typeof entry.title === "string" && entry.title.length <= 500).slice(0, 100) : []
  };
  const byId = new Map(COLLECTIONS.flatMap(key => normalized[key]).map(item => [item.id, item]));
  for (const collection of COLLECTIONS) {
    normalized[collection] = normalized[collection].map(item => ({
      ...item,
      relatedIds: item.relatedIds.reduce((idsForItem, relatedId) => {
        const target = byId.get(relatedId);
        if (target && !target.relatedIds.includes(item.id)) target.relatedIds.push(item.id);
        idsForItem.push(relatedId);
        return idsForItem;
      }, [])
    }));
  }
  return normalized;
}

export function searchRecords(data, query, collection) {
  const q = String(query || "").trim().toLocaleLowerCase();
  if (!q) return [];
  const sources = collection ? [[collection, data[collection] || []]] : COLLECTIONS.map(key => [key, data[key] || []]);
  return sources.flatMap(([key, items]) => items
    .filter(item => !item.archived)
    .filter(item => [item.title, item.body, item.description, item.place, item.category].some(value =>
      typeof value === "string" && value.toLocaleLowerCase().includes(q)
    ))
    .map(item => ({ ...item, collection: key })));
}

export function meetingOccursOnDate(meeting, dateKey) {
  if (!meeting || meeting.archived || !isValidDateKey(meeting.date) || !isValidDateKey(dateKey) || dateKey < meeting.date) return false;
  const rule = meeting.repeatRule || "none";
  if (rule === "daily") return true;
  const base = new Date(Number(meeting.date.slice(0,4)), Number(meeting.date.slice(5,7)) - 1, Number(meeting.date.slice(8,10)));
  const target = new Date(Number(dateKey.slice(0,4)), Number(dateKey.slice(5,7)) - 1, Number(dateKey.slice(8,10)));
  if (rule === "weekly") return base.getDay() === target.getDay();
  if (rule === "monthly") { const lastDay = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate(); return Math.min(base.getDate(), lastDay) === target.getDate(); }
  return dateKey === meeting.date;
}

export function upcomingMeetings(meetings, today = localDateKey(), horizonDays = 90) {
  const [year, month, day] = today.split("-").map(Number);
  const occurrences = [];
  for (let offset = 0; offset <= horizonDays; offset += 1) {
    const dateKey = localDateKey(new Date(year, month - 1, day + offset));
    for (const meeting of meetings) {
      if (meetingOccursOnDate(meeting, dateKey)) {
        occurrences.push({ ...meeting, date: dateKey, seriesId: meeting.id, occurrenceKey: meeting.id + "@" + dateKey });
      }
    }
  }
  return occurrences.sort((a, b) => a.date.localeCompare(b.date) || String(a.time || "").localeCompare(String(b.time || "")));
}

export function validateDataIntegrity(data) {
  const all = COLLECTIONS.flatMap(key => data[key] || []);
  const ids = all.map(item => item.id);
  const known = new Set(ids);
  const dangling = all.reduce((n, item) => n + (Array.isArray(item.relatedIds) ? item.relatedIds.filter(id => !known.has(id)).length : 0), 0);
  const asymmetric = all.reduce((n, item) => n + (Array.isArray(item.relatedIds) ? item.relatedIds.filter(id => {
    const target = all.find(entry => entry.id === id);
    return target && !(Array.isArray(target.relatedIds) && target.relatedIds.includes(item.id));
  }).length : 0), 0);
  return { uniqueIds: ids.length === new Set(ids).size, dangling, asymmetric };
}
