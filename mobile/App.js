import React, { useEffect, useMemo, useRef, useState } from "react";
import { decryptPrivateText, isEncryptedPrivateText } from "./src/security/MavikaSecurity";
import { isValidDateKey, isValidTime, localDateKey, shiftMonthDateKey, normalizeData, removeRecordAndRelations, meetingOccursOnDate, upcomingMeetings, validateDataIntegrity } from "./src/domain/MavikaDomain";
import { decryptPortableBackup, encryptPortableBackup, isPortableBackup } from "./src/security/MavikaPortableBackup";
import { requestLocalNotificationPermission, scheduleRecordReminder } from "./src/services/MavikaNotifications";
import { addAttachmentPayloadForBackup, cleanupAttachmentPreviews, deleteEncryptedAttachment, openEncryptedAttachment, pickBackupFile, pickEncryptedAttachments, restoreAttachmentPayload } from "./src/security/MavikaAttachments";
import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import {
  Alert,
  AppState,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StatusBar,
  Text,
  TextInput,
  View,
  useWindowDimensions
} from "react-native";
import * as Notifications from "expo-notifications";
import { BrandMark, ActionButton, SectionTitle, formatMeetingDate, MeetingCard, EmptyState, TabButton, SpaceSwitcher, MavikaIcon, GlassSurface } from "./src/components/MavikaUI";
import { styles } from "./src/theme/MavikaStyles";
import { loadLocalData, saveLocalData, diagnoseLocalRepository } from "./src/storage/MavikaLocalRepository";
import { migrateSnapshot } from "./src/domain/MavikaMigrations";
import { createMavikaId } from "./src/domain/MavikaIds";
import { MAVIKA_TABS, MAVIKA_SHARED_MODULES } from "./src/navigation/MavikaNavigation";
import { MAVIKA_LIGHT_THEME, MAVIKA_DARK_THEME } from "./src/theme/MavikaDesignSystem";
import FriendsScreen from "./src/screens/FriendsScreen";
import MessagesScreen from "./src/screens/MessagesScreen";
import MavikaRedesignPreview from "./src/screens/MavikaRedesignPreview";

const THEMES = { light: MAVIKA_LIGHT_THEME, emerald: MAVIKA_DARK_THEME };

const makeInitialData = () => ({
  version: 3,
  spaces: { personal: { id: "space-personal-local", type: "personal", ownerId: "local-user" }, shared: [] },
  theme: "light",
  profile: { displayName: "Моё пространство", mavikaId: "DEMO-0001" },
  settings: { notifications: false },
  history: [],
  meetings: [
    { id: "demo-meeting-1", title: "Прогулка в парке", date: "2026-12-27", time: "14:00", place: "Центральный парк", people: 3, description: "Неспешная прогулка и разговоры." },
    { id: "demo-meeting-2", title: "Вечер настольных игр", date: "2026-12-29", time: "18:30", place: "У друзей", people: 5, description: "Возьмём любимые игры и устроим уютный вечер." },
    { id: "demo-meeting-3", title: "Кофе и разговоры", date: "2027-01-03", time: "12:00", place: "Место не выбрано", people: 2, description: "Время пока предварительное." }
  ],
  notes: [
    { id: "demo-note-1", title: "Идеи для MAVIKA", body: "Личное пространство должно оставаться доступным без интернета.", updatedAt: "25 декабря" },
    { id: "demo-note-2", title: "Не забыть", body: "Сохранить хорошие моменты и договорённости после встреч.", updatedAt: "Сегодня" }
  ],
  tasks: [
    { id: "demo-task-1", title: "Продумать планы на неделю", done: false, due: "2026-12-28" },
    { id: "demo-task-2", title: "Записать идеи для проекта", done: true, due: "2026-12-25" }
  ]
});

const PIKA_TIPS = [
  "У тебя есть незавершённые задачи. Выбери одну небольшую и начни с неё.",
  "Проверь ближайшие встречи: место и время можно уточнить заранее.",
  "Свяжи заметку с встречей или задачей — важная мысль не потеряется отдельно от дела.",
  "Идеи можно сохранять без интернета. Они останутся в личном пространстве на этом устройстве.",
  "Перед крупными изменениями полезно создать резервную копию."
];

export default function App() {
  const [data, setData] = useState(makeInitialData);
  const pendingSnapshot = useRef(null);
  const persistenceRunning = useRef(false);
  const persistenceRetryCount = useRef(0);
  const pendingAttachmentCleanup = useRef(new Set());
  const taskToggleLocks = useRef(new Set());
  const archiveLocks = useRef(new Set());
  const saveFormLock = useRef(false);
  const [persistenceRetry, setPersistenceRetry] = useState(0);
  const [hydrated, setHydrated] = useState(false);
  const [storageReady, setStorageReady] = useState(false);
  const [storageError, setStorageError] = useState(null);
  const [activeTab, setActiveTab] = useState("home");
  const [showRedesignPreview, setShowRedesignPreview] = useState(false);
  const [activeSpace, setActiveSpace] = useState("personal");
  const [activeSharedModule, setActiveSharedModule] = useState(null);
  useEffect(() => {
    setSearchQuery("");
    setCategoryFilter("");
    setShowArchived(false);
  }, [activeTab]);
  const [formType, setFormType] = useState(null);
  const [editingItemId, setEditingItemId] = useState(null);
  const [formTitle, setFormTitle] = useState("");
  const [formBody, setFormBody] = useState("");
  const [formDate, setFormDate] = useState(localDateKey());
  const [formTime, setFormTime] = useState("12:00");
  const [formPlace, setFormPlace] = useState("");
  const [formCategory, setFormCategory] = useState("");
  const [formRepeat, setFormRepeat] = useState("none");
  const [formPriority, setFormPriority] = useState("Обычный");
  const [formPeople, setFormPeople] = useState("1");
  const [formAttachments, setFormAttachments] = useState([]);
  const formOriginalAttachmentIds = useRef(new Set());
  const [searchQuery, setSearchQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const [selectedMeeting, setSelectedMeeting] = useState(null);
  useEffect(() => {
    if (!selectedMeeting) return;
    const latestMeeting = data.meetings.find(item => item.id === selectedMeeting.id);
    if (!latestMeeting) {
      setSelectedMeeting(null);
      return;
    }
    if (latestMeeting !== selectedMeeting) setSelectedMeeting(latestMeeting);
  }, [data.meetings, selectedMeeting]);
  const [pikaTipIndex, setPikaTipIndex] = useState(0);
  const [calendarDate, setCalendarDate] = useState(new Date());
  const [selectedCalendarDay, setSelectedCalendarDay] = useState(localDateKey());
  const [showRestore, setShowRestore] = useState(false);
  const [restoreText, setRestoreText] = useState("");
  const [restorePassword, setRestorePassword] = useState("");
  const [showBackupExport, setShowBackupExport] = useState(false);
  const [backupPassword, setBackupPassword] = useState("");
  const [backupPasswordConfirm, setBackupPasswordConfirm] = useState("");
  const [diagnosticReport, setDiagnosticReport] = useState(null);
  const [linkPicker, setLinkPicker] = useState(null);
  const { width: windowWidth } = useWindowDimensions();
  const isTablet = windowWidth >= 700;

  const theme = THEMES[data.theme] || THEMES.light;
  const upcomingCount = upcomingMeetings(data.meetings).length;
  const completedTasks = useMemo(() => data.tasks.filter(task => task.done).length, [data.tasks]);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const loaded = await loadLocalData({ defaults: makeInitialData, normalize: normalizeData });
        if (!mounted) return;
        setData(loaded);
        setStorageReady(true);
      } catch (error) {
        if (mounted) {
          const message = error?.code === "MAVIKA_SCHEMA_NEWER"
            ? "Эта база создана более новой версией MAVIKA. Данные сохранены без изменений. Установи совместимую версию приложения."
            : "Не удалось безопасно открыть локальную базу. Исходные данные не будут перезаписаны демонстрационными значениями. Проверь резервную копию.";
          setStorageError(message);
          Alert.alert("Защита локальных данных", message);
        }
      } finally { if (mounted) setHydrated(true); }
    })();
    return () => { mounted = false; };
  }, []);

  useEffect(() => {
    if (!hydrated || !storageReady) return;
    pendingSnapshot.current = JSON.stringify({ ...data, version: 3 });
    if (persistenceRunning.current) return;
    persistenceRunning.current = true;
    const persistPendingSnapshot = async () => {
      try {
        while (pendingSnapshot.current !== null) {
          const snapshot = pendingSnapshot.current;
          pendingSnapshot.current = null;
          try {
            await saveLocalData(JSON.parse(snapshot), { normalize: normalizeData, defaults: makeInitialData });
            if (pendingAttachmentCleanup.current.size) {
              const protectedUris = new Set();
              const collectUris = text => {
                if (!text) return;
                const parsed = JSON.parse(text);
                for (const collection of ["meetings", "notes", "tasks"]) {
                  for (const item of parsed[collection] || []) for (const attachment of item.attachments || []) if (attachment.uri) protectedUris.add(attachment.uri);
                }
              };
              collectUris(snapshot);
              collectUris(pendingSnapshot.current);
              for (const uri of [...pendingAttachmentCleanup.current]) {
                if (!protectedUris.has(uri)) { deleteEncryptedAttachment({ uri }); pendingAttachmentCleanup.current.delete(uri); }
              }
            }
          } catch (error) { if (pendingSnapshot.current === null) pendingSnapshot.current = snapshot; throw error; }
        }
      } catch (error) {
        persistenceRetryCount.current += 1;
        if (persistenceRetryCount.current <= 5) {
          const delay = Math.min(30000, 1000 * (2 ** (persistenceRetryCount.current - 1)));
          setTimeout(() => setPersistenceRetry(value => value + 1), delay);
        } else Alert.alert("Не удалось сохранить", "MAVIKA не смогла записать последние изменения в локальную базу после нескольких попыток. Проверь свободное место и доступ к хранилищу.");
      } finally {
        persistenceRunning.current = false;
        if (pendingSnapshot.current === null) persistenceRetryCount.current = 0;
      }
    };
    persistPendingSnapshot();
  }, [data, hydrated, storageReady, persistenceRetry]);

  useEffect(() => { cleanupAttachmentPreviews(); }, []);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", state => {
      if (state === "active" && pendingSnapshot.current !== null && !persistenceRunning.current) {
        persistenceRetryCount.current = 0;
        setPersistenceRetry(value => value + 1);
      }
    });
    return () => subscription.remove();
  }, []);

  const updateData = patch => setData(current => ({ ...current, ...patch }));

  const collectionKey = type => type === "meeting" ? "meetings" : type === "note" ? "notes" : "tasks";
  const renderCategoryFilters = collection => {
    const categories = [...new Set(data[collection].map(item => item.category).filter(value => typeof value === "string" && value.trim()))].sort((a,b) => a.localeCompare(b,"ru"));
    return <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{gap:8,marginBottom:12}}>
      {["",...categories].map(value => <Pressable key={value || "__all"} onPress={() => setCategoryFilter(value)} style={{paddingHorizontal:12,paddingVertical:8,borderRadius:18,backgroundColor:categoryFilter===value?theme.primarySoft:theme.surface,borderWidth:1,borderColor:categoryFilter===value?theme.primary:theme.line}}>
        <Text style={{fontSize:11,fontWeight:"700",color:categoryFilter===value?theme.primary:theme.muted}}>{value || "Все категории"}</Text>
      </Pressable>)}
    </ScrollView>;
  };

  const openLinkPicker = (sourceType, sourceId, targetType) => {
    const targetKey = collectionKey(targetType);
    const available = data[targetKey].filter(item => item.id !== sourceId);
    if (!available.length) {
      Alert.alert("Пока нечего связывать", targetType === "note" ? "Сначала создай заметку." : targetType === "task" ? "Сначала создай задачу." : "Сначала создай встречу.");
      return;
    }
    setLinkPicker({ sourceType, sourceId, targetType });
  };

  const linkRecords = (sourceType, sourceId, targetType, targetId) => {
    const sourceKey = collectionKey(sourceType);
    const targetKey = collectionKey(targetType);
    setData(current => {
      const sourceExists = current[sourceKey].some(item => item.id === sourceId);
      const targetExists = current[targetKey].some(item => item.id === targetId);
      if (!sourceExists || !targetExists) return current;
      const addLink = item => ({ ...item, relatedIds: [...new Set([...(Array.isArray(item.relatedIds) ? item.relatedIds : []), targetId])] });
      const addReverseLink = item => ({ ...item, relatedIds: [...new Set([...(Array.isArray(item.relatedIds) ? item.relatedIds : []), sourceId])] });
      return {
        ...current,
        [sourceKey]: current[sourceKey].map(item => item.id === sourceId ? addLink(item) : item),
        [targetKey]: current[targetKey].map(item => item.id === targetId ? addReverseLink(item) : item),
        history: [{ id: createMavikaId("history"), action: "Связаны записи", type: sourceType, title: current[sourceKey].find(item => item.id === sourceId)?.title || "Запись", at: new Date().toISOString() }, ...(current.history || [])].slice(0, 100)
      };
    });
    setLinkPicker(null);
  };

  const getRelatedTitles = item => {
    const ids = Array.isArray(item?.relatedIds) ? item.relatedIds : [];
    return [...data.meetings, ...data.notes, ...data.tasks]
      .filter(entry => ids.includes(entry.id))
      .map(entry => entry.title);
  };

  const openForm = (type, item = null) => {
    setFormType(type);
    setEditingItemId(item?.id || null);
    setFormTitle(item?.title || "");
    setFormBody(item?.description || item?.body || "");
    setFormDate(item?.date || item?.due || localDateKey());
    setFormTime(item?.time || "12:00");
    setFormPlace(item?.place || "");
    setFormCategory(item?.category || "");
    setFormRepeat(item?.repeatRule || "none");
    setFormPriority(item?.priority || "Обычный");
    setFormPeople(String(item?.people ?? 1));
    const initialAttachments = Array.isArray(item?.attachments) ? item.attachments : [];
    formOriginalAttachmentIds.current = new Set(initialAttachments.map(attachment => attachment.id));
    setFormAttachments(initialAttachments);
  };

  const recordHistory = (action, type, item) => {
    setData(current => ({
      ...current,
      history: [{ id: createMavikaId("history"), action, type, title: item?.title || "Запись", at: new Date().toISOString() }, ...(current.history || [])].slice(0, 100)
    }));
  };

  const queueAttachmentCleanup = attachments => {
    (attachments || []).forEach(attachment => {
      if (attachment?.uri) pendingAttachmentCleanup.current.add(attachment.uri);
    });
  };
  const closeForm = (discard = true) => {
    if (discard !== false) {
      formAttachments
        .filter(attachment => !formOriginalAttachmentIds.current.has(attachment.id))
        .forEach(deleteEncryptedAttachment);
    }
    formOriginalAttachmentIds.current = new Set();
    setFormAttachments([]);
    setFormType(null);
    setEditingItemId(null);
  };
  const pickAttachments = async () => {
    try { setFormAttachments(await pickEncryptedAttachments(formAttachments)); }
    catch (error) { Alert.alert("Не удалось добавить файл", error.message || "Проверь размер файла и свободное место."); }
  };
  const removeFormAttachment = id => setFormAttachments(current => current.filter(item => item.id !== id));
  const previewAttachment = async attachment => {
    try { await openEncryptedAttachment(attachment); }
    catch (error) { Alert.alert("Не удалось открыть вложение", error.message || "Файл недоступен или повреждён."); }
  };
  const unlinkAllRelations = (type, id) => {
    const key = collectionKey(type);
    setData(current => {
      const item = current[key].find(entry => entry.id === id);
      if (!item || !Array.isArray(item.relatedIds) || !item.relatedIds.length) return current;
      const linked = new Set(item.relatedIds);
      const next = { ...current };
      for (const collection of ["meetings","notes","tasks"]) {
        next[collection] = current[collection].map(entry => {
          if (entry.id === id || !linked.has(entry.id)) return entry;
          return { ...entry, relatedIds: (entry.relatedIds || []).filter(linkedId => linkedId !== id) };
        });
      }
      next[key] = next[key].map(entry => entry.id === id ? { ...entry, relatedIds: [] } : entry);
      next.history = [{ id: createMavikaId("history"), action: "Связи удалены", type, title: item.title, at: new Date().toISOString() }, ...(current.history || [])].slice(0,100);
      return next;
    });
  };

  const archiveItem = async (type, id) => {
    const lockKey = type + ":" + id;
    if (archiveLocks.current.has(lockKey)) return;
    archiveLocks.current.add(lockKey);
    try {
      const key = collectionKey(type);
      const item = data[key].find(entry => entry.id === id);
      if (!item) return;
      const archived = !item.archived;
      if (archived && Array.isArray(item.notificationIds)) {
        await Promise.all(item.notificationIds.map(notificationId => Notifications.cancelScheduledNotificationAsync(notificationId).catch(() => {})));
      }
      let notificationIds = [];
      if (!archived && data.settings.notifications && (type === "meeting" || (type === "task" && !item.done))) {
        try { notificationIds = await scheduleRecordReminder({ ...item, archived: false, notificationIds: [] }, type); }
        catch { Alert.alert("Напоминание не создано", "Запись восстановлена из архива, но уведомление не удалось запланировать."); }
      }
      setData(current => {
        const history = [{ id: createMavikaId("history"), action: archived ? "Архивировано" : "Восстановлено из архива", title: item.title, type, at: new Date().toISOString() }, ...(current.history || [])].slice(0, 100);
        return { ...current, [key]: current[key].map(entry => entry.id === id ? { ...entry, archived, notificationIds } : entry), history };
      });
    } finally {
      archiveLocks.current.delete(lockKey);
    }
  };

  const saveForm = async () => {
    const cleanTitle = formTitle.trim();
    if (!cleanTitle) {
      Alert.alert("Нужно название", "Добавь короткое название, чтобы сохранить запись.");
      return;
    }
    if (formType === "meeting" && (!isValidDateKey(formDate.trim()) || !isValidTime(formTime.trim()))) {
      Alert.alert("Проверь дату и время", "Укажи существующую дату в формате ГГГГ-ММ-ДД и время в формате ЧЧ:ММ (00:00–23:59).");
      return;
    }
    if (formType === "meeting" && (!/^\d+$/.test(formPeople) || Number(formPeople) < 1 || Number(formPeople) > 50)) {
      Alert.alert("Проверь участников", "Укажи число от 1 до 50.");
      return;
    }
    if (formType === "task" && formDate.trim() && formDate.trim() !== "Без срока" && !isValidDateKey(formDate.trim())) {
      Alert.alert("Проверь срок", "Укажи существующую дату в формате ГГГГ-ММ-ДД.");
      return;
    }

    if (saveFormLock.current) return;
    saveFormLock.current = true;
    try {
    const id = editingItemId || createMavikaId(formType);
    const collection = collectionKey(formType);
    const previousRecord = editingItemId ? data[collection].find(entry => entry.id === editingItemId) : null;
    const previousAttachments = previousRecord?.attachments || [];
    const preservedRelations = previousRecord?.relatedIds || [];
    const archived = Boolean(previousRecord?.archived);

    const syncNotifications = async (item, type) => {
      const previousIds = Array.isArray(previousRecord?.notificationIds) ? previousRecord.notificationIds : [];
      await Promise.all(previousIds.map(notificationId => Notifications.cancelScheduledNotificationAsync(notificationId).catch(() => {})));
      let notificationIds = [];
      const shouldSchedule = data.settings.notifications && !item.archived && (type === "meeting" || (type === "task" && !item.done));
      if (shouldSchedule) {
        try {
          notificationIds = await scheduleRecordReminder(item, type);
        } catch {
          Alert.alert("Напоминание не создано", "Запись сохранена, но Android не смог запланировать новое уведомление.");
        }
      }
      return { ...item, notificationIds };
    };

    if (formType === "meeting") {
      let item = {
        ...(previousRecord || {}),
        id, title: cleanTitle, date: formDate.trim(), time: formTime.trim(),
        place: formPlace.trim() || "Место не указано", people: Number(formPeople),
        description: formBody.trim(), category: formCategory.trim(), repeatRule: formRepeat,
        attachments: formAttachments, relatedIds: preservedRelations, archived
      };
      item = await syncNotifications(item, "meeting");
      updateData({ meetings: editingItemId ? data.meetings.map(entry => entry.id === id ? item : entry) : [item, ...data.meetings] });
      setSelectedMeeting(item);
      setActiveTab("meetings");
    } else if (formType === "note") {
      const item = {
        ...(previousRecord || {}),
        id, title: cleanTitle, body: formBody.trim(), category: formCategory.trim(),
        attachments: formAttachments, updatedAt: new Date().toLocaleString("ru-RU"),
        updatedAtISO: new Date().toISOString(), relatedIds: preservedRelations, archived
      };
      updateData({ notes: editingItemId ? data.notes.map(entry => entry.id === id ? item : entry) : [item, ...data.notes] });
      setActiveTab("notes");
    } else if (formType === "task") {
      let item = {
        ...(previousRecord || {}),
        id, title: cleanTitle, done: Boolean(previousRecord?.done),
        due: formDate.trim() || "Без срока", priority: formPriority,
        category: formCategory.trim(), attachments: formAttachments,
        relatedIds: preservedRelations, archived
      };
      item = await syncNotifications(item, "task");
      updateData({ tasks: editingItemId ? data.tasks.map(entry => entry.id === id ? item : entry) : [item, ...data.tasks] });
      setActiveTab("tasks");
    }

    recordHistory(editingItemId ? "Изменено" : "Создано", formType, { id, title: cleanTitle });
    const retainedAttachmentIds = new Set(formAttachments.map(item => item.id));
    queueAttachmentCleanup(previousAttachments.filter(item => !retainedAttachmentIds.has(item.id)));
    closeForm(false);
    } finally {
      saveFormLock.current = false;
    }
  };

  const toggleTask = async id => {
    if (taskToggleLocks.current.has(id)) return;
    taskToggleLocks.current.add(id);
    try {
      const task = data.tasks.find(item => item.id === id);
      if (!task) return;
      if (Array.isArray(task.notificationIds)) await Promise.all(task.notificationIds.map(notificationId => Notifications.cancelScheduledNotificationAsync(notificationId).catch(() => {})));
      const done = !task.done;
      let notificationIds = [];
      if (!done && !task.archived && data.settings.notifications) {
        try { notificationIds = await scheduleRecordReminder(task, "task"); }
        catch { Alert.alert("Напоминание не создано", "Задача сохранена, но уведомление не удалось запланировать."); }
      }
      setData(current => {
        const history = [{ id: createMavikaId("history"), action: done ? "Выполнено" : "Возвращено в задачи", type: "task", title: task.title, at: new Date().toISOString() }, ...(current.history || [])].slice(0, 100);
        return { ...current, tasks: current.tasks.map(item => item.id === id ? { ...item, done, notificationIds } : item), history };
      });
    } finally {
      taskToggleLocks.current.delete(id);
    }
  };

  const deleteItem = (type, id) => {
    const labels = { meeting: "встречу", note: "заметку", task: "задачу" };
    Alert.alert("Удалить запись?", `Удалить ${labels[type]}? Это действие нельзя отменить.`, [
      { text: "Отмена", style: "cancel" },
      { text: "Удалить", style: "destructive", onPress: () => {
        const key = collectionKey(type);
        const removedItem = data[key].find(item => item.id === id);
        if (Array.isArray(removedItem?.notificationIds)) removedItem.notificationIds.forEach(notificationId => Notifications.cancelScheduledNotificationAsync(notificationId).catch(() => {}));
        queueAttachmentCleanup(removedItem?.attachments || []);
        setData(current => {
          const next = removeRecordAndRelations(current, type, id);
          next.history = [{ id: createMavikaId("history"), action: "Удалено", type, title: removedItem?.title || "Запись", at: new Date().toISOString() }, ...(current.history || [])].slice(0, 100);
          return next;
        });
        if (type === "meeting") setSelectedMeeting(null);
      } }
    ]);
  };

  const exportBackup = () => {
    setBackupPassword("");
    setBackupPasswordConfirm("");
    setShowBackupExport(true);
  };

  const performBackupExport = async () => {
    if (backupPassword.length < 12) {
      Alert.alert("Слабый пароль", "Используй не менее 12 символов.");
      return;
    }
    if (backupPassword !== backupPasswordConfirm) {
      Alert.alert("Пароли не совпадают", "Повтори пароль одинаково в обоих полях.");
      return;
    }
    try {
      const backupData = await addAttachmentPayloadForBackup(data);
      const payload = JSON.stringify({ app: "MAVIKA", schemaVersion: 3, exportedAt: new Date().toISOString(), data: backupData }, null, 2);
      const portableBackup = await encryptPortableBackup(payload, backupPassword);
      const backupFile = new File(Paths.cache, `MAVIKA-backup-${Date.now()}.mavika`);
      backupFile.create({ overwrite: true });
      await backupFile.write(portableBackup);
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(backupFile.uri, { mimeType: "application/json", dialogTitle: "Сохранить резервную копию MAVIKA" });
      } else {
        Alert.alert("Файл создан", "Резервная копия создана во временном хранилище, но системное меню передачи недоступно.");
      }
      setShowBackupExport(false);
      setBackupPassword("");
      setBackupPasswordConfirm("");
    } catch (error) {
      Alert.alert("Экспорт не выполнен", "Не удалось создать защищённую копию. Данные приложения не изменены.");
    }
  };

  const chooseBackupFile = async () => {
    try {
      const uri = await pickBackupFile();
      if (uri) setRestoreText(await new File(uri).text());
    } catch (error) {
      Alert.alert("Не удалось открыть файл", "Выбери корректный файл резервной копии MAVIKA.");
    }
  };

  const restoreBackup = async () => {
    try {
      if (typeof restoreText !== "string" || restoreText.length > 30 * 1024 * 1024) throw new Error("Файл резервной копии слишком большой.");
      const parsedInput = JSON.parse(restoreText);
      const parsed = isPortableBackup(parsedInput) ? JSON.parse(await decryptPortableBackup(parsedInput, restorePassword)) : isEncryptedPrivateText(parsedInput) ? JSON.parse(await decryptPrivateText(parsedInput)) : parsedInput;
      const restored = parsed && parsed.data ? parsed.data : parsed;
      const safeRestored = normalizeData(migrateSnapshot(restored), makeInitialData(), { forRestore: true });
      Alert.alert("Восстановить данные?", "Текущие локальные данные будут заменены содержимым проверенной резервной копии.", [
        { text: "Отмена", style: "cancel" },
        { text: "Восстановить", onPress: async () => {
          try {
            const restoredWithFiles = await restoreAttachmentPayload(safeRestored);
            await Notifications.cancelAllScheduledNotificationsAsync();
            await saveLocalData(restoredWithFiles, { normalize: normalizeData, defaults: makeInitialData });
            queueAttachmentCleanup(["meetings","notes","tasks"].flatMap(key => data[key].flatMap(item => item.attachments || [])));
            setData(restoredWithFiles);
            setShowRestore(false);
            setRestoreText("");
            setRestorePassword("");
            Alert.alert("Готово", "Данные восстановлены. Напоминания на этом устройстве выключены — при необходимости включи их заново в настройках.");
          } catch (error) {
            Alert.alert("Восстановление не выполнено", "Не удалось безопасно записать резервную копию. Текущие данные не заменены.");
          }
        } }
      ]);
    } catch (error) {
      Alert.alert("Резервная копия не распознана", "Проверь структуру, обязательные поля, идентификаторы и размер копии. Текущие данные не были заменены.");
    }
  };

  const runDiagnostics = async () => {
    const checks = [];
    try {
      const storage = await diagnoseLocalRepository();
      checks.push({ name: "Локальная база SQLite", ok: storage.ok, detail: storage.detail });
      checks.push({ name: "Шифрование записей", ok: storage.encrypted, detail: storage.encrypted ? "Проверенные записи и метаданные хранятся в AES-256-GCM envelope." : "Обнаружена запись без ожидаемого шифрования." });
      checks.push({ name: "Версия схемы", ok: storage.schemaVersion === 3, detail: "SQLite schema " + storage.schemaVersion + " / supported 3" });
    } catch (error) { checks.push({ name: "Локальная база", ok: false, detail: String(error.message || error) }); }

    const collections = [
      ...(data.meetings || []).map(item => ({ ...item, entityType: "встреча" })),
      ...(data.notes || []).map(item => ({ ...item, entityType: "заметка" })),
      ...(data.tasks || []).map(item => ({ ...item, entityType: "задача" }))
    ];
    const ids = collections.map(item => item.id).filter(Boolean);
    checks.push({ name: "Уникальность идентификаторов", ok: ids.length === collections.length && new Set(ids).size === ids.length, detail: `${ids.length} записей; повторов: ${ids.length - new Set(ids).size}` });

    const knownIds = new Set(ids);
    const integrity = validateDataIntegrity(data);
    const brokenLinks = integrity.dangling + integrity.asymmetric;
    checks.push({ name: "Связи между записями", ok: brokenLinks === 0, detail: brokenLinks === 0 ? "Ссылки существуют и взаимны" : `Проблемных связей: ${brokenLinks} (битых: ${integrity.dangling}, невзаимных: ${integrity.asymmetric})` });

    const datedItems = [...data.meetings.map(item => item.date), ...data.tasks.map(item => item.due)].filter(value => value && value !== "Без даты" && value !== "Без срока");
    const invalidDates = datedItems.filter(value => !isValidDateKey(value));
    checks.push({ name: "Формат дат", ok: invalidDates.length === 0, detail: invalidDates.length ? `Некорректных дат: ${invalidDates.length}` : `Проверено дат: ${datedItems.length}` });

    const profileOk = Boolean(data.profile && typeof data.profile.displayName === "string" && data.profile.displayName.trim());
    checks.push({ name: "Профиль и настройки", ok: profileOk && ["light", "emerald"].includes(data.theme), detail: profileOk ? "Локальный профиль и тема заданы" : "Проверь имя профиля или тему" });

    try {
      const backupText = JSON.stringify({ app: "MAVIKA", schemaVersion: 3, data });
      const backupParsed = JSON.parse(backupText);
      checks.push({ name: "Формирование резервной копии", ok: Boolean(backupParsed.data && backupParsed.data.meetings), detail: `JSON сформирован; размер около ${Math.round(backupText.length / 1024)} КБ` });
    } catch (error) {
      checks.push({ name: "Формирование резервной копии", ok: false, detail: String(error.message || error) });
    }

    checks.push({ name: "Модель хранения и приватность", ok: true, detail: "Личные данные шифруются AES-256-GCM; ключ хранится через Expo SecureStore и Android Keystore." });
    checks.push({ name: "Сетевые функции", ok: true, detail: "В этой сборке нет входа, облачной синхронизации, чатов и сетевой передачи личных записей." });

    const report = {
      createdAt: new Date().toISOString(),
      appVersion: "0.4.0-build-18",
      checks,
      totals: { meetings: data.meetings.length, notes: data.notes.length, tasks: data.tasks.length, relations: collections.reduce((n, item) => n + (Array.isArray(item.relatedIds) ? item.relatedIds.length : 0), 0) }
    };
    setDiagnosticReport(report);
    Alert.alert("Диагностика MAVIKA", checks.every(item => item.ok) ? "Проверки завершены. Смотри подробности и замечания по приватности в отчёте." : "Обнаружена проблема. Открой отчёт диагностики.");
  };

  const shareDiagnosticReport = async () => {
    if (!diagnosticReport) return;
    await Share.share({ title: "Диагностика MAVIKA", message: JSON.stringify(diagnosticReport, null, 2) });
  };

  const resetDemo = () => {
    Alert.alert("Сбросить демо-данные?", "Локальные изменения будут заменены исходным демонстрационным пространством.", [
      { text: "Отмена", style: "cancel" },
      { text: "Сбросить", style: "destructive", onPress: async () => {
        try {
          await Notifications.cancelAllScheduledNotificationsAsync();
          queueAttachmentCleanup(["meetings","notes","tasks"].flatMap(key => data[key].flatMap(item => item.attachments || [])));
          setSelectedMeeting(null);
          setData(makeInitialData());
        } catch {
          Alert.alert("Сброс не выполнен", "Не удалось отменить локальные уведомления. Данные не были сброшены.");
        }
      } }
    ]);
  };

  const showAccountInfo = () => Alert.alert("Локальный профиль", "Это профиль личного пространства на текущем устройстве. Он не является сетевым аккаунтом и не передаёт данные на сервер.");

  const renderHome = () => (
    <>
      <View style={[styles.hero, { backgroundColor: theme.hero }]}>
        <View style={styles.heroBrandRow}>
          <BrandMark theme={theme} />
          <View style={styles.heroBrandText}>
            <Text style={[styles.heroBrandName, { color: theme.heroInk }]}>MAVIKA</Text>
            <Text style={[styles.heroBrandCaption, { color: theme.heroMuted }]}>МОЁ ПРОСТРАНСТВО</Text>
          </View>
        </View>
        <Text style={[styles.heroTitle, { color: theme.heroInk }]}>Твоя жизнь —{ "\n" }в одном пространстве.</Text>
        <Text style={[styles.heroCopy, { color: theme.heroMuted }]}>Планы, заметки, встречи и важные моменты. Личное пространство доступно и без интернета.</Text>
        <ActionButton label="Создать встречу" icon="plus" onPress={() => openForm("meeting")} theme={theme} />
        <View style={styles.heroDecoration} />
      </View>

      <SectionTitle eyebrow="ВАШ РИТМ" title="Ближайшие встречи" theme={theme} action="Все ›" onAction={() => setActiveTab("meetings")} />
      {upcomingMeetings(data.meetings).length ? upcomingMeetings(data.meetings).slice(0, 2).map(meeting => <MeetingCard key={meeting.occurrenceKey} meeting={meeting} theme={theme} onPress={() => setSelectedMeeting(data.meetings.find(item => item.id === meeting.seriesId) || meeting)} />) : <EmptyState title="Пока нет встреч" copy="Создай первую встречу — она сохранится на устройстве." theme={theme} action="Создать встречу" onAction={() => openForm("meeting")} />}

      <View style={[styles.pikaCard, { backgroundColor: theme.glassCard || theme.surface, borderColor: theme.glassBorder || theme.line }]}>
        <View style={[styles.pikaAvatar, { backgroundColor: theme.primarySoft }]}>
          <BrandMark theme={theme} small />
        </View>
        <View style={styles.pikaText}>
          <Text style={[styles.pikaTitle, { color: theme.ink }]}>Пика-Пика</Text>
          <Text style={[styles.pikaSubtitle, { color: theme.primary }]}>ЛОКАЛЬНЫЙ ПОМОЩНИК</Text>
          <Text style={[styles.bodyCopy, { color: theme.muted }]}>{data.tasks.some(task => !task.done) ? "Есть незавершённые задачи. " : ""}{data.meetings.length ? "Проверь ближайшие встречи и связанные с ними записи. " : "Можно создать первую встречу. "}{PIKA_TIPS[pikaTipIndex]}</Text>
          <Pressable onPress={() => setPikaTipIndex((pikaTipIndex + 1) % PIKA_TIPS.length)}><Text style={[styles.textLink, { color: theme.primary }]}>Ещё подсказка</Text></Pressable>
        </View>
      </View>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Открыть Наше пространство"
        onPress={() => setActiveSpace("shared")}
        style={({ pressed }) => [styles.sharedSpaceCard, { backgroundColor: theme.glassCard || theme.surface, borderColor: theme.glassBorder || theme.line }, pressed && styles.pressed]}
      >
        <View style={styles.sharedSpaceTop}>
          <Text style={[styles.pikaTitle, { color: theme.ink }]}>Наше пространство</Text>
          <MavikaIcon name="arrow" size={18} color={theme.primary} />
        </View>
        <Text style={[styles.bodyCopy, { color: theme.muted }]}>Общие встречи, друзья, группы и воспоминания. Открыть структуру общего пространства.</Text>
      </Pressable>
    </>
  );

  const renderSharedSpace = () => {
    if (activeSharedModule === "friends") return <FriendsScreen theme={theme} onBack={() => setActiveSharedModule(null)} />;
    if (activeSharedModule === "messages") return <MessagesScreen theme={theme} onBack={() => setActiveSharedModule(null)} />;
    return (
    <>
      <View style={[styles.sharedHero, { backgroundColor: theme.hero }]}>
        <View style={styles.sharedHeroTop}>
          <View style={[styles.sharedHeroIcon, { backgroundColor: theme.primarySoft }]}>
            <MavikaIcon name="groups" size={23} color={theme.primary} />
          </View>
          <View style={styles.sharedHeroHeading}>
            <Text style={[styles.sharedHeroTitle, { color: theme.heroInk }]}>Наше пространство</Text>
            <Text style={[styles.sharedHeroEyebrow, { color: theme.heroMuted }]}>ОБЩАЯ ЧАСТЬ MAVIKA</Text>
          </View>
        </View>
        <Text style={[styles.sharedHeroCopy, { color: theme.heroMuted }]}>
          Место для общения, совместных планов и общих воспоминаний. Личное пространство продолжает работать автономно, а общие функции подключаются отдельным сетевым уровнем.
        </Text>
        <View style={[styles.sharedStatus, { backgroundColor: "rgba(255,255,255,0.10)" }]}>
          <View style={[styles.statusDot, { backgroundColor: theme.accent }]} />
          <Text style={[styles.sharedStatusText, { color: theme.heroInk }]}>СЕТЕВОЙ УРОВЕНЬ ПОКА НЕ ПОДКЛЮЧЁН</Text>
        </View>
      </View>
      <SectionTitle eyebrow="СТРУКТУРА" title="Общие разделы" theme={theme} />
      <View style={styles.sharedModulesGrid}>
        {MAVIKA_SHARED_MODULES.map(module => (
          <Pressable key={module.key} onPress={() => ["friends", "messages"].includes(module.key) ? setActiveSharedModule(module.key) : null} accessibilityRole="button" accessibilityLabel={"Открыть раздел " + module.title} disabled={!["friends", "messages"].includes(module.key)} style={[styles.sharedModuleCard, { backgroundColor: theme.glassCard || theme.surface, borderColor: theme.glassBorder || theme.line, opacity: ["friends", "messages"].includes(module.key) ? 1 : 0.82 }]}>
            <View>
              <View style={[styles.sharedModuleIcon, { backgroundColor: theme.primarySoft }]}>
                <MavikaIcon name={module.icon} size={20} color={theme.primary} />
              </View>
              <Text style={[styles.sharedModuleTitle, { color: theme.ink }]}>{module.title}</Text>
              <Text style={[styles.sharedModuleCopy, { color: theme.muted }]}>{module.description}</Text>
            </View>
            <Text style={[styles.sharedModuleStatus, { color: theme.primary }]}>{["friends", "messages"].includes(module.key) ? "ОТКРЫТЬ" : "СЛЕДУЮЩИЙ ЭТАП"}</Text>
          </Pressable>
        ))}
      </View>
      <View style={[styles.sharedLinkNote, { backgroundColor: theme.glassCard || theme.surface, borderColor: theme.glassBorder || theme.line }]}>
        <Text style={[styles.sharedModuleTitle, { color: theme.ink }]}>Связь с личным пространством</Text>
        <Text style={[styles.sharedModuleCopy, { color: theme.muted }]}>
          Встречи, заметки, задачи и материалы смогут связываться между пространствами через явный выбор доступа. Пока данные остаются локальными: ничего не отправляется в сеть и не становится общим автоматически.
        </Text>
      </View>
    </>
    );
  };

  const renderCalendar = () => {
    const year = calendarDate.getFullYear();
    const month = calendarDate.getMonth();
    const firstWeekday = new Date(year, month, 1).getDay();
    const offset = (firstWeekday + 6) % 7;
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const cells = [...Array(offset).fill(null), ...Array.from({ length: daysInMonth }, (_, i) => i + 1)];
    while (cells.length % 7) cells.push(null);

    const dayMeetings = data.meetings
      .filter(item => meetingOccursOnDate(item, selectedCalendarDay))
      .sort((a, b) => String(a.time || "").localeCompare(String(b.time || "")))
      .map(item => ({ ...item, date: selectedCalendarDay }));
    const dayTasks = data.tasks
      .filter(item => !item.archived && item.due === selectedCalendarDay)
      .sort((a, b) => Number(a.done) - Number(b.done) || ["Высокий", "Обычный", "Низкий"].indexOf(a.priority || "Обычный") - ["Высокий", "Обычный", "Низкий"].indexOf(b.priority || "Обычный"));
    const monthName = calendarDate.toLocaleDateString("ru-RU", { month: "long", year: "numeric" });
    const selectedDateLabel = isValidDateKey(selectedCalendarDay)
      ? new Date(selectedCalendarDay + "T12:00:00").toLocaleDateString("ru-RU", { weekday: "long", day: "numeric", month: "long", year: "numeric" })
      : selectedCalendarDay;
    const todayKey = localDateKey();
    const changeMonth = delta => {
      const nextKey = shiftMonthDateKey(selectedCalendarDay, delta);
      const [nextYear, nextMonth] = nextKey.split("-").map(Number);
      setCalendarDate(new Date(nextYear, nextMonth - 1, 1));
      setSelectedCalendarDay(nextKey);
    };
    const goToToday = () => {
      const today = new Date();
      setCalendarDate(today);
      setSelectedCalendarDay(localDateKey(today));
    };

    return (
      <>
        <SectionTitle eyebrow="ПЛАНИРОВАНИЕ" title="Календарь" theme={theme} />
        <View style={[styles.settingCard, { backgroundColor: theme.glassCard || theme.surface, borderColor: theme.glassBorder || theme.line }]}>
          <View style={styles.calendarHeader}>
            <Pressable accessibilityRole="button" accessibilityLabel="Предыдущий месяц" style={styles.calendarArrow} onPress={() => changeMonth(-1)}>
              <MavikaIcon name="previous" size={22} color={theme.primary} />
            </Pressable>
            <Text style={[styles.settingTitle, { color: theme.ink, textTransform: "capitalize", flex: 1, textAlign: "center" }]}>{monthName}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Следующий месяц" style={styles.calendarArrow} onPress={() => changeMonth(1)}>
              <MavikaIcon name="next" size={22} color={theme.primary} />
            </Pressable>
          </View>
          <View style={styles.calendarTodayRow}>
            <Pressable accessibilityRole="button" accessibilityLabel="Перейти к сегодняшней дате" onPress={goToToday} style={styles.calendarTodayButton}>
              <MavikaIcon name="calendar" size={14} color={theme.primary} />
              <Text style={[styles.textLink, { color: theme.primary }]}>{selectedCalendarDay === todayKey ? "Сегодня" : "К сегодняшней дате"}</Text>
            </Pressable>
          </View>
          <View style={styles.calendarGrid}>
            {["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"].map(day => (
              <Text key={day} style={[styles.calendarWeekday, { color: theme.muted }]}>{day}</Text>
            ))}
          </View>
          <View style={styles.calendarGrid}>
            {cells.map((day, index) => {
              const dateKey = day ? `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}` : `empty-${index}`;
              const hasMeeting = Boolean(day) && data.meetings.some(item => meetingOccursOnDate(item, dateKey));
              const hasTask = Boolean(day) && data.tasks.some(item => !item.archived && item.due === dateKey);
              const active = dateKey === selectedCalendarDay;
              const accessibleDate = day ? new Date(year, month, day).toLocaleDateString("ru-RU", { day: "numeric", month: "long", year: "numeric" }) : "Пустая ячейка";
              return (
                <Pressable
                  key={dateKey}
                  disabled={!day}
                  accessibilityRole="button"
                  accessibilityLabel={accessibleDate + (hasMeeting ? ", есть встречи" : "") + (hasTask ? ", есть задачи" : "")}
                  accessibilityState={{ selected: active, disabled: !day }}
                  onPress={() => setSelectedCalendarDay(dateKey)}
                  style={[styles.calendarDay, active && { backgroundColor: theme.primarySoft }]}
                >
                  <Text style={[styles.calendarDayText, { color: active ? theme.primary : theme.ink }]}>{day || ""}</Text>
                  {hasMeeting ? <View style={[styles.calendarDot, { backgroundColor: theme.primary }]} /> : null}
                  {hasTask ? <View style={[styles.calendarDot, { backgroundColor: theme.accent }]} /> : null}
                </Pressable>
              );
            })}
          </View>
          <View style={[styles.calendarLegend, { borderTopColor: theme.line }]}>
            <View style={styles.calendarLegendItem}><View style={[styles.calendarDot, { backgroundColor: theme.primary }]} /><Text style={[styles.smallMeta, { color: theme.muted }]}>Встречи</Text></View>
            <View style={styles.calendarLegendItem}><View style={[styles.calendarDot, { backgroundColor: theme.accent }]} /><Text style={[styles.smallMeta, { color: theme.muted }]}>Задачи</Text></View>
          </View>
        </View>

        <SectionTitle eyebrow={selectedDateLabel} title="Записи на день" theme={theme} />
        <View style={styles.screenToolbar}>
          <ActionButton label="Добавить встречу" icon="plus" onPress={() => { openForm("meeting"); setFormDate(selectedCalendarDay); }} theme={theme} secondary grid />
          <ActionButton label="Добавить задачу" icon="plus" onPress={() => { openForm("task"); setFormDate(selectedCalendarDay); }} theme={theme} grid />
        </View>
        {dayMeetings.map(item => (
          <MeetingCard key={item.id} meeting={item} theme={theme} onPress={() => setSelectedMeeting(data.meetings.find(entry => entry.id === item.id) || item)} />
        ))}
        {dayTasks.length ? <SectionTitle eyebrow="ЗАДАЧИ" title="Сроки на этот день" theme={theme} /> : null}
        {dayTasks.map(task => (
          <View key={task.id} style={[styles.taskCard, { backgroundColor: theme.glassCard || theme.surface, borderColor: theme.glassBorder || theme.line }]}>
            <View style={styles.taskMainRow}>
              <Pressable accessibilityRole="checkbox" accessibilityLabel={task.title} accessibilityState={{ checked: task.done }} onPress={() => toggleTask(task.id)} style={styles.taskCheckTouch}>
                <View style={[styles.taskCheck, { borderColor: task.done ? theme.primary : theme.muted, backgroundColor: task.done ? theme.primary : "transparent" }]}>
                  {task.done ? <MavikaIcon name="check" size={14} color="#FFFFFF" /> : null}
                </View>
              </Pressable>
              <Pressable style={styles.taskText} onPress={() => openForm("task", task)}>
                <Text style={[styles.cardTitle, { color: task.done ? theme.muted : theme.ink }, task.done && styles.doneText]}>{task.title}</Text>
                <Text style={[styles.smallMeta, { color: theme.muted }]}>{task.priority || "Обычный"}{task.category ? " · " + task.category : ""}</Text>
              </Pressable>
            </View>
            {(task.attachments || []).map(attachment => <Pressable key={attachment.id} onPress={() => previewAttachment(attachment)}><Text style={[styles.textLink, { color: theme.primary }]}>{attachment.name}</Text></Pressable>)}
            {getRelatedTitles(task).length ? <Text style={[styles.smallMeta, { color: theme.primary }]}>Связано: {getRelatedTitles(task).join(" · ")}</Text> : null}
          </View>
        ))}
        {!dayMeetings.length && !dayTasks.length ? <EmptyState title="На этот день записей нет" copy="Добавь встречу или задачу — они появятся здесь и будут отмечены в календаре." theme={theme} /> : null}
      </>
    );
  };

  const renderMeetings = () => {
    const nextMeetingDates = new Map(data.meetings.map(item => [item.id, upcomingMeetings([item])[0]?.date || item.date || "9999-12-31"]));
    const visibleMeetings = data.meetings
      .filter(item => Boolean(item.archived) === showArchived)
      .filter(item => !categoryFilter || item.category === categoryFilter)
      .filter(item => !searchQuery.trim() || [item.title,item.place,item.description,item.category,...(item.attachments||[]).map(file=>file.name)].some(value => String(value || "").toLocaleLowerCase().includes(searchQuery.trim().toLocaleLowerCase())))
      .sort((a,b) => String(nextMeetingDates.get(a.id)).localeCompare(String(nextMeetingDates.get(b.id))) || String(a.time || "").localeCompare(String(b.time || "")));
    return (
      <>
        <SectionTitle eyebrow="МОЁ ПРОСТРАНСТВО" title={showArchived ? "Архив встреч" : "Мои встречи"} theme={theme} />
        <TextInput accessibilityLabel="Поиск по встречам" returnKeyType="search" value={searchQuery} onChangeText={setSearchQuery} placeholder="Поиск по встречам…" placeholderTextColor={theme.muted} style={[styles.input, styles.searchInput, { backgroundColor: theme.surface, borderColor: theme.line, color: theme.ink }]} />
        {renderCategoryFilters("meetings")}
        <View style={styles.screenToolbar}>
          <ActionButton label={showArchived ? "Активные" : "Архив"} icon="archive" onPress={() => setShowArchived(!showArchived)} theme={theme} secondary grid />
          <ActionButton label="Календарь" icon="calendar" onPress={() => setActiveTab("calendar")} theme={theme} secondary grid />
        </View>
        <Text style={[styles.listSummary, { color: theme.muted }]}>{visibleMeetings.length} встреч · данные хранятся на устройстве</Text>
        <ActionButton label="Новая встреча" icon="plus" onPress={() => openForm("meeting")} theme={theme} />
        {visibleMeetings.length ? visibleMeetings.map(meeting => <View key={meeting.id}>
          <MeetingCard meeting={meeting} theme={theme} onPress={() => setSelectedMeeting(meeting)} />
          {meeting.repeatRule && meeting.repeatRule !== "none" ? <Text style={[styles.smallMeta,{color:theme.primary}]}>Повторяется: {({daily:"каждый день",weekly:"каждую неделю",monthly:"каждый месяц"})[meeting.repeatRule]}</Text> : null}
          <View style={styles.inlineActions}><Pressable onPress={() => archiveItem("meeting",meeting.id)}><Text style={[styles.textLink,{color:theme.primary}]}>{meeting.archived ? "Вернуть" : "В архив"}</Text></Pressable></View>
        </View>) : <EmptyState title={showArchived ? "Архив пуст" : "Встреч пока нет"} copy="Создай встречу, чтобы сохранить дату, время и место." theme={theme} action={!showArchived ? "Создать встречу" : undefined} onAction={() => openForm("meeting")} />}
      </>
    );
  };

  const renderNotes = () => {
    const visibleNotes = data.notes
      .filter(item => Boolean(item.archived) === showArchived)
      .filter(item => !categoryFilter || item.category === categoryFilter)
      .filter(item => !searchQuery.trim() || [item.title,item.body,item.category,...(item.attachments||[]).map(file=>file.name)].some(value => String(value || "").toLocaleLowerCase().includes(searchQuery.trim().toLocaleLowerCase())))
      .sort((a,b) => String(b.updatedAtISO || b.updatedAt || "").localeCompare(String(a.updatedAtISO || a.updatedAt || "")));
    return (
      <>
        <SectionTitle eyebrow="МЫСЛИ И ИДЕИ" title={showArchived ? "Архив заметок" : "Заметки"} theme={theme} />
        <TextInput accessibilityLabel="Поиск по заметкам" returnKeyType="search" value={searchQuery} onChangeText={setSearchQuery} placeholder="Поиск по заметкам…" placeholderTextColor={theme.muted} style={[styles.input, styles.searchInput, { backgroundColor: theme.surface, borderColor: theme.line, color: theme.ink }]} />
        {renderCategoryFilters("notes")}
        <View style={styles.screenToolbar}>
          <ActionButton label={showArchived ? "Активные" : "Архив"} icon="archive" onPress={() => setShowArchived(!showArchived)} theme={theme} secondary grid />
          <ActionButton label="Новая заметка" icon="plus" onPress={() => openForm("note")} theme={theme} grid />
        </View>
        <Text style={[styles.listSummary, { color: theme.muted }]}>Личные записи остаются на устройстве и могут связываться со встречами и задачами.</Text>
        {visibleNotes.length ? visibleNotes.map(note => {
          const related = getRelatedTitles(note);
          return (
            <View key={note.id} style={[styles.card, { backgroundColor: theme.glassCard || theme.surface, borderColor: theme.glassBorder || theme.line }]}>
              <Text style={[styles.cardTitle, { color: theme.ink }]}>{note.title}</Text>
              {note.category ? <Text style={[styles.smallMeta,{color:theme.primary}]}>{note.category}</Text> : null}
              {(note.attachments || []).map(attachment => <Pressable key={attachment.id} onPress={() => previewAttachment(attachment)}><Text style={[styles.textLink,{color:theme.primary}]}>{attachment.name}</Text></Pressable>)}
              <Text style={[styles.bodyCopy, { color: theme.muted }]}>{note.body || "Пустая заметка"}</Text>
              {related.length ? <><Text style={[styles.smallMeta, { color: theme.primary }]}>Связано: {related.join(" · ")}</Text><Pressable onPress={() => unlinkAllRelations("note",note.id)}><Text style={[styles.textLink,{color:theme.muted}]}>Убрать все связи</Text></Pressable></> : null}
              <Text style={[styles.smallMeta, { color: theme.muted }]}>{note.updatedAt}</Text>
              <View style={styles.inlineActions}>
                <Pressable style={styles.inlineActionButton} onPress={() => openLinkPicker("note", note.id, "meeting")}><Text style={[styles.textLink, { color: theme.primary }]}>Связать со встречей</Text></Pressable>
                <Pressable style={styles.inlineActionButton} onPress={() => openLinkPicker("note", note.id, "task")}><Text style={[styles.textLink, { color: theme.primary }]}>Связать с задачей</Text></Pressable>
                <Pressable style={styles.inlineActionButton} onPress={() => openForm("note", note)}><Text style={[styles.textLink, { color: theme.primary }]}>Изменить</Text></Pressable>
                <Pressable style={styles.inlineActionButton} onPress={() => archiveItem("note",note.id)}><Text style={[styles.textLink,{color:theme.primary}]}>{note.archived ? "Вернуть" : "В архив"}</Text></Pressable>
                <Pressable style={styles.inlineActionButton} onPress={() => deleteItem("note", note.id)}><Text style={[styles.textLink, { color: theme.danger }]}>Удалить</Text></Pressable>
              </View>
            </View>
          );
        }) : <EmptyState title={showArchived ? "Архив пуст" : "Заметок не найдено"} copy="Попробуй изменить запрос или создай новую заметку." theme={theme} action={!showArchived ? "Создать заметку" : undefined} onAction={() => openForm("note")} />}
      </>
    );
  };

  const renderTasks = () => {
    const visibleTasks = data.tasks
      .filter(item => Boolean(item.archived) === showArchived)
      .filter(item => !categoryFilter || item.category === categoryFilter)
      .filter(item => !searchQuery.trim() || [item.title,item.category,...(item.attachments||[]).map(file=>file.name)].some(value => String(value || "").toLocaleLowerCase().includes(searchQuery.trim().toLocaleLowerCase())))
      .sort((a,b) => String(a.due || "9999-12-31").localeCompare(String(b.due || "9999-12-31")) || Number(a.done)-Number(b.done));
    return (
      <>
        <SectionTitle eyebrow="ПЛАНИРОВАНИЕ" title={showArchived ? "Архив задач" : "Мои задачи"} theme={theme} />
        <TextInput accessibilityLabel="Поиск по задачам" returnKeyType="search" value={searchQuery} onChangeText={setSearchQuery} placeholder="Поиск по задачам…" placeholderTextColor={theme.muted} style={[styles.input, styles.searchInput, { backgroundColor: theme.surface, borderColor: theme.line, color: theme.ink }]} />
        {renderCategoryFilters("tasks")}
        <View style={styles.screenToolbar}>
          <ActionButton label={showArchived ? "Активные" : "Архив"} icon="archive" onPress={() => setShowArchived(!showArchived)} theme={theme} secondary grid />
          <ActionButton label="Новая задача" icon="plus" onPress={() => openForm("task")} theme={theme} grid />
        </View>
        <Text style={[styles.listSummary, { color: theme.muted }]}>{visibleTasks.filter(task => task.done).length} из {visibleTasks.length} задач выполнено в этом списке</Text>
        {visibleTasks.length ? visibleTasks.map(task => {
          const related = getRelatedTitles(task);
          return (
            <View key={task.id} style={[styles.taskCard, { backgroundColor: theme.glassCard || theme.surface, borderColor: theme.glassBorder || theme.line }]}>
              <View style={styles.taskMainRow}>
                <Pressable accessibilityRole="checkbox" accessibilityLabel={task.title} accessibilityState={{ checked: task.done }} onPress={() => toggleTask(task.id)} style={styles.taskCheckTouch}>
                  <View style={[styles.taskCheck, { borderColor: task.done ? theme.primary : theme.muted, backgroundColor: task.done ? theme.primary : "transparent" }]}>
                    {task.done ? <MavikaIcon name="check" size={14} color="#FFFFFF" /> : null}
                  </View>
                </Pressable>
                <Pressable style={styles.taskText} onPress={() => openForm("task", task)}>
                  <Text style={[styles.cardTitle, { color: task.done ? theme.muted : theme.ink }, task.done && styles.doneText]}>{task.title}</Text>
                  {task.category ? <Text style={[styles.smallMeta,{color:theme.primary}]}>{task.category}</Text> : null}
                  <Text style={[styles.smallMeta, { color: theme.muted }]}>{task.due || "Без срока"} · {task.priority || "Обычный"}</Text>
                </Pressable>
              </View>
              {(task.attachments || []).map(attachment => <Pressable key={attachment.id} onPress={() => previewAttachment(attachment)}><Text style={[styles.textLink,{color:theme.primary}]}>{attachment.name}</Text></Pressable>)}
              {related.length ? <Text style={[styles.smallMeta, { color: theme.primary }]}>Связано: {related.join(" · ")}</Text> : null}
              {related.length ? <Pressable onPress={() => unlinkAllRelations("task",task.id)}><Text style={[styles.textLink,{color:theme.muted}]}>Убрать все связи</Text></Pressable> : null}
              <View style={[styles.taskActionsRow, { borderTopColor: theme.line }]}>
                <Pressable accessibilityRole="button" accessibilityLabel="Связать задачу со встречей" style={styles.taskActionButton} onPress={() => openLinkPicker("task", task.id, "meeting")}><MavikaIcon name="link" size={18} color={theme.primary} /></Pressable>
                <Pressable accessibilityRole="button" accessibilityLabel="Связать задачу с заметкой" style={styles.taskActionButton} onPress={() => openLinkPicker("task", task.id, "note")}><MavikaIcon name="notes" size={18} color={theme.primary} /></Pressable>
                <Pressable accessibilityRole="button" accessibilityLabel={task.archived ? "Вернуть задачу" : "В архив"} style={styles.taskActionButton} onPress={() => archiveItem("task",task.id)}><MavikaIcon name="archive" size={18} color={theme.primary} /></Pressable>
                <Pressable accessibilityRole="button" accessibilityLabel="Удалить задачу" style={styles.taskActionButton} onPress={() => deleteItem("task", task.id)}><MavikaIcon name="delete" size={18} color={theme.danger} /></Pressable>
              </View>
            </View>
          );
        }) : <EmptyState title={showArchived ? "Архив пуст" : "Задачи не найдены"} copy="Попробуй изменить запрос или добавь новую задачу." theme={theme} action={!showArchived ? "Добавить задачу" : undefined} onAction={() => openForm("task")} />}
      </>
    );
  };

  const renderProfile = () => (
    <>
      <SectionTitle eyebrow="ПРОФИЛЬ И ПАРАМЕТРЫ" title="Моё пространство" theme={theme} />
      <View style={[styles.profileCard, { backgroundColor: theme.glassCard || theme.surface, borderColor: theme.glassBorder || theme.line }]}>
        <View style={[styles.profileAvatar, { backgroundColor: theme.primarySoft }]}><BrandMark theme={theme} /></View>
        <TextInput
          value={data.profile.displayName}
          onChangeText={value => updateData({ profile: { ...data.profile, displayName: value.slice(0, 40) } })}
          placeholder="Название профиля"
          placeholderTextColor={theme.muted}
          maxLength={40}
          style={[styles.profileNameInput, { color: theme.ink, borderColor: theme.line }]}
          accessibilityLabel="Название личного пространства"
        />
        <Text style={[styles.smallMeta, { color: theme.muted }]}>Локальный профиль · {data.profile.mavikaId}</Text>
        <View style={[styles.localStatus, { backgroundColor: theme.primarySoft }]}>
          <View style={[styles.statusDot, { backgroundColor: theme.primary }]} />
          <Text style={[styles.localStatusText, { color: theme.primary }]}>Локальный режим активен</Text>
        </View>
      </View>

      <Text style={[styles.settingsLabel, { color: theme.muted }]}>ОФОРМЛЕНИЕ</Text>
      <View style={[styles.settingCard, { backgroundColor: theme.glassCard || theme.surface, borderColor: theme.glassBorder || theme.line }]}>
        <Text style={[styles.settingTitle, { color: theme.ink }]}>Рабочий стол</Text>
        <Text style={[styles.bodyCopy, { color: theme.muted }]}>Выбери цветовую среду MAVIKA.</Text>
        <View style={styles.themeChoices}>
          <Pressable onPress={() => updateData({ theme: "light" })} style={[styles.themeChoice, { backgroundColor: "#F3F8F5", borderColor: data.theme === "light" ? "#087F79" : "#DCE8E2" }]}>
            <View style={styles.lightSwatch} /><Text style={styles.themeChoiceText}>Светлая</Text>
          </Pressable>
          <Pressable onPress={() => updateData({ theme: "emerald" })} style={[styles.themeChoice, { backgroundColor: "#0D383A", borderColor: data.theme === "emerald" ? "#49D4B5" : "#285B58" }]}>
            <View style={styles.emeraldSwatch} /><Text style={[styles.themeChoiceText, { color: "#F1FBF7" }]}>Изумрудная</Text>
          </Pressable>
        </View>
      </View>

      <Text style={[styles.settingsLabel, { color: theme.muted }]}>УВЕДОМЛЕНИЯ</Text>
      <View style={[styles.settingCard, { backgroundColor: theme.glassCard || theme.surface, borderColor: theme.glassBorder || theme.line }]}>
        <Text style={[styles.settingTitle, { color: theme.ink }]}>Напоминания</Text>
        <Text style={[styles.bodyCopy, { color: theme.muted }]}>Локальные уведомления планируются за 30 минут до встречи и на 09:00 в день срока задачи. Android может задержать доставку из-за энергосбережения и системных ограничений.</Text>
        <Pressable onPress={async () => {
          if (data.settings.notifications) {
            try {
              await Notifications.cancelAllScheduledNotificationsAsync();
              updateData({
                settings: { ...data.settings, notifications: false },
                meetings: data.meetings.map(item => ({ ...item, notificationIds: [] })),
                tasks: data.tasks.map(item => ({ ...item, notificationIds: [] }))
              });
            } catch {
              Alert.alert("Не удалось отключить", "Android не подтвердил отмену всех запланированных уведомлений. Попробуй ещё раз.");
            }
            return;
          }
          try {
            const granted = await requestLocalNotificationPermission();
            if (!granted) {
              Alert.alert("Нет разрешения", "Разреши MAVIKA показывать уведомления в настройках Android.");
              return;
            }
            const meetingResults = [];
            const taskResults = [];
            try {
              for (const item of data.meetings.filter(item => !item.archived)) {
                meetingResults.push({ id: item.id, notificationIds: await scheduleRecordReminder(item, "meeting") });
              }
              for (const item of data.tasks.filter(item => !item.done && !item.archived)) {
                taskResults.push({ id: item.id, notificationIds: await scheduleRecordReminder(item, "task") });
              }
            } catch (error) {
              await Promise.all([...meetingResults, ...taskResults].flatMap(item => item.notificationIds || []).map(id => Notifications.cancelScheduledNotificationAsync(id).catch(() => {})));
              throw error;
            }
            const meetingIds = new Map(meetingResults.map(item => [item.id, item.notificationIds]));
            const taskIds = new Map(taskResults.map(item => [item.id, item.notificationIds]));
            setData(current => ({
              ...current,
              settings: { ...current.settings, notifications: true },
              meetings: current.meetings.map(item => meetingIds.has(item.id) ? { ...item, notificationIds: meetingIds.get(item.id) } : item),
              tasks: current.tasks.map(item => taskIds.has(item.id) ? { ...item, notificationIds: taskIds.get(item.id) } : item)
            }));
            Alert.alert("Напоминания включены", `Запланировано уведомлений: ${[...meetingResults, ...taskResults].flatMap(item => item.notificationIds || []).filter(Boolean).length}. Новые встречи и задачи также будут получать напоминания.`);
          } catch (error) {
            Alert.alert("Не удалось включить", "Проверь разрешения уведомлений в настройках Android и попробуй снова.");
          }
        }} style={[styles.notificationToggle, { backgroundColor: data.settings.notifications ? theme.primarySoft : theme.surfaceSoft, borderColor: theme.line }]}>
          <Text style={[styles.settingTitle, { color: data.settings.notifications ? theme.primary : theme.ink }]}>{data.settings.notifications ? "Включено" : "Выключено"}</Text>
          <Text style={[styles.smallMeta, { color: theme.muted }]}>Нажми, чтобы изменить</Text>
        </Pressable>
      </View>

      <Text style={[styles.settingsLabel, { color: theme.muted }]}>АККАУНТ И ДАННЫЕ</Text>
      <View style={[styles.settingCard, { backgroundColor: theme.glassCard || theme.surface, borderColor: theme.glassBorder || theme.line }]}>
        <Text style={[styles.settingTitle, { color: theme.ink }]}>Локальный режим</Text>
        <Text style={[styles.bodyCopy, { color: theme.muted }]}>Регистрация, почта, облако и совместная работа отключены. Профиль существует только на этом устройстве.</Text>
        <ActionButton label="Подробнее" onPress={showAccountInfo} theme={theme} secondary />
      </View>
      <View style={[styles.settingCard, { backgroundColor: theme.glassCard || theme.surface, borderColor: theme.glassBorder || theme.line }]}>
        <Text style={[styles.settingTitle, { color: theme.ink }]}>Резервная копия</Text>
        <Text style={[styles.bodyCopy, { color: theme.muted }]}>Создавай переносимую зашифрованную копию с отдельным паролем. Она не привязана к ключу текущей установки. Пароль нельзя восстановить — сохрани его отдельно.</Text>
        <ActionButton label="Создать резервную копию" onPress={exportBackup} theme={theme} secondary />
        <ActionButton label="Восстановить из копии" onPress={() => setShowRestore(true)} theme={theme} secondary />
      </View>
      <View style={[styles.settingCard, { backgroundColor: theme.glassCard || theme.surface, borderColor: theme.glassBorder || theme.line }]}>
        <Text style={[styles.settingTitle, { color: theme.ink }]}>Диагностика и безопасность</Text>
        <Text style={[styles.bodyCopy, { color: theme.muted }]}>Проверка хранилища, структуры, уникальности ID, связей, дат, профиля и формирования резервной копии. Отчёт отдельно показывает ограничения локальной защиты.</Text>
        <ActionButton label="Запустить полную диагностику" onPress={runDiagnostics} theme={theme} secondary />
        {diagnosticReport ? <>
          {diagnosticReport.checks.map((item, index) => <View key={index} style={styles.diagnosticRow}>
            <Text style={[styles.diagnosticTitle, { color: item.ok ? theme.primary : theme.danger }]}>{item.name}</Text>
            <Text style={[styles.bodyCopy, { color: theme.muted }]}>{item.detail}</Text>
          </View>)}
          <ActionButton label="Поделиться отчётом" onPress={shareDiagnosticReport} theme={theme} secondary />
        </> : null}
      </View>
      <View style={[styles.settingCard, { backgroundColor: theme.glassCard || theme.surface, borderColor: theme.glassBorder || theme.line }]}>
        <Text style={[styles.settingTitle, { color: theme.ink }]}>Демо-данные</Text>
        <Text style={[styles.bodyCopy, { color: theme.muted }]}>Можно вернуть исходные примеры встреч, заметок и задач.</Text>
        <ActionButton label="Сбросить демо-данные" onPress={resetDemo} theme={theme} secondary />
      </View>
      <View style={[styles.settingCard,{backgroundColor:theme.surface,borderColor:theme.line}]}>
        <Text style={[styles.settingTitle,{color:theme.ink}]}>История изменений</Text>
        {(data.history || []).length ? (data.history || []).slice(0,15).map(entry => <View key={entry.id} style={styles.diagnosticRow}>
          <Text style={[styles.diagnosticTitle,{color:theme.ink}]}>{entry.action}: {entry.title}</Text>
          <Text style={[styles.smallMeta,{color:theme.muted}]}>{new Date(entry.at).toLocaleString("ru-RU")}</Text>
        </View>) : <Text style={[styles.bodyCopy,{color:theme.muted}]}>Изменения записей будут отображаться здесь.</Text>}
      </View>
      <Text style={[styles.versionText, { color: theme.muted }]}>MAVIKA · 0.4.0 · Build 18 · локальная версия</Text>
    </>
  );

  if (hydrated && !storageReady) {
    return (
      <View style={[styles.loadingOverlay, { backgroundColor: THEMES.light.background, padding: 28 }]}>
        <BrandMark theme={THEMES.light} />
        <Text style={{ color: THEMES.light.ink, fontSize: 17, fontWeight: "800", textAlign: "center" }}>Локальные данные защищены</Text>
        <Text style={{ color: THEMES.light.muted, fontSize: 13, lineHeight: 20, textAlign: "center" }}>{storageError || "Не удалось открыть базу данных. Приложение временно заблокировано, чтобы не перезаписать существующие данные."}</Text>
      </View>
    );
  }

  const currentTitle = activeSpace === "shared" ? "Наше пространство" : (({ home: "Обзор", meetings: "Встречи", calendar: "Календарь", notes: "Заметки", tasks: "Задачи", profile: "Профиль" })[activeTab] || "Обзор");

  return (
    <View style={[styles.screen, { backgroundColor: theme.background }]}>
      <StatusBar barStyle={data.theme === "emerald" ? "light-content" : "dark-content"} backgroundColor={theme.background} />
      <View style={[styles.header, { backgroundColor: theme.background, borderBottomColor: theme.line }]}>
        <View style={styles.headerBrand}>
          <BrandMark theme={theme} small />
          <View>
            <Text style={[styles.brandName, { color: theme.ink }]}>MAVIKA</Text>
            <Text style={[styles.brandCaption, { color: theme.muted }]}>{currentTitle}</Text>
          </View>
        </View>
        <Pressable onPress={() => setShowRedesignPreview(true)} accessibilityRole="button" accessibilityLabel="Открыть предварительный просмотр нового дизайна" style={[styles.demoBadge, { backgroundColor: theme.primarySoft }]}>
          <Text style={[styles.demoBadgeText, { color: theme.primary }]}>ДИЗАЙН ↗</Text>
        </Pressable>
      </View>

      <SpaceSwitcher activeSpace={activeSpace} onChange={setActiveSpace} theme={theme} />

      <View style={styles.workspace}>
        {activeSpace === "personal" && isTablet ? (
          <View style={[styles.sideNav, { backgroundColor: theme.glassCard || theme.surface, borderRightColor: theme.glassBorder || theme.line }]}>
            <Text style={[styles.sideNavCaption, { color: theme.muted }]}>ПРОСТРАНСТВО</Text>
            {MAVIKA_TABS.map(({ key, icon, label }) => (
              <Pressable key={key} onPress={() => setActiveTab(key)} style={[styles.sideNavItem, activeTab === key && { backgroundColor: theme.primarySoft }]}>
                <MavikaIcon name={icon} size={19} color={activeTab === key ? theme.primary : theme.muted} />
                <Text style={[styles.sideNavLabel, { color: activeTab === key ? theme.primary : theme.ink }]}>{label}</Text>
              </Pressable>
            ))}
            <View style={styles.sideNavBottom}>
              <Text style={[styles.sideNavCaption, { color: theme.muted }]}>ЛОКАЛЬНЫЙ РЕЖИМ</Text>
              <Text style={[styles.sideNavHint, { color: theme.muted }]}>Личные данные доступны без интернета.</Text>
            </View>
          </View>
        ) : null}
        <ScrollView style={styles.mainScroll} contentContainerStyle={[styles.content, !isTablet && activeSpace === "personal" && styles.mobileContent, isTablet && styles.tabletContent]} showsVerticalScrollIndicator={false}>
          {activeSpace === "shared" ? renderSharedSpace() : (
            activeTab === "home" ? renderHome() :
            activeTab === "meetings" ? renderMeetings() :
            activeTab === "calendar" ? renderCalendar() :
            activeTab === "notes" ? renderNotes() :
            activeTab === "tasks" ? renderTasks() : renderProfile()
          )}
          <View style={styles.footer}>
            <Text style={[styles.footerText, { color: theme.muted }]}>MAVIKA · {activeSpace === "shared" ? "Наше пространство" : "Моё пространство"}</Text>
            <Text style={[styles.footerText, { color: theme.muted }]}>Данные хранятся локально</Text>
          </View>
        </ScrollView>
      </View>

      {activeSpace === "personal" && !isTablet ? (
        <View style={[styles.tabBarDock, { backgroundColor: "transparent" }]}>
          <GlassSurface theme={theme} style={[styles.tabBar, { shadowColor: theme.shadow }]} intensity={58}>
            {MAVIKA_TABS.map(({ key, icon, label }) => <TabButton key={key} label={label} icon={icon} active={activeTab === key} onPress={() => setActiveTab(key)} theme={theme} />)}
          </GlassSurface>
        </View>
      ) : null}

      <MavikaRedesignPreview visible={showRedesignPreview} onClose={() => setShowRedesignPreview(false)} onOpenModule={moduleKey => { setActiveSpace("personal"); setActiveTab(moduleKey); setShowRedesignPreview(false); }} data={data} themeMode={data.theme} />

      <Modal visible={Boolean(formType)} transparent animationType={Platform.OS === "android" ? "fade" : "slide"} statusBarTranslucent={false} hardwareAccelerated onRequestClose={closeForm}>
        <StatusBar barStyle={data.theme === "emerald" ? "light-content" : "dark-content"} backgroundColor={theme.background} animated={false} />
        <KeyboardAvoidingView style={styles.modalBackdrop} behavior={Platform.OS === "ios" ? "padding" : undefined}>
          <View style={[styles.modalCard, { backgroundColor: theme.background }]}>
            <View style={[styles.modalHandle, { backgroundColor: theme.line }]} />
            <ScrollView style={styles.formScroll} contentContainerStyle={styles.formScrollContent} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
            <Text style={[styles.eyebrow, { color: theme.primary }]}>{formType === "meeting" ? "СОВМЕСТНЫЕ ПЛАНЫ" : formType === "note" ? "ЛИЧНОЕ ПРОСТРАНСТВО" : "ПЛАНИРОВАНИЕ"}</Text>
            <Text style={[styles.modalTitle, { color: theme.ink }]}>{formType === "meeting" ? "Новая встреча" : formType === "note" ? "Новая заметка" : "Новая задача"}</Text>
            <Text style={[styles.inputLabel, { color: theme.ink }]}>Название</Text>
            <TextInput value={formTitle} onChangeText={setFormTitle} placeholder={formType === "meeting" ? "Например, прогулка в парке" : formType === "note" ? "О чём хочешь записать?" : "Что нужно сделать?"} placeholderTextColor={theme.muted} style={[styles.input, { backgroundColor: theme.surface, borderColor: theme.line, color: theme.ink }]} maxLength={120} />
            {formType === "meeting" ? (
              <>
                <Text style={[styles.inputLabel, { color: theme.ink }]}>Дата (ГГГГ-ММ-ДД)</Text>
                <TextInput value={formDate} onChangeText={setFormDate} style={[styles.input, { backgroundColor: theme.surface, borderColor: theme.line, color: theme.ink }]} />
                <Text style={[styles.inputLabel, { color: theme.ink }]}>Время</Text>
                <TextInput value={formTime} onChangeText={setFormTime} style={[styles.input, { backgroundColor: theme.surface, borderColor: theme.line, color: theme.ink }]} />
                <Text style={[styles.inputLabel, { color: theme.ink }]}>Место</Text>
                <TextInput value={formPlace} onChangeText={setFormPlace} placeholder="Где встретимся?" placeholderTextColor={theme.muted} style={[styles.input, { backgroundColor: theme.surface, borderColor: theme.line, color: theme.ink }]} />
                <Text style={[styles.inputLabel,{color:theme.ink}]}>Участники</Text>
                <TextInput value={formPeople} onChangeText={value => setFormPeople(value.replace(/[^0-9]/g,"").slice(0,2))} keyboardType="number-pad" maxLength={2} placeholder="1" placeholderTextColor={theme.muted} style={[styles.input,{backgroundColor:theme.surface,borderColor:theme.line,color:theme.ink}]} />
                <Text style={[styles.inputLabel,{color:theme.ink}]}>Повторение</Text>
                <View style={styles.themeChoices}>
                  {[
                    ["none","Нет"],["daily","Каждый день"],["weekly","Каждую неделю"],["monthly","Каждый месяц"]
                  ].map(([value,label]) => <Pressable key={value} onPress={() => setFormRepeat(value)} style={[styles.themeChoice,{minHeight:48,backgroundColor:formRepeat===value?theme.primarySoft:theme.surface,borderColor:formRepeat===value?theme.primary:theme.line}]}>
                    <Text style={[styles.themeChoiceText,{color:theme.ink}]}>{label}</Text>
                  </Pressable>)}
                </View>
                <Text style={[styles.inputLabel, { color: theme.ink }]}>Описание (необязательно)</Text>
                <TextInput value={formBody} onChangeText={setFormBody} placeholder="Детали встречи" placeholderTextColor={theme.muted} style={[styles.input, styles.multilineInput, { backgroundColor: theme.surface, borderColor: theme.line, color: theme.ink }]} multiline />
              </>
            ) : formType === "note" ? (
              <>
                <Text style={[styles.inputLabel, { color: theme.ink }]}>Текст заметки</Text>
                <TextInput value={formBody} onChangeText={setFormBody} placeholder="Запиши мысль, идею или важную информацию" placeholderTextColor={theme.muted} style={[styles.input, styles.multilineInput, { backgroundColor: theme.surface, borderColor: theme.line, color: theme.ink }]} multiline />
              </>
            ) : (
              <>
                <Text style={[styles.inputLabel, { color: theme.ink }]}>Срок (ГГГГ-ММ-ДД)</Text>
                <TextInput value={formDate} onChangeText={setFormDate} style={[styles.input, { backgroundColor: theme.surface, borderColor: theme.line, color: theme.ink }]} />
                <Text style={[styles.inputLabel,{color:theme.ink}]}>Приоритет</Text>
                <View style={styles.themeChoices}>
                  {["Низкий","Обычный","Высокий"].map(value => <Pressable key={value} onPress={() => setFormPriority(value)} style={[styles.themeChoice,{minHeight:44,backgroundColor:formPriority===value?theme.primarySoft:theme.surface,borderColor:formPriority===value?theme.primary:theme.line}]}>
                    <Text style={[styles.themeChoiceText,{color:theme.ink}]}>{value}</Text>
                  </Pressable>)}
                </View>
              </>
            )}
            <Text style={[styles.inputLabel,{color:theme.ink}]}>Категория (необязательно)</Text>
            <TextInput value={formCategory} onChangeText={setFormCategory} placeholder="Например, работа, личное, идеи" placeholderTextColor={theme.muted} style={[styles.input,{backgroundColor:theme.surface,borderColor:theme.line,color:theme.ink}]} maxLength={40} />
            <ActionButton label="Добавить вложение" onPress={pickAttachments} theme={theme} secondary />
            {formAttachments.map(attachment => <View key={attachment.id} style={styles.inlineActions}>
              <Pressable onPress={() => previewAttachment(attachment)}><Text style={[styles.textLink,{color:theme.primary}]}>{attachment.name}</Text></Pressable>
              <Pressable onPress={() => removeFormAttachment(attachment.id)}><Text style={[styles.textLink,{color:theme.danger}]}>Убрать</Text></Pressable>
            </View>)}
            <ActionButton label="Сохранить" onPress={saveForm} theme={theme} />
            <ActionButton label="Отмена" onPress={closeForm} theme={theme} secondary />
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      <Modal visible={showBackupExport} transparent animationType="fade" onRequestClose={() => setShowBackupExport(false)}>
        <KeyboardAvoidingView style={styles.modalBackdrop} behavior={Platform.OS === "ios" ? "padding" : undefined}>
          <View style={[styles.modalCard,{backgroundColor:theme.background}]}>
            <Text style={[styles.modalTitle,{color:theme.ink}]}>Защищённая резервная копия</Text>
            <Text style={[styles.bodyCopy,{color:theme.muted}]}>Придумай пароль длиной от 12 символов. Используется PBKDF2-SHA256 и AES-256-GCM. Пароль потребуется при восстановлении на любом устройстве.</Text>
            <TextInput value={backupPassword} onChangeText={setBackupPassword} secureTextEntry maxLength={256} placeholder="Пароль копии" placeholderTextColor={theme.muted} style={[styles.input,{backgroundColor:theme.surface,borderColor:theme.line,color:theme.ink}]} />
            <TextInput value={backupPasswordConfirm} onChangeText={setBackupPasswordConfirm} secureTextEntry maxLength={256} placeholder="Повтори пароль" placeholderTextColor={theme.muted} style={[styles.input,{backgroundColor:theme.surface,borderColor:theme.line,color:theme.ink}]} />
            <ActionButton label="Создать и поделиться" onPress={performBackupExport} theme={theme} />
            <ActionButton label="Отмена" onPress={() => setShowBackupExport(false)} theme={theme} secondary />
          </View>
        </KeyboardAvoidingView>
      </Modal>

      <Modal visible={showRestore} transparent animationType="slide" onRequestClose={() => setShowRestore(false)}>
        <KeyboardAvoidingView style={styles.modalBackdrop} behavior={Platform.OS === "ios" ? "padding" : undefined}>
          <View style={[styles.modalCard, { backgroundColor: theme.background }]}>
            <Text style={[styles.modalTitle, { color: theme.ink }]}>Восстановление данных</Text>
            <Text style={[styles.bodyCopy, { color: theme.muted }]}>Выбери файл или вставь содержимое резервной копии. Для переносимой копии введи пароль, заданный при экспорте.</Text>
            <ActionButton label="Выбрать файл резервной копии" onPress={chooseBackupFile} theme={theme} secondary />
            <TextInput value={restorePassword} onChangeText={setRestorePassword} secureTextEntry maxLength={256} placeholder="Пароль копии (если требуется)" placeholderTextColor={theme.muted} style={[styles.input,{backgroundColor:theme.surface,borderColor:theme.line,color:theme.ink}]} />
            <TextInput value={restoreText} onChangeText={setRestoreText} multiline textAlignVertical="top" style={[styles.input, styles.restoreInput, { backgroundColor: theme.surface, borderColor: theme.line, color: theme.ink }]} placeholder="Вставь JSON сюда" placeholderTextColor={theme.muted} />
            <ActionButton label="Проверить и восстановить" onPress={restoreBackup} theme={theme} />
            <ActionButton label="Отмена" onPress={() => setShowRestore(false)} theme={theme} secondary />
          </View>
        </KeyboardAvoidingView>
      </Modal>

      <Modal visible={Boolean(linkPicker)} transparent animationType="slide" onRequestClose={() => setLinkPicker(null)}>
        <View style={styles.detailBackdrop}>
          <View style={[styles.detailCard, { backgroundColor: theme.background, maxHeight: "78%" }]}>
            <Text style={[styles.eyebrow, { color: theme.primary }]}>СВЯЗИ</Text>
            <Text style={[styles.modalTitle, { color: theme.ink }]}>Выбери запись</Text>
            <ScrollView>
              {(linkPicker ? data[collectionKey(linkPicker.targetType)] : []).map(item => (
                <Pressable key={item.id} onPress={() => linkRecords(linkPicker.sourceType, linkPicker.sourceId, linkPicker.targetType, item.id)} style={[styles.linkChoice, { borderColor: theme.glassBorder || theme.line, backgroundColor: theme.glassCard || theme.surface }]}>
                  <Text style={[styles.cardTitle, { color: theme.ink }]}>{item.title}</Text>
                  <Text style={[styles.smallMeta, { color: theme.muted }]}>{linkPicker.targetType === "meeting" ? "Встреча" : linkPicker.targetType === "note" ? "Заметка" : "Задача"}</Text>
                </Pressable>
              ))}
            </ScrollView>
            <ActionButton label="Отмена" onPress={() => setLinkPicker(null)} theme={theme} secondary />
          </View>
        </View>
      </Modal>

      <Modal visible={Boolean(selectedMeeting)} transparent animationType="fade" onRequestClose={() => setSelectedMeeting(null)}>
        <View style={styles.detailBackdrop}>
          <Pressable style={styles.detailBackdropTap} onPress={() => setSelectedMeeting(null)} accessibilityRole="button" accessibilityLabel="Закрыть окно встречи" />
          <View style={[styles.detailCard, { backgroundColor: theme.background }]}>
            <ScrollView
              style={styles.detailScroll}
              contentContainerStyle={styles.detailScrollContent}
              showsVerticalScrollIndicator={false}
            >
              <Text style={[styles.eyebrow, { color: theme.primary }]}>ВАША ВСТРЕЧА</Text>
              <Text style={[styles.modalTitle, { color: theme.ink }]}>{selectedMeeting?.title}</Text>
              <Text style={[styles.bodyCopy, { color: theme.muted }]}>{selectedMeeting?.date} · {selectedMeeting?.time}</Text>
              <Text style={[styles.bodyCopy, { color: theme.muted }]}>{selectedMeeting?.place}</Text>
              <Text style={[styles.bodyCopy, { color: theme.muted }]}>{selectedMeeting?.people} участника</Text>
              {selectedMeeting?.repeatRule && selectedMeeting.repeatRule !== "none" ? <Text style={[styles.bodyCopy,{color:theme.primary}]}>Повторяется: {({daily:"каждый день",weekly:"каждую неделю",monthly:"каждый месяц"})[selectedMeeting.repeatRule]}</Text> : null}
              {selectedMeeting?.description ? <Text style={[styles.bodyCopy, { color: theme.ink, marginTop: 10 }]}>{selectedMeeting.description}</Text> : null}
              {(selectedMeeting?.attachments || []).map(attachment => <Pressable key={attachment.id} onPress={() => previewAttachment(attachment)}><Text style={[styles.textLink,{color:theme.primary}]}>{attachment.name}</Text></Pressable>)}
              {getRelatedTitles(selectedMeeting || {}).length ? <Text style={[styles.bodyCopy, { color: theme.primary }]}>Связанные записи: {getRelatedTitles(selectedMeeting || {}).join(" · ")}</Text> : null}
            </ScrollView>
            <View style={[styles.detailActions, { borderTopColor: theme.line }]}>
              <View style={styles.meetingActionGrid}>
                <ActionButton label="Связать заметку" onPress={() => openLinkPicker("meeting", selectedMeeting.id, "note")} theme={theme} secondary grid />
                <ActionButton label="Связать задачу" onPress={() => openLinkPicker("meeting", selectedMeeting.id, "task")} theme={theme} secondary grid />
              </View>
              <View style={styles.meetingActionGrid}>
                <ActionButton label="Изменить" onPress={() => { const item = selectedMeeting; setSelectedMeeting(null); openForm("meeting", item); }} theme={theme} secondary grid />
                <ActionButton label="Удалить" onPress={() => deleteItem("meeting", selectedMeeting.id)} theme={theme} secondary grid />
              </View>
            </View>
          </View>
        </View>
      </Modal>

      {!hydrated ? (
        <View style={[styles.loadingOverlay, { backgroundColor: theme.background }]}>
          <BrandMark theme={theme} />
          <Text style={styles.splashTitle}>MAVIKA</Text>
          <Text style={styles.splashTagline}>Твоя жизнь — в одном пространстве.</Text>
          <Text style={[styles.loadingText, { color: theme.muted, marginTop: 10 }]}>Открываем личное пространство…</Text>
        </View>
      ) : null}
    </View>
  );
}


