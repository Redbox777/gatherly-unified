import React, { useEffect, useMemo, useRef, useState } from "react";
import { decryptPrivateText, encryptPrivateText, isEncryptedPrivateText } from "./src/security/MavikaSecurity";
import { isValidDateKey, isValidTime, localDateKey, normalizeData, removeRecordAndRelations, meetingOccursOnDate, upcomingMeetings, validateDataIntegrity } from "./src/domain/MavikaDomain";
import { decryptPortableBackup, encryptPortableBackup, isPortableBackup } from "./src/security/MavikaPortableBackup";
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
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions
} from "react-native";
import Svg, { Circle, Defs, LinearGradient, Path, Stop } from "react-native-svg";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Notifications from "expo-notifications";

const STORAGE_KEY = "@mavika/local-space/encrypted/v1";
const LEGACY_STORAGE_KEY = "@mavika/local-space/v2";
const OLDER_STORAGE_KEY = "@mavika/local-space/v1";

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldPlaySound: true,
    shouldSetBadge: false,
    shouldShowBanner: true,
    shouldShowList: true
  })
});

async function requestLocalNotificationPermission() {
  if (Platform.OS === "android") {
    await Notifications.setNotificationChannelAsync("mavika-reminders", {
      name: "Напоминания MAVIKA",
      importance: Notifications.AndroidImportance.DEFAULT,
      vibrationPattern: [0, 180, 120, 180]
    });
  }
  const current = await Notifications.getPermissionsAsync();
  if (current.granted || current.status === "granted") return true;
  const requested = await Notifications.requestPermissionsAsync();
  return requested.granted || requested.status === "granted";
}

async function scheduleRecordReminder(record, type) {
  const now = new Date();
  const oldIds = Array.isArray(record.notificationIds) ? record.notificationIds : record.notificationId ? [record.notificationId] : [];
  await Promise.all(oldIds.map(id => Notifications.cancelScheduledNotificationAsync(id).catch(() => {})));
  let candidates = [];
  if (type === "meeting") {
    candidates = upcomingMeetings([record], localDateKey(), 366)
      .map(occurrence => {
        if (!isValidTime(record.time)) return null;
        const [year, month, day] = occurrence.date.split("-").map(Number);
        const [hour, minute] = record.time.split(":").map(Number);
        const fireAt = new Date(year, month - 1, day, hour, minute - 30, 0, 0);
        return fireAt > now ? fireAt : null;
      }).filter(Boolean).slice(0, record.repeatRule && record.repeatRule !== "none" ? 12 : 1);
  } else if (type === "task" && isValidDateKey(record.due)) {
    const [year, month, day] = record.due.split("-").map(Number);
    const fireAt = new Date(year, month - 1, day, 9, 0, 0, 0);
    if (fireAt > now) candidates = [fireAt];
  }
  const scheduledIds = [];
  try {
    for (const fireAt of candidates) {
      const id = await Notifications.scheduleNotificationAsync({
        content: {
          title: type === "meeting" ? "Скоро встреча" : "Напоминание о задаче",
          body: record.title,
          data: { recordId: record.id, recordType: type },
          sound: true
        },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DATE,
          date: fireAt,
          ...(Platform.OS === "android" ? { channelId: "mavika-reminders" } : {})
        }
      });
      scheduledIds.push(id);
    }
    return scheduledIds;
  } catch (error) {
    await Promise.all(scheduledIds.map(id => Notifications.cancelScheduledNotificationAsync(id).catch(() => {})));
    throw error;
  }
}

const THEMES = {
  light: {
    name: "Светлая",
    background: "#F4F7FA",
    surface: "#FFFFFF",
    surfaceSoft: "#EDF2F6",
    ink: "#142B45",
    muted: "#738296",
    line: "#E1E8EF",
    primary: "#087F79",
    primarySoft: "#DDF2EC",
    accent: "#23B7B0",
    hero: "#EAF1F7",
    heroInk: "#142B45",
    danger: "#A64A5B",
    shadow: "#12313A"
  },
  emerald: {
    name: "Изумрудная",
    background: "#092F32",
    surface: "#104044",
    surfaceSoft: "#174D4D",
    ink: "#F1FBF7",
    muted: "#A8C6BE",
    line: "#24585A",
    primary: "#39C7A8",
    primarySoft: "#1B5B53",
    accent: "#78E0C8",
    hero: "#124B48",
    heroInk: "#F1FBF7",
    danger: "#F0A2A8",
    shadow: "#001D20"
  }
};

const makeInitialData = () => ({
  version: 2,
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

function BrandMark({ theme, small = false }) {
  return (
    <View style={[styles.brandMark, { backgroundColor: theme.ink }, small && styles.brandMarkSmall]}>
      <Svg width="88%" height="88%" viewBox="0 0 160 160">
        <Defs>
          <LinearGradient id="mavika-feather" x1="18" y1="18" x2="138" y2="142" gradientUnits="userSpaceOnUse">
            <Stop offset="0" stopColor="#102F43" />
            <Stop offset="0.48" stopColor="#087F91" />
            <Stop offset="0.76" stopColor="#25C8BD" />
            <Stop offset="1" stopColor="#07536A" />
          </LinearGradient>
          <LinearGradient id="mavika-wing" x1="42" y1="105" x2="126" y2="38" gradientUnits="userSpaceOnUse">
            <Stop offset="0" stopColor="#063C55" />
            <Stop offset="0.55" stopColor="#0B9DA8" />
            <Stop offset="1" stopColor="#69E1D0" />
          </LinearGradient>
        </Defs>
        <Path d="M23 92c-8-30 11-61 42-70 21-6 43 0 57 15-15-7-31-8-46-2-25 10-38 36-31 61 5 19 21 32 42 36-29 8-56-8-64-40Z" fill="url(#mavika-feather)" />
        <Path d="M54 88c11-23 29-39 53-47l31-10-20 19c-10 9-18 18-23 29 17 1 30 8 41 20-21-5-38-4-52 5-14 9-25 9-35-1 1-5 3-10 5-15Z" fill="#0B2634" />
        <Path d="M70 91c17-18 35-29 57-34-11 11-19 21-23 34 12 3 23 9 33 18-19-4-34-3-47 5-12 7-23 6-31-2 2-8 5-15 11-21Z" fill="url(#mavika-wing)" />
        <Path d="M54 112c19 9 37 8 55-4-8 17-23 27-42 26-9-5-14-12-13-22Z" fill="#F4FBF8" />
        <Circle cx="108" cy="48" r="5.4" fill="#F4FBF8" />
        <Circle cx="109" cy="48" r="2.8" fill="#092C3A" />
        <Path d="m138 38 17-8-13 16" fill="#16B9B2" />
        <Path d="M39 108c12 20 30 30 54 31" fill="none" stroke="#56D9CB" strokeWidth="3" strokeLinecap="round" opacity="0.8" />
      </Svg>
    </View>
  );
}

function ActionButton({ label, onPress, theme, secondary = false, compact = false, grid = false, meetingClose = false }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [
        styles.actionButton,
        { backgroundColor: secondary ? theme.primarySoft : theme.primary },
        compact && styles.actionButtonCompact,
        grid && styles.actionButtonGrid,
        meetingClose && styles.meetingCloseButton,
        pressed && styles.pressed
      ]}
    >
      <Text style={[
        styles.actionButtonText,
        grid && styles.actionButtonTextGrid,
        { color: secondary ? theme.primary : (theme.name === "Изумрудная" ? "#062F2D" : "#FFFFFF") }
      ]}>{label}</Text>
    </Pressable>
  );
}

function SectionTitle({ eyebrow, title, theme, action, onAction }) {
  return (
    <View style={styles.sectionHeading}>
      <View style={styles.sectionHeadingText}>
        {eyebrow ? <Text style={[styles.eyebrow, { color: theme.primary }]}>{eyebrow}</Text> : null}
        <Text style={[styles.sectionTitle, { color: theme.ink }]}>{title}</Text>
      </View>
      {action ? <Pressable onPress={onAction}><Text style={[styles.textLink, { color: theme.primary }]}>{action}</Text></Pressable> : null}
    </View>
  );
}

function formatMeetingDate(value) {
  if (typeof value !== "string") return "Без даты";
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return value === "Без даты" ? "Без даты" : value;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return "Без даты";
  return match[3] + "." + match[2];
}
function MeetingCard({ meeting, theme, onPress }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.card, { backgroundColor: theme.surface, borderColor: theme.line }, pressed && styles.pressed]}>
      <View style={styles.cardTopline}>
        <View style={[styles.datePill, { backgroundColor: theme.primarySoft }]}>
          <Text style={[styles.datePillText, { color: theme.primary }]}>{formatMeetingDate(meeting.date)}</Text>
        </View>
        <Text style={[styles.cardMeta, { color: theme.muted }]}>{meeting.time}</Text>
      </View>
      <Text style={[styles.cardTitle, { color: theme.ink }]}>{meeting.title}</Text>
      <Text style={[styles.cardMeta, { color: theme.muted }]}>{meeting.place}</Text>
      <View style={[styles.cardFooter, { borderTopColor: theme.line }]}>
        <Text style={[styles.cardMeta, { color: theme.muted }]}>{meeting.people} участника</Text>
        <Text style={[styles.textLink, { color: theme.primary }]}>Подробнее ›</Text>
      </View>
    </Pressable>
  );
}

function EmptyState({ title, copy, theme, action, onAction }) {
  return (
    <View style={[styles.emptyCard, { backgroundColor: theme.surface, borderColor: theme.line }]}>
      <Text style={[styles.emptyTitle, { color: theme.ink }]}>{title}</Text>
      <Text style={[styles.bodyCopy, { color: theme.muted }]}>{copy}</Text>
      {action ? <ActionButton label={action} onPress={onAction} theme={theme} compact /> : null}
    </View>
  );
}

function TabButton({ label, symbol, active, onPress, theme }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: active }}
      style={[styles.tabItem, active && { backgroundColor: theme.primarySoft }]}
    >
      <Text style={[styles.tabSymbol, { color: active ? theme.primary : theme.muted }]}>{symbol}</Text>
      <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.tabLabel, { color: active ? theme.primary : theme.muted }]}>{label}</Text>
    </Pressable>
  );
}

export default function App() {
  const [data, setData] = useState(makeInitialData);
  const pendingSnapshot = useRef(null);
  const persistenceRunning = useRef(false);
  const persistenceRetryCount = useRef(0);
  const pendingAttachmentCleanup = useRef(new Set());
  const taskToggleLocks = useRef(new Set());
  const archiveLocks = useRef(new Set());
  const [persistenceRetry, setPersistenceRetry] = useState(0);
  const [hydrated, setHydrated] = useState(false);
  const [storageReady, setStorageReady] = useState(false);
  const [activeTab, setActiveTab] = useState("home");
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
        const [encryptedRaw, currentRaw, olderRaw] = await Promise.all([
          AsyncStorage.getItem(STORAGE_KEY),
          AsyncStorage.getItem(LEGACY_STORAGE_KEY),
          AsyncStorage.getItem(OLDER_STORAGE_KEY)
        ]);
        if (!mounted) return;
        const legacyRaw = currentRaw || olderRaw;
        let parsed = null;
        if (encryptedRaw) {
          parsed = JSON.parse(await decryptPrivateText(encryptedRaw));
        } else if (legacyRaw) {
          parsed = JSON.parse(legacyRaw);
        }
        if (!mounted) return;
        if (parsed && (parsed.version === 1 || parsed.version === 2)) {
          const normalized = normalizeData(parsed, makeInitialData());
          setData(normalized);
          if (!encryptedRaw) {
            const sealed = await encryptPrivateText(JSON.stringify(normalized));
            await AsyncStorage.setItem(STORAGE_KEY, sealed);
            if (currentRaw) await AsyncStorage.removeItem(LEGACY_STORAGE_KEY);
            if (olderRaw) await AsyncStorage.removeItem(OLDER_STORAGE_KEY);
          }
        }
        if (mounted) setStorageReady(true);
      } catch (error) {
        if (mounted) {
          Alert.alert("Защита локальных данных", "Не удалось открыть зашифрованное хранилище. Данные не будут перезаписаны демонстрационными значениями. Проверь резервную копию или сообщи об ошибке.");
        }
      } finally {
        if (mounted) setHydrated(true);
      }
    })();
    return () => { mounted = false; };
  }, []);

  useEffect(() => {
    if (!hydrated || !storageReady) return;

    // Keep only the newest pending snapshot while a write is in progress.
    // This prevents rapid edits (for example, typing) from building an
    // unbounded queue of full JSON serialization and encryption operations.
    pendingSnapshot.current = JSON.stringify({ ...data, version: 2 });
    if (persistenceRunning.current) return;

    persistenceRunning.current = true;
    const persistPendingSnapshot = async () => {
      try {
        while (pendingSnapshot.current !== null) {
          const snapshot = pendingSnapshot.current;
          pendingSnapshot.current = null;
          try {
            const encrypted = await encryptPrivateText(snapshot);
            await AsyncStorage.setItem(STORAGE_KEY, encrypted);
            if (pendingAttachmentCleanup.current.size) {
              const protectedUris = new Set();
              const addSnapshotUris = snapshotText => {
                if (!snapshotText) return;
                try {
                  const parsedSnapshot = JSON.parse(snapshotText);
                  for (const collection of ["meetings","notes","tasks"]) {
                    for (const item of parsedSnapshot[collection] || []) {
                      for (const attachment of item.attachments || []) if (attachment.uri) protectedUris.add(attachment.uri);
                    }
                  }
                } catch {}
              };
              addSnapshotUris(snapshot);
              addSnapshotUris(pendingSnapshot.current);
              for (const uri of [...pendingAttachmentCleanup.current]) {
                if (!protectedUris.has(uri)) {
                  deleteEncryptedAttachment({ uri });
                  pendingAttachmentCleanup.current.delete(uri);
                }
              }
            }
          } catch (error) {
            // Preserve the failed snapshot unless a newer one is already waiting.
            if (pendingSnapshot.current === null) pendingSnapshot.current = snapshot;
            throw error;
          }
        }
      } catch (error) {
        persistenceRetryCount.current += 1;
        if (persistenceRetryCount.current <= 5) {
          const delay = Math.min(30000, 1000 * (2 ** (persistenceRetryCount.current - 1)));
          setTimeout(() => setPersistenceRetry(value => value + 1), delay);
        } else {
          Alert.alert("Не удалось сохранить", "MAVIKA не смогла записать последние изменения после нескольких попыток. Они пока остаются в памяти приложения. Проверь свободное место и доступ к защищённому хранилищу.");
        }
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
        history: [{ id: "history-" + Date.now(), action: "Связаны записи", type: sourceType, title: current[sourceKey].find(item => item.id === sourceId)?.title || "Запись", at: new Date().toISOString() }, ...(current.history || [])].slice(0, 100)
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
      history: [{ id: "history-" + Date.now(), action, type, title: item?.title || "Запись", at: new Date().toISOString() }, ...(current.history || [])].slice(0, 100)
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
      next.history = [{ id: "history-" + Date.now(), action: "Связи удалены", type, title: item.title, at: new Date().toISOString() }, ...(current.history || [])].slice(0,100);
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
      if (!archived && data.settings.notifications) {
        try { notificationIds = await scheduleRecordReminder(item, type); }
        catch { Alert.alert("Напоминание не создано", "Запись восстановлена из архива, но уведомление не удалось запланировать."); }
      }
      setData(current => {
        const history = [{ id: "history-" + Date.now(), action: archived ? "Архивировано" : "Восстановлено из архива", title: item.title, type, at: new Date().toISOString() }, ...(current.history || [])].slice(0, 100);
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
    if (formType === "meeting" && (!/^\d+$/.test(formPeople) || Number(formPeople) < 1 || Number(formPeople) > 50)) { Alert.alert("Проверь участников", "Укажи число от 1 до 50."); return; }
    if (formType === "task" && formDate.trim() && formDate.trim() !== "Без срока" && !isValidDateKey(formDate.trim())) {
      Alert.alert("Проверь срок", "Укажи существующую дату в формате ГГГГ-ММ-ДД.");
      return;
    }
    const id = editingItemId || formType + "-" + Date.now();
    const previousAttachments = editingItemId ? (data[collectionKey(formType)].find(entry => entry.id === editingItemId)?.attachments || []) : [];
    if (formType === "meeting") {
      let item = { ...(data.meetings.find(entry => entry.id === editingItemId) || {}), id, title: cleanTitle, date: formDate.trim(), time: formTime.trim(), place: formPlace.trim() || "Место не указано", people: Number(formPeople), description: formBody.trim(), category: formCategory.trim(), repeatRule: formRepeat, attachments: formAttachments, relatedIds: (data.meetings.find(entry => entry.id === editingItemId)?.relatedIds || []), archived: false };
      if (data.settings.notifications) {
        try { item = { ...item, notificationIds: await scheduleRecordReminder(item, "meeting") }; }
        catch { Alert.alert("Напоминание не создано", "Встреча будет сохранена, но Android не смог запланировать уведомление."); }
      }
      updateData({ meetings: editingItemId ? data.meetings.map(entry => entry.id === id ? item : entry) : [item, ...data.meetings] });
      setSelectedMeeting(item);
      setActiveTab("meetings");
    } else if (formType === "note") {
      const item = { ...(data.notes.find(entry => entry.id === editingItemId) || {}), id, title: cleanTitle, body: formBody.trim(), category: formCategory.trim(), attachments: formAttachments, updatedAt: new Date().toLocaleString("ru-RU"), updatedAtISO: new Date().toISOString(), relatedIds: (data.notes.find(entry => entry.id === editingItemId)?.relatedIds || []), archived: false };
      updateData({ notes: editingItemId ? data.notes.map(entry => entry.id === id ? item : entry) : [item, ...data.notes] });
      setActiveTab("notes");
    } else if (formType === "task") {
      let item = { ...(data.tasks.find(entry => entry.id === editingItemId) || {}), id, title: cleanTitle, done: data.tasks.find(entry => entry.id === editingItemId)?.done || false, due: formDate.trim() || "Без срока", priority: formPriority, category: formCategory.trim(), attachments: formAttachments, relatedIds: (data.tasks.find(entry => entry.id === editingItemId)?.relatedIds || []), archived: false };
      if (data.settings.notifications && !item.done) {
        try { item = { ...item, notificationIds: await scheduleRecordReminder(item, "task") }; }
        catch { Alert.alert("Напоминание не создано", "Задача будет сохранена, но Android не смог запланировать уведомление."); }
      }
      updateData({ tasks: editingItemId ? data.tasks.map(entry => entry.id === id ? item : entry) : [item, ...data.tasks] });
      setActiveTab("tasks");
    }
    recordHistory(editingItemId ? "Изменено" : "Создано", formType, { id, title: cleanTitle });
    const retainedAttachmentIds = new Set(formAttachments.map(item => item.id));
    queueAttachmentCleanup(previousAttachments.filter(item => !retainedAttachmentIds.has(item.id)));
    closeForm(false);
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
      if (!done && data.settings.notifications) {
        try { notificationIds = await scheduleRecordReminder(task, "task"); }
        catch { Alert.alert("Напоминание не создано", "Задача сохранена, но уведомление не удалось запланировать."); }
      }
      setData(current => {
        const history = [{ id: "history-" + Date.now(), action: done ? "Выполнено" : "Возвращено в задачи", type: "task", title: task.title, at: new Date().toISOString() }, ...(current.history || [])].slice(0, 100);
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
          next.history = [{ id: "history-" + Date.now(), action: "Удалено", type, title: removedItem?.title || "Запись", at: new Date().toISOString() }, ...(current.history || [])].slice(0, 100);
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
      const payload = JSON.stringify({ app: "MAVIKA", schemaVersion: 2, exportedAt: new Date().toISOString(), data: backupData }, null, 2);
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
      const safeRestored = normalizeData(restored, makeInitialData(), { forRestore: true });
      Alert.alert("Восстановить данные?", "Текущие локальные данные будут заменены содержимым проверенной резервной копии.", [
        { text: "Отмена", style: "cancel" },
        { text: "Восстановить", onPress: async () => {
          try {
            const restoredWithFiles = await restoreAttachmentPayload(safeRestored);
            await Notifications.cancelAllScheduledNotificationsAsync();
            const sealed = await encryptPrivateText(JSON.stringify(restoredWithFiles));
            await AsyncStorage.setItem(STORAGE_KEY, sealed);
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
    let raw = null;
    try {
      raw = await AsyncStorage.getItem(STORAGE_KEY);
      const decrypted = raw ? JSON.parse(await decryptPrivateText(raw)) : data;
      checks.push({ name: "Зашифрованное локальное хранилище", ok: !raw || isEncryptedPrivateText(raw), detail: raw ? "AES-256-GCM: чтение и проверка целостности успешны" : "Хранилище ещё не создано" });
      const probeKey = STORAGE_KEY + "/diagnostic-probe";
      await AsyncStorage.setItem(probeKey, "ok");
      const probe = await AsyncStorage.getItem(probeKey);
      await AsyncStorage.removeItem(probeKey);
      checks.push({ name: "Запись и удаление", ok: probe === "ok", detail: probe === "ok" ? "Тестовая запись успешно прочитана и удалена" : "Не удалось подтвердить полный цикл записи" });
      const parsed = decrypted;
      checks.push({ name: "Структура данных", ok: Boolean(parsed && Array.isArray(parsed.meetings) && Array.isArray(parsed.notes) && Array.isArray(parsed.tasks)), detail: "Проверены основные коллекции после расшифровки" });
    } catch (error) {
      checks.push({ name: "Доступ к хранилищу", ok: false, detail: String(error.message || error) });
    }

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
      const backupText = JSON.stringify({ app: "MAVIKA", schemaVersion: 2, data });
      const backupParsed = JSON.parse(backupText);
      checks.push({ name: "Формирование резервной копии", ok: Boolean(backupParsed.data && backupParsed.data.meetings), detail: `JSON сформирован; размер около ${Math.round(backupText.length / 1024)} КБ` });
    } catch (error) {
      checks.push({ name: "Формирование резервной копии", ok: false, detail: String(error.message || error) });
    }

    checks.push({ name: "Модель хранения и приватность", ok: true, detail: "Личные данные шифруются AES-256-GCM; ключ хранится через Expo SecureStore и Android Keystore." });
    checks.push({ name: "Сетевые функции", ok: true, detail: "В этой сборке нет входа, облачной синхронизации, чатов и сетевой передачи личных записей." });

    const report = {
      createdAt: new Date().toISOString(),
      appVersion: "0.3.0-build-12",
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
            <Text style={[styles.heroBrandCaption, { color: theme.muted }]}>МОЁ ПРОСТРАНСТВО</Text>
          </View>
        </View>
        <Text style={[styles.heroTitle, { color: theme.heroInk }]}>Твоя жизнь —{ "\n" }в одном пространстве.</Text>
        <Text style={[styles.heroCopy, { color: theme.muted }]}>Планы, заметки, встречи и важные моменты. Личное пространство доступно и без интернета.</Text>
        <ActionButton label="＋ Создать встречу" onPress={() => openForm("meeting")} theme={theme} />
        <View style={styles.heroDecoration} />
      </View>

      <SectionTitle eyebrow="ВАШ РИТМ" title="Ближайшие встречи" theme={theme} action="Все ›" onAction={() => setActiveTab("meetings")} />
      {upcomingMeetings(data.meetings).length ? upcomingMeetings(data.meetings).slice(0, 2).map(meeting => <MeetingCard key={meeting.occurrenceKey} meeting={meeting} theme={theme} onPress={() => setSelectedMeeting(data.meetings.find(item => item.id === meeting.seriesId) || meeting)} />) : <EmptyState title="Пока нет встреч" copy="Создай первую встречу — она сохранится на устройстве." theme={theme} action="Создать встречу" onAction={() => openForm("meeting")} />}

      <View style={[styles.pikaCard, { backgroundColor: theme.surface, borderColor: theme.line }]}>
        <View style={[styles.pikaAvatar, { backgroundColor: theme.primarySoft }]}>
          <BrandMark theme={theme} small />
        </View>
        <View style={styles.pikaText}>
          <Text style={[styles.pikaTitle, { color: theme.ink }]}>Пика-Пика</Text>
          <Text style={[styles.pikaSubtitle, { color: theme.primary }]}>ЛОКАЛЬНЫЙ ПОМОЩНИК</Text>
          <Text style={[styles.bodyCopy, { color: theme.muted }]}>{data.tasks.some(task => !task.done) ? "Есть незавершённые задачи. " : ""}{data.meetings.length ? "Проверь ближайшие встречи и связанные с ними записи. " : "Можно создать первую встречу. "}{PIKA_TIPS[pikaTipIndex]}</Text>
          <Pressable onPress={() => setPikaTipIndex((pikaTipIndex + 1) % PIKA_TIPS.length)}><Text style={[styles.textLink, { color: theme.primary }]}>Ещё подсказка ↗</Text></Pressable>
        </View>
      </View>

      <View style={[styles.sharedSpaceCard, { backgroundColor: theme.surface, borderColor: theme.line }]}>
        <View style={styles.sharedSpaceTop}>
          <Text style={[styles.pikaTitle, { color: theme.ink }]}>Наше пространство</Text>
          <View style={[styles.futureBadge, { backgroundColor: theme.primarySoft }]}>
            <Text style={[styles.futureBadgeText, { color: theme.primary }]}>СЛЕДУЮЩИЙ ЭТАП</Text>
          </View>
        </View>
        <Text style={[styles.bodyCopy, { color: theme.muted }]}>Общие встречи, участники, приглашения и совместные планы будут объединены здесь. Пока встречи создаются и хранятся локально на этом устройстве.</Text>
      </View>
    </>
  );

  const renderCalendar = () => {
    const year = calendarDate.getFullYear();
    const month = calendarDate.getMonth();
    const firstWeekday = new Date(year, month, 1).getDay();
    const offset = (firstWeekday + 6) % 7;
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const cells = [...Array(offset).fill(null), ...Array.from({ length: daysInMonth }, (_, i) => i + 1)];
    while (cells.length % 7) cells.push(null);
    const dayMeetings = data.meetings.filter(item => meetingOccursOnDate(item, selectedCalendarDay)).map(item => ({ ...item, date: selectedCalendarDay }));
    const dayTasks = data.tasks.filter(item => !item.archived && item.due === selectedCalendarDay);
    const monthName = calendarDate.toLocaleDateString("ru-RU", { month: "long", year: "numeric" });
    return (
      <>
        <SectionTitle eyebrow="ПЛАНИРОВАНИЕ" title="Календарь" theme={theme} />
        <View style={[styles.settingCard, { backgroundColor: theme.surface, borderColor: theme.line }]}>
          <View style={styles.calendarHeader}>
            <Pressable accessibilityRole="button" onPress={() => { const next = new Date(year, month - 1, 1); setCalendarDate(next); setSelectedCalendarDay(localDateKey(next)); }}><Text style={[styles.calendarArrow, { color: theme.primary }]}>‹</Text></Pressable>
            <Text style={[styles.settingTitle, { color: theme.ink, textTransform: "capitalize" }]}>{monthName}</Text>
            <Pressable accessibilityRole="button" onPress={() => { const next = new Date(year, month + 1, 1); setCalendarDate(next); setSelectedCalendarDay(localDateKey(next)); }}><Text style={[styles.calendarArrow, { color: theme.primary }]}>›</Text></Pressable>
          </View>
          <View style={styles.calendarGrid}>{["Пн","Вт","Ср","Чт","Пт","Сб","Вс"].map(day => <Text key={day} style={[styles.calendarWeekday, { color: theme.muted }]}>{day}</Text>)}</View>
          <View style={styles.calendarGrid}>{cells.map((day, index) => {
            const dateKey = day ? `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}` : `empty-${index}`;
            const hasMeeting = day && data.meetings.some(item => meetingOccursOnDate(item, dateKey));
            const hasTask = day && data.tasks.some(item => !item.archived && item.due === dateKey);
            const active = dateKey === selectedCalendarDay;
            return <Pressable key={dateKey} disabled={!day} onPress={() => setSelectedCalendarDay(dateKey)} style={[styles.calendarDay, active && { backgroundColor: theme.primarySoft }]}>
              <Text style={[styles.calendarDayText, { color: active ? theme.primary : theme.ink }]}>{day || ""}</Text>
              {hasMeeting ? <View style={[styles.calendarDot, { backgroundColor: theme.primary }]} /> : null}
              {hasTask ? <View style={[styles.calendarDot, { backgroundColor: theme.accent }]} /> : null}
            </Pressable>;
          })}</View>
        </View>
        <SectionTitle eyebrow={selectedCalendarDay} title="Записи на день" theme={theme} />
        {dayMeetings.map(item => <MeetingCard key={item.id} meeting={item} theme={theme} onPress={() => setSelectedMeeting(data.meetings.find(entry => entry.id === item.id) || item)} />)}
        {dayTasks.length ? <SectionTitle eyebrow="ЗАДАЧИ" title="Сроки на этот день" theme={theme} /> : null}
        {dayTasks.map(task => <View key={task.id} style={[styles.taskCard,{backgroundColor:theme.surface,borderColor:theme.line}]}>
          <Pressable accessibilityRole="checkbox" accessibilityState={{checked:task.done}} onPress={() => toggleTask(task.id)} style={styles.taskCheckTouch}>
            <View style={[styles.taskCheck,{borderColor:task.done?theme.primary:theme.muted,backgroundColor:task.done?theme.primary:"transparent"}]}>{task.done ? <Text style={styles.taskCheckMark}>✓</Text> : null}</View>
          </Pressable>
          <Pressable style={styles.taskText} onPress={() => openForm("task",task)}>
            <Text style={[styles.cardTitle,{color:task.done?theme.muted:theme.ink},task.done&&styles.doneText]}>{task.title}</Text>
            <Text style={[styles.smallMeta,{color:theme.muted}]}>{task.priority || "Обычный"}</Text>
          </Pressable>
        </View>)}
        {!dayMeetings.length && !dayTasks.length ? <EmptyState title="На этот день записей нет" copy="Можно добавить встречу или задачу на выбранную дату." theme={theme} action="Создать встречу" onAction={() => { openForm("meeting"); setFormDate(selectedCalendarDay); }} /> : null}
      </>
    );
  };

  const renderMeetings = () => {
    const nextMeetingDates = new Map(data.meetings.map(item => [item.id, upcomingMeetings([item])[0]?.date || item.date || "9999-12-31"]));
    const visibleMeetings = data.meetings
      .filter(item => Boolean(item.archived) === showArchived)
      .filter(item => !categoryFilter || item.category === categoryFilter)
      .filter(item => !searchQuery.trim() || [item.title,item.place,item.description,item.category,...(item.attachments||[]).map(file=>file.name)].some(value => String(value || "").toLocaleLowerCase().includes(searchQuery.toLocaleLowerCase())))
      .sort((a,b) => String(nextMeetingDates.get(a.id)).localeCompare(String(nextMeetingDates.get(b.id))) || String(a.time || "").localeCompare(String(b.time || "")));
    return (
      <>
        <SectionTitle eyebrow="МОЁ ПРОСТРАНСТВО" title={showArchived ? "Архив встреч" : "Мои встречи"} theme={theme} />
        <TextInput value={searchQuery} onChangeText={setSearchQuery} placeholder="Поиск по встречам…" placeholderTextColor={theme.muted} style={[styles.input,{backgroundColor:theme.surface,borderColor:theme.line,color:theme.ink}]} />
        {renderCategoryFilters("meetings")}
        <ActionButton label={showArchived ? "Показать активные" : "Открыть архив"} onPress={() => setShowArchived(!showArchived)} theme={theme} secondary />
        <Text style={[styles.pageSubtitle, { color: theme.muted }]}>{visibleMeetings.length} записей · сохраняются локально</Text>
        <ActionButton label="Открыть календарь" onPress={() => setActiveTab("calendar")} theme={theme} secondary />
        <ActionButton label="＋ Новая встреча" onPress={() => openForm("meeting")} theme={theme} />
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
      .filter(item => !searchQuery.trim() || [item.title,item.body,item.category,...(item.attachments||[]).map(file=>file.name)].some(value => String(value || "").toLocaleLowerCase().includes(searchQuery.toLocaleLowerCase())))
      .sort((a,b) => String(b.updatedAtISO || "").localeCompare(String(a.updatedAtISO || "")));
    return (
      <>
        <SectionTitle eyebrow="МЫСЛИ И ИДЕИ" title={showArchived ? "Архив заметок" : "Заметки"} theme={theme} />
        <TextInput value={searchQuery} onChangeText={setSearchQuery} placeholder="Поиск по заметкам…" placeholderTextColor={theme.muted} style={[styles.input,{backgroundColor:theme.surface,borderColor:theme.line,color:theme.ink}]} />
        {renderCategoryFilters("notes")}
        <ActionButton label={showArchived ? "Показать активные" : "Открыть архив"} onPress={() => setShowArchived(!showArchived)} theme={theme} secondary />
        <Text style={[styles.pageSubtitle, { color: theme.muted }]}>Личные записи остаются на устройстве. Их можно связывать со встречами.</Text>
        <ActionButton label="＋ Новая заметка" onPress={() => openForm("note")} theme={theme} />
        {visibleNotes.length ? visibleNotes.map(note => {
          const related = getRelatedTitles(note);
          return (
            <View key={note.id} style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.line }]}>
              <Text style={[styles.cardTitle, { color: theme.ink }]}>{note.title}</Text>
              {note.category ? <Text style={[styles.smallMeta,{color:theme.primary}]}>{note.category}</Text> : null}
              {(note.attachments || []).map(attachment => <Pressable key={attachment.id} onPress={() => previewAttachment(attachment)}><Text style={[styles.textLink,{color:theme.primary}]}>{attachment.name}</Text></Pressable>)}
              <Text style={[styles.bodyCopy, { color: theme.muted }]}>{note.body || "Пустая заметка"}</Text>
              {related.length ? <><Text style={[styles.smallMeta, { color: theme.primary }]}>Связано: {related.join(" · ")}</Text><Pressable onPress={() => unlinkAllRelations("note",note.id)}><Text style={[styles.textLink,{color:theme.muted}]}>Убрать все связи</Text></Pressable></> : null}
              <Text style={[styles.smallMeta, { color: theme.muted }]}>{note.updatedAt}</Text>
              <View style={styles.inlineActions}>
                <Pressable style={styles.inlineActionButton} onPress={() => openLinkPicker("note", note.id, "meeting")}><Text style={[styles.textLink, { color: theme.primary }]}>Связать со встречей</Text></Pressable>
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
      .filter(item => !searchQuery.trim() || [item.title,item.category,...(item.attachments||[]).map(file=>file.name)].some(value => String(value || "").toLocaleLowerCase().includes(searchQuery.toLocaleLowerCase())))
      .sort((a,b) => String(a.due || "9999-12-31").localeCompare(String(b.due || "9999-12-31")) || Number(a.done)-Number(b.done));
    return (
      <>
        <SectionTitle eyebrow="ПЛАНИРОВАНИЕ" title={showArchived ? "Архив задач" : "Мои задачи"} theme={theme} />
        <TextInput value={searchQuery} onChangeText={setSearchQuery} placeholder="Поиск по задачам…" placeholderTextColor={theme.muted} style={[styles.input,{backgroundColor:theme.surface,borderColor:theme.line,color:theme.ink}]} />
        {renderCategoryFilters("tasks")}
        <ActionButton label={showArchived ? "Показать активные" : "Открыть архив"} onPress={() => setShowArchived(!showArchived)} theme={theme} secondary />
        <Text style={[styles.pageSubtitle, { color: theme.muted }]}>{completedTasks} из {data.tasks.length} выполнено</Text>
        <ActionButton label="＋ Новая задача" onPress={() => openForm("task")} theme={theme} />
        {visibleTasks.length ? visibleTasks.map(task => {
          const related = getRelatedTitles(task);
          return (
            <View key={task.id} style={[styles.taskCard, { backgroundColor: theme.surface, borderColor: theme.line }]}>
              <Pressable accessibilityRole="checkbox" accessibilityLabel={task.title} accessibilityState={{ checked: task.done }} onPress={() => toggleTask(task.id)} style={styles.taskCheckTouch}>
                <View style={[styles.taskCheck, { borderColor: task.done ? theme.primary : theme.muted, backgroundColor: task.done ? theme.primary : "transparent" }]}>
                  {task.done ? <Text style={styles.taskCheckMark}>✓</Text> : null}
                </View>
              </Pressable>
              <Pressable style={styles.taskText} onPress={() => openForm("task", task)}>
                <Text style={[styles.cardTitle, { color: task.done ? theme.muted : theme.ink }, task.done && styles.doneText]}>{task.title}</Text>
                {task.category ? <Text style={[styles.smallMeta,{color:theme.primary}]}>{task.category}</Text> : null}
                <Text style={[styles.smallMeta, { color: theme.muted }]}>{task.due} · {task.priority || "Обычный"}</Text>
                {related.length ? <Text style={[styles.smallMeta, { color: theme.primary }]}>Связано: {related.join(" · ")}</Text> : null}
              </Pressable>
              {(task.attachments || []).map(attachment => <Pressable key={attachment.id} onPress={() => previewAttachment(attachment)}><Text style={[styles.textLink,{color:theme.primary}]}>{attachment.name}</Text></Pressable>)}
              {related.length ? <Pressable onPress={() => unlinkAllRelations("task",task.id)}><Text style={[styles.textLink,{color:theme.muted}]}>Убрать все связи</Text></Pressable> : null}
              <Pressable accessibilityRole="button" accessibilityLabel="Связать задачу со встречей" style={styles.taskActionButton} onPress={() => openLinkPicker("task", task.id, "meeting")}><Text style={[styles.textLink, { color: theme.primary }]}>↔</Text></Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel={task.archived ? "Вернуть задачу" : "В архив"} style={styles.taskActionButton} onPress={() => archiveItem("task",task.id)}><Text style={[styles.textLink,{color:theme.primary}]}>⌑</Text></Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel="Удалить задачу" style={styles.taskActionButton} onPress={() => deleteItem("task", task.id)}><Text style={[styles.textLink, { color: theme.danger }]}>×</Text></Pressable>
            </View>
          );
        }) : <EmptyState title={showArchived ? "Архив пуст" : "Задачи не найдены"} copy="Попробуй изменить запрос или добавь новую задачу." theme={theme} action={!showArchived ? "Добавить задачу" : undefined} onAction={() => openForm("task")} />}
      </>
    );
  };

  const renderProfile = () => (
    <>
      <SectionTitle eyebrow="ПРОФИЛЬ И ПАРАМЕТРЫ" title="Моё пространство" theme={theme} />
      <View style={[styles.profileCard, { backgroundColor: theme.surface, borderColor: theme.line }]}>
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
      <View style={[styles.settingCard, { backgroundColor: theme.surface, borderColor: theme.line }]}>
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
      <View style={[styles.settingCard, { backgroundColor: theme.surface, borderColor: theme.line }]}>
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
      <View style={[styles.settingCard, { backgroundColor: theme.surface, borderColor: theme.line }]}>
        <Text style={[styles.settingTitle, { color: theme.ink }]}>Локальный режим</Text>
        <Text style={[styles.bodyCopy, { color: theme.muted }]}>Регистрация, почта, облако и совместная работа отключены. Профиль существует только на этом устройстве.</Text>
        <ActionButton label="Подробнее" onPress={showAccountInfo} theme={theme} secondary />
      </View>
      <View style={[styles.settingCard, { backgroundColor: theme.surface, borderColor: theme.line }]}>
        <Text style={[styles.settingTitle, { color: theme.ink }]}>Резервная копия</Text>
        <Text style={[styles.bodyCopy, { color: theme.muted }]}>Создавай переносимую зашифрованную копию с отдельным паролем. Она не привязана к ключу текущей установки. Пароль нельзя восстановить — сохрани его отдельно.</Text>
        <ActionButton label="Создать резервную копию" onPress={exportBackup} theme={theme} secondary />
        <ActionButton label="Восстановить из копии" onPress={() => setShowRestore(true)} theme={theme} secondary />
      </View>
      <View style={[styles.settingCard, { backgroundColor: theme.surface, borderColor: theme.line }]}>
        <Text style={[styles.settingTitle, { color: theme.ink }]}>Диагностика и безопасность</Text>
        <Text style={[styles.bodyCopy, { color: theme.muted }]}>Проверка хранилища, структуры, уникальности ID, связей, дат, профиля и формирования резервной копии. Отчёт отдельно показывает ограничения локальной защиты.</Text>
        <ActionButton label="Запустить полную диагностику" onPress={runDiagnostics} theme={theme} secondary />
        {diagnosticReport ? <>
          {diagnosticReport.checks.map((item, index) => <View key={index} style={styles.diagnosticRow}>
            <Text style={[styles.diagnosticTitle, { color: item.ok ? theme.primary : theme.danger }]}>{item.ok ? "✓ " : "⚠ "}{item.name}</Text>
            <Text style={[styles.bodyCopy, { color: theme.muted }]}>{item.detail}</Text>
          </View>)}
          <ActionButton label="Поделиться отчётом" onPress={shareDiagnosticReport} theme={theme} secondary />
        </> : null}
      </View>
      <View style={[styles.settingCard, { backgroundColor: theme.surface, borderColor: theme.line }]}>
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
      <Text style={[styles.versionText, { color: theme.muted }]}>MAVIKA · 0.3.0 · Build 12 · локальная версия</Text>
    </>
  );

  const currentTitle = ({ home: "Обзор", meetings: "Встречи", calendar: "Календарь", notes: "Заметки", tasks: "Задачи", profile: "Профиль" })[activeTab] || "Обзор";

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
        <View style={[styles.demoBadge, { backgroundColor: theme.primarySoft }]}>
          <Text style={[styles.demoBadgeText, { color: theme.primary }]}>ДЕМО</Text>
        </View>
      </View>

      <View style={styles.workspace}>
        {isTablet ? (
          <View style={[styles.sideNav, { backgroundColor: theme.surface, borderRightColor: theme.line }]}>
            <Text style={[styles.sideNavCaption, { color: theme.muted }]}>ПРОСТРАНСТВО</Text>
            {[
              ["home", "⌂", "Главная"],
              ["meetings", "◷", "Встречи"],
              ["calendar", "▦", "Календарь"],
              ["notes", "▤", "Заметки"],
              ["tasks", "✓", "Задачи"],
              ["profile", "◉", "Профиль"]
            ].map(([key, symbol, label]) => (
              <Pressable key={key} onPress={() => setActiveTab(key)} style={[styles.sideNavItem, activeTab === key && { backgroundColor: theme.primarySoft }]}>
                <Text style={[styles.sideNavSymbol, { color: activeTab === key ? theme.primary : theme.muted }]}>{symbol}</Text>
                <Text style={[styles.sideNavLabel, { color: activeTab === key ? theme.primary : theme.ink }]}>{label}</Text>
              </Pressable>
            ))}
            <View style={styles.sideNavBottom}>
              <Text style={[styles.sideNavCaption, { color: theme.muted }]}>ЛОКАЛЬНЫЙ РЕЖИМ</Text>
              <Text style={[styles.sideNavHint, { color: theme.muted }]}>Личные данные доступны без интернета.</Text>
            </View>
          </View>
        ) : null}
        <ScrollView style={styles.mainScroll} contentContainerStyle={[styles.content, isTablet && styles.tabletContent]} showsVerticalScrollIndicator={false}>
          {activeTab === "home" ? renderHome() :
            activeTab === "meetings" ? renderMeetings() :
            activeTab === "calendar" ? renderCalendar() :
            activeTab === "notes" ? renderNotes() :
            activeTab === "tasks" ? renderTasks() : renderProfile()}
          <View style={styles.footer}>
            <Text style={[styles.footerText, { color: theme.muted }]}>MAVIKA · Моё пространство</Text>
            <Text style={[styles.footerText, { color: theme.muted }]}>Данные хранятся локально</Text>
          </View>
        </ScrollView>
      </View>

      {!isTablet ? (
        <View style={[styles.tabBarDock, { backgroundColor: theme.background }]}>
          <View style={[styles.tabBar, { backgroundColor: theme.surface, borderColor: theme.line, shadowColor: theme.shadow }]}>
            <TabButton label="Главная" symbol="⌂" active={activeTab === "home"} onPress={() => setActiveTab("home")} theme={theme} />
            <TabButton label="Встречи" symbol="◷" active={activeTab === "meetings"} onPress={() => setActiveTab("meetings")} theme={theme} />
            <TabButton label="Календарь" symbol="▦" active={activeTab === "calendar"} onPress={() => setActiveTab("calendar")} theme={theme} />
            <TabButton label="Заметки" symbol="▤" active={activeTab === "notes"} onPress={() => setActiveTab("notes")} theme={theme} />
            <TabButton label="Задачи" symbol="✓" active={activeTab === "tasks"} onPress={() => setActiveTab("tasks")} theme={theme} />
            <TabButton label="Профиль" symbol="◉" active={activeTab === "profile"} onPress={() => setActiveTab("profile")} theme={theme} />
          </View>
        </View>
      ) : null}

      <Modal visible={Boolean(formType)} transparent animationType={Platform.OS === "android" ? "fade" : "slide"} statusBarTranslucent={false} hardwareAccelerated onRequestClose={closeForm}>
        <StatusBar barStyle={data.theme === "emerald" ? "light-content" : "dark-content"} backgroundColor={theme.background} animated={false} />
        <KeyboardAvoidingView style={styles.modalBackdrop} behavior={Platform.OS === "ios" ? "padding" : undefined}>
          <View style={[styles.modalCard, { backgroundColor: theme.background }]}>
            <View style={[styles.modalHandle, { backgroundColor: theme.line }]} />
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
                <Pressable key={item.id} onPress={() => linkRecords(linkPicker.sourceType, linkPicker.sourceId, linkPicker.targetType, item.id)} style={[styles.linkChoice, { borderColor: theme.line, backgroundColor: theme.surface }]}>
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
              <View style={styles.meetingCloseRow}>
              <ActionButton label="Закрыть" onPress={() => setSelectedMeeting(null)} theme={theme} secondary meetingClose />
            </View>
            </View>
          </View>
        </View>
      </Modal>

      {!hydrated ? (
        <View style={[styles.loadingOverlay, { backgroundColor: theme.background }]}>
          <BrandMark theme={theme} />
          <Text style={[styles.loadingText, { color: theme.ink }]}>Открываем MAVIKA…</Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  workspace: { flex: 1, flexDirection: "row" },
  mainScroll: { flex: 1 },
  tabletContent: { width: "100%", maxWidth: 1040, alignSelf: "center", paddingHorizontal: 30, paddingTop: 26 },
  inlineActions: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "flex-start", gap: 8, marginTop: 8 },
  inlineActionButton: { minHeight: 44, justifyContent: "center", paddingHorizontal: 4 },
  meetingActionGrid: { flexDirection: "row", alignItems: "stretch", width: "100%", gap: 10, marginTop: 8 },
  detailScroll: { flex: 1 },
  detailScrollContent: { paddingBottom: 8 },
  detailActions: { width: "100%", borderTopWidth: 1, paddingTop: 12, marginTop: 6 },
  meetingCloseRow: { width: "100%", marginTop: 12, paddingTop: 2 },
  calendarHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 14 },
  calendarArrow: { fontSize: 30, fontWeight: "700", paddingHorizontal: 12 },
  calendarGrid: { flexDirection: "row", flexWrap: "wrap" },
  calendarWeekday: { width: "14.2857%", textAlign: "center", fontSize: 10, fontWeight: "800", paddingVertical: 8 },
  calendarDay: { width: "14.2857%", minHeight: 44, alignItems: "center", justifyContent: "center", borderRadius: 10, marginBottom: 3 },
  calendarDayText: { fontSize: 12, fontWeight: "700" },
  calendarDot: { width: 5, height: 5, borderRadius: 3, marginTop: 2 },
  restoreInput: { minHeight: 180, maxHeight: 280 },
  sideNav: { width: 204, borderRightWidth: 1, paddingHorizontal: 14, paddingTop: 24, paddingBottom: 18 },
  sideNavCaption: { fontSize: 9, fontWeight: "900", letterSpacing: 1.2, marginHorizontal: 10, marginBottom: 12 },
  sideNavItem: { minHeight: 48, borderRadius: 12, paddingHorizontal: 12, flexDirection: "row", alignItems: "center", gap: 12, marginBottom: 5 },
  sideNavSymbol: { width: 22, textAlign: "center", fontSize: 18 },
  sideNavLabel: { fontSize: 13, fontWeight: "700" },
  sideNavBottom: { marginTop: "auto", paddingHorizontal: 8, paddingTop: 20 },
  sideNavHint: { fontSize: 10, lineHeight: 15 },
  sharedSpaceCard: { borderWidth: 1, borderRadius: 18, padding: 17, marginTop: 12, marginBottom: 8 },
  sharedSpaceTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10, marginBottom: 8 },
  futureBadge: { borderRadius: 20, paddingHorizontal: 9, paddingVertical: 5 },
  futureBadgeText: { fontSize: 8, fontWeight: "900", letterSpacing: 0.7 },
  header: { minHeight: 68, paddingHorizontal: 20, paddingTop: Platform.OS === "android" ? 8 : 0, paddingBottom: 8, flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderBottomWidth: 1 },
  headerBrand: { flexDirection: "row", alignItems: "center", gap: 10 },
  brandMark: { width: 42, height: 42, borderRadius: 15, alignItems: "center", justifyContent: "center", transform: [{ rotate: "-10deg" }] },
  brandMarkSmall: { width: 32, height: 32, borderRadius: 11 },
  brandFeather: { position: "absolute", width: 11, height: 29, borderRadius: 10, transform: [{ rotate: "24deg" }, { translateX: -5 }] },
  brandWing: { position: "absolute", width: 19, height: 11, borderRadius: 10, transform: [{ rotate: "-35deg" }, { translateX: 4 }, { translateY: 3 }] },
  brandEye: { position: "absolute", width: 4, height: 4, borderRadius: 3, top: 10, right: 9 },
  brandName: { fontSize: 15, fontWeight: "900", letterSpacing: 2 },
  brandCaption: { fontSize: 9, letterSpacing: 1, marginTop: 2 },
  demoBadge: { borderRadius: 20, paddingHorizontal: 11, paddingVertical: 6 },
  demoBadgeText: { fontSize: 9, fontWeight: "900", letterSpacing: 1.2 },
  content: { padding: 18, paddingBottom: 26, width: "100%", maxWidth: 760, alignSelf: "center" },
  hero: { borderRadius: 24, padding: 23, marginBottom: 28, overflow: "hidden" },
  heroBrandRow: { flexDirection: "row", alignItems: "center", gap: 10, marginBottom: 20 },
  heroBrandText: { gap: 2 },
  heroBrandName: { fontSize: 12, fontWeight: "900", letterSpacing: 2 },
  heroBrandCaption: { fontSize: 8, letterSpacing: 1.2 },
  heroTitle: { fontSize: 29, lineHeight: 35, fontWeight: "800", letterSpacing: -0.8, marginBottom: 12 },
  heroCopy: { fontSize: 13, lineHeight: 20, marginBottom: 20, maxWidth: 310 },
  heroDecoration: { position: "absolute", width: 160, height: 160, borderWidth: 1, borderColor: "#55BFAF55", borderRadius: 100, right: -78, top: -50 },
  actionButton: { minHeight: 46, borderRadius: 13, alignItems: "center", justifyContent: "center", paddingHorizontal: 16, marginBottom: 10 },
  actionButtonCompact: { minHeight: 40, alignSelf: "flex-start", marginTop: 10 },
  actionButtonGrid: { flex: 1, minWidth: 0, minHeight: 48, marginBottom: 0, paddingHorizontal: 8 },
  meetingCloseButton: { width: "100%", minHeight: 48, marginBottom: 0, marginTop: 0 },
  actionButtonText: { fontSize: 13, fontWeight: "800" },
  actionButtonTextGrid: { flexShrink: 1, textAlign: "center", fontSize: 12, lineHeight: 16 },
  pressed: { opacity: 0.75 },
  sectionHeading: { flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between", marginBottom: 14, marginTop: 8 },
  sectionHeadingText: { flex: 1 },
  eyebrow: { fontSize: 9, fontWeight: "900", letterSpacing: 1.3, marginBottom: 7 },
  sectionTitle: { fontSize: 22, fontWeight: "800", letterSpacing: -0.5 },
  textLink: { fontSize: 12, fontWeight: "800", paddingBottom: 2 },
  card: { borderWidth: 1, borderRadius: 17, padding: 16, marginBottom: 11 },
  cardTopline: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 12 },
  datePill: { borderRadius: 8, paddingHorizontal: 9, paddingVertical: 5 },
  datePillText: { fontSize: 10, fontWeight: "900" },
  cardTitle: { fontSize: 15, fontWeight: "800", marginBottom: 5 },
  cardMeta: { fontSize: 11, lineHeight: 17 },
  cardFooter: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", borderTopWidth: 1, marginTop: 13, paddingTop: 10 },
  pikaCard: { borderWidth: 1, borderRadius: 18, padding: 15, flexDirection: "row", gap: 13, marginTop: 12, marginBottom: 8 },
  pikaAvatar: { width: 48, height: 48, borderRadius: 16, alignItems: "center", justifyContent: "center" },
  pikaText: { flex: 1 },
  pikaTitle: { fontSize: 15, fontWeight: "900", marginBottom: 2 },
  pikaSubtitle: { fontSize: 8, fontWeight: "900", letterSpacing: 1.1, marginBottom: 7 },
  bodyCopy: { fontSize: 12, lineHeight: 18, marginBottom: 8 },
  pageSubtitle: { fontSize: 12, marginTop: -7, marginBottom: 17 },
  emptyCard: { borderWidth: 1, borderRadius: 17, padding: 18, marginTop: 8 },
  emptyTitle: { fontSize: 15, fontWeight: "800", marginBottom: 6 },
  smallMeta: { fontSize: 10, marginTop: 8 },
  taskCard: { borderWidth: 1, borderRadius: 15, padding: 15, flexDirection: "row", alignItems: "center", gap: 12, marginBottom: 10 },
  taskCheckTouch: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  taskCheck: { width: 22, height: 22, borderWidth: 1.5, borderRadius: 7, alignItems: "center", justifyContent: "center" },
  taskActionButton: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  taskCheckMark: { color: "#FFFFFF", fontSize: 13, fontWeight: "900" },
  taskText: { flex: 1 },
  doneText: { textDecorationLine: "line-through" },
  profileCard: { borderWidth: 1, borderRadius: 20, padding: 20, alignItems: "center", marginBottom: 22 },
  profileAvatar: { width: 68, height: 68, borderRadius: 23, alignItems: "center", justifyContent: "center", marginBottom: 12 },
  profileName: { fontSize: 17, fontWeight: "900", marginBottom: 4 },
  profileNameInput: { minWidth: 220, maxWidth: "100%", textAlign: "center", fontSize: 17, fontWeight: "900", borderBottomWidth: 1, paddingVertical: 6, marginBottom: 4 },
  notificationToggle: { borderWidth: 1, borderRadius: 13, padding: 13, marginTop: 6 },
  diagnosticRow: { borderTopWidth: 1, borderTopColor: "#73829633", paddingTop: 9, marginTop: 7 },
  diagnosticTitle: { fontSize: 11, fontWeight: "800", marginBottom: 3 },
  linkChoice: { borderWidth: 1, borderRadius: 12, padding: 13, marginBottom: 8 },
  localStatus: { flexDirection: "row", alignItems: "center", gap: 7, borderRadius: 20, paddingHorizontal: 11, paddingVertical: 7, marginTop: 14 },
  statusDot: { width: 7, height: 7, borderRadius: 4 },
  localStatusText: { fontSize: 10, fontWeight: "800" },
  settingsLabel: { fontSize: 9, fontWeight: "900", letterSpacing: 1.2, marginBottom: 8, marginTop: 3 },
  settingCard: { borderWidth: 1, borderRadius: 17, padding: 16, marginBottom: 12 },
  settingTitle: { fontSize: 14, fontWeight: "900", marginBottom: 6 },
  themeChoices: { flexDirection: "row", gap: 10, marginTop: 10 },
  themeChoice: { flex: 1, minHeight: 82, borderWidth: 2, borderRadius: 13, padding: 10, justifyContent: "space-between" },
  lightSwatch: { width: 28, height: 28, borderRadius: 9, backgroundColor: "#DDF2EB", borderWidth: 1, borderColor: "#087F79" },
  emeraldSwatch: { width: 28, height: 28, borderRadius: 9, backgroundColor: "#39C7A8", borderWidth: 1, borderColor: "#78E0C8" },
  themeChoiceText: { color: "#12313A", fontSize: 11, fontWeight: "800" },
  versionText: { textAlign: "center", fontSize: 9, marginTop: 8, marginBottom: 10 },
  tabBarDock: { paddingHorizontal: 12, paddingTop: 8, paddingBottom: Platform.OS === "android" ? 10 : 14 },
  tabBar: { minHeight: 70, borderWidth: 1, borderRadius: 23, flexDirection: "row", alignItems: "center", justifyContent: "space-between", padding: 4, elevation: 8, shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.12, shadowRadius: 12 },
  tabItem: { flex: 1, minWidth: 0, minHeight: 58, borderRadius: 17, alignItems: "center", justifyContent: "center", paddingHorizontal: 2, paddingVertical: 6, marginHorizontal: 1 },
  tabSymbol: { fontSize: 19, lineHeight: 23, marginBottom: 2 },
  tabLabel: { maxWidth: "100%", fontSize: 8.5, lineHeight: 11, fontWeight: "800", textAlign: "center" },
  footer: { paddingTop: 18, flexDirection: "row", justifyContent: "space-between" },
  footerText: { fontSize: 8 },
  modalBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.42)", justifyContent: "flex-end" },
  modalCard: { borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 22, paddingBottom: 28, maxHeight: "92%" },
  modalHandle: { width: 38, height: 4, borderRadius: 4, alignSelf: "center", marginBottom: 18 },
  modalTitle: { fontSize: 23, fontWeight: "900", marginBottom: 17 },
  inputLabel: { fontSize: 11, fontWeight: "800", marginBottom: 6 },
  input: { minHeight: 45, borderWidth: 1, borderRadius: 11, paddingHorizontal: 12, marginBottom: 12, fontSize: 13 },
  multilineInput: { minHeight: 82, paddingTop: 12, textAlignVertical: "top" },
  detailBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.46)", justifyContent: "center", alignItems: "center", padding: 12 },
  detailCard: { width: "100%", maxWidth: 540, maxHeight: "86%", borderRadius: 22, padding: 20, alignSelf: "center" },
  loadingOverlay: { ...StyleSheet.absoluteFillObject, alignItems: "center", justifyContent: "center", gap: 12 },
  loadingText: { fontSize: 12, fontWeight: "700" }
});
