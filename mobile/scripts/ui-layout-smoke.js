const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");

const source = fs.readFileSync(path.join(__dirname, "..", "App.js"), "utf8") + "\n" + fs.readFileSync(path.join(__dirname, "..", "src", "components", "MavikaUI.js"), "utf8") + "\n" + fs.readFileSync(path.join(__dirname, "..", "src", "theme", "MavikaStyles.js"), "utf8");
const designSource = fs.readFileSync(path.join(__dirname, "..", "src", "theme", "MavikaDesignSystem.js"), "utf8");
const packageConfig = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "package.json"), "utf8"));

assert(source.includes('grid && styles.actionButtonGrid'), "Grid buttons must use a dedicated layout style.");
assert(source.includes('grid && styles.actionButtonTextGrid'), "Grid labels must use constrained text styling.");
assert(source.includes('actionButtonGrid: { flex: 1, minWidth: 0'), "Grid cells must share width and safely shrink.");
assert(source.includes('meetingActionGrid: { flexDirection: "row", alignItems: "stretch", width: "100%"'), "Action rows must occupy the modal width.");
assert(source.includes('detailCard: { width: "100%", maxWidth: 540, maxHeight: "86%"'), "Meeting details must be bounded by the viewport.");
assert(source.includes('<ScrollView\n              style={styles.detailScroll}'), "Long meeting details must scroll.");
assert(source.includes('detailActions: { width: "100%"'), "Actions must stay in a separate full-width footer.");
assert(source.includes('detailBackdropTap: { position: "absolute"'), "Meeting details must have a dedicated backdrop dismissal target.");
assert(source.includes('onPress={() => setSelectedMeeting(null)}'), "Tapping outside meeting details must close the modal.");
assert(!source.includes('label="Закрыть"'), "Meeting details must not include a separate close button.");
assert(source.includes('icon={icon}') && source.includes('lucide-react-native'), "Navigation must use a consistent vector icon library.");
assert(source.includes('calendarDay: { width: "14.2857%", minHeight: 44'), "Calendar days must occupy equal seven-column cells with adequate touch targets.");
assert(source.includes("people: Number(formPeople)"), "Meeting participant count must be editable and validated.");
assert(source.includes("function formatMeetingDate(value)"), "Meeting cards must safely format missing or invalid dates.");
assert(source.includes("taskCheckTouch: { width: 44, height: 44"), "Task checkboxes must have an accessible touch target.");
assert(source.includes("pendingSnapshot = useRef(null)"), "Persistence must retain a pending latest snapshot.");
assert(source.includes("persistenceRunning = useRef(false)"), "Persistence must allow only one active encrypted writer.");
assert(source.includes("pendingSnapshot.current = JSON.stringify") && source.includes("await saveLocalData("), "Rapid edits must coalesce before transactional SQLite persistence.");
assert(!source.includes("AsyncStorage.removeItem(LEGACY_STORAGE_KEY),\n          AsyncStorage.removeItem(OLDER_STORAGE_KEY)"), "Legacy keys must not be removed on every normal save.");

const start = source.indexOf('<Modal visible={Boolean(selectedMeeting)}');
const end = source.indexOf('</Modal>', start);
assert(start >= 0 && end > start, "Meeting details modal could not be located.");
const modal = source.slice(start, end);
assert.equal((modal.match(/grid\s*\/>/g) || []).length, 4, "The four secondary actions must occupy exactly four grid cells.");
for (const label of ["Связать заметку", "Связать задачу", "Изменить", "Удалить"]) {
  assert(modal.includes('label="' + label + '"'), "Missing meeting action: " + label);
}
process.stdout.write("MAVIKA meeting modal layout smoke test passed.\n");

assert(source.includes('tabBarDock: { position: "absolute", left: 0, right: 0, bottom: 0, zIndex: 20'), "Mobile navigation must float above the scroll content.");
assert(source.includes("mobileContent: { paddingBottom: 116 }") && source.includes("styles.mobileContent"), "Scrollable content must reserve space below the floating dock.");
assert(source.includes('tabBar: { minHeight: 72, borderWidth: 1, borderRadius: 25'), "Mobile navigation must use a raised glass capsule surface.");
assert(source.includes('elevation: 12, shadowOffset: { width: 0, height: 7 }'), "Mobile navigation must have a subtle elevation and shadow.");
assert(source.includes('active && { backgroundColor: theme.glassActive || theme.primarySoft'), "The active navigation destination must have a soft glass highlight.");
assert(source.includes('minHeight: 58, borderRadius: 18'), "Navigation destinations must have consistent touch areas.");
assert(source.includes('accessibilityState={{ selected: active }}'), "Navigation selection must be exposed to accessibility services.");
assert(source.includes('<View style={[styles.tabBarDock, { backgroundColor: "transparent" }]}'), "The floating navigation dock must allow content to show through for backdrop blur.");

assert(source.includes('isValidDateKey(formDate.trim())'), "Meeting and task forms must validate real calendar dates.");
assert(source.includes('isValidTime(formTime.trim())'), "Meeting forms must validate time values.");
assert(source.includes('removeRecordAndRelations(current, type, id)'), "Deleting a record must remove reverse references.");
assert(source.includes('animationType={Platform.OS === "android" ? "fade" : "slide"}'), "Android form modal must avoid the status-bar-sensitive slide transition.");
assert(source.includes('scheduleRecordReminder(item, "meeting")'), "Meeting reminders must be scheduled when enabled.");
assert(source.includes('scheduleRecordReminder(item, "task")'), "Task reminders must be scheduled when enabled.");

assert(source.includes('requestLocalNotificationPermission'), "Local notification permission flow must be available.");
const notificationSource = fs.readFileSync(path.join(__dirname, "..", "src", "services", "MavikaNotifications.js"), "utf8");
assert(notificationSource.includes('Notifications.scheduleNotificationAsync'), "Local reminders must use the OS scheduler.");
const portableSource = fs.readFileSync(path.join(__dirname, "..", "src", "security", "MavikaPortableBackup.js"), "utf8");
const attachmentSource = fs.readFileSync(path.join(__dirname, "..", "src", "security", "MavikaAttachments.js"), "utf8");
assert(portableSource.includes('PBKDF2-HMAC-SHA256'), "Portable backup must use a password KDF.");
assert(attachmentSource.includes('encryptPrivateText(base64)'), "File attachments must be encrypted before storage.");
assert(source.includes('pickEncryptedAttachments'), "Encrypted file attachments must be selectable.");
assert(source.includes('<StatusBar barStyle={data.theme === "emerald" ? "light-content" : "dark-content"} backgroundColor={theme.background} animated={false} />'), "The form modal must use an explicit theme-aware status bar style.");
assert(source.includes('animationType={Platform.OS === "android" ? "fade" : "slide"}'), "Android modal transition must remain fade-based.");
assert(source.includes('persistenceRetryCount.current <= 5'), "Persistence retry must be bounded.");
assert(source.includes('repeatRule: formRepeat'), "Recurring meeting rule must be persisted.");
assert(source.includes('renderCategoryFilters'), "Category filters must be rendered.");

assert(source.includes("useState(localDateKey())"), "New forms must default to the current local date, not a hard-coded date.");
assert(source.includes("formOriginalAttachmentIds"), "The form must track attachments already persisted on the record.");
assert(source.includes("closeForm(false)"), "Saving a form must retain newly attached encrypted files.");
assert(source.includes(".forEach(deleteEncryptedAttachment)"), "Canceling a form must remove newly picked orphaned encrypted files.");
assert(source.includes('appVersion: "0.4.0-build-18"'), "Diagnostics must report the current Build 18 version.");


assert(source.includes('const [activeSpace, setActiveSpace] = useState("personal")'), "MAVIKA must keep personal and shared spaces as distinct top-level contexts.");
assert(source.includes("<SpaceSwitcher activeSpace={activeSpace} onChange={setActiveSpace}"), "The user must be able to switch between personal and shared spaces.");
assert(source.includes("MAVIKA_SHARED_MODULES.map"), "The shared-space foundation must expose the agreed module structure.");
assert(source.includes("ничего не отправляется в сеть и не становится общим автоматически"), "The shared-space shell must not imply that offline data is already being shared.");
assert(source.includes('activeSpace === "personal" && !isTablet'), "Personal mobile navigation must not appear inside the shared-space shell.");

assert(source.includes('openLinkPicker("note", note.id, "meeting")'), "Notes must be linkable to meetings.");
assert(source.includes('openLinkPicker("note", note.id, "task")'), "Notes must be linkable to tasks.");
assert(source.includes('openLinkPicker("meeting", selectedMeeting.id, "note")'), "Meeting details must link back to notes.");
assert(source.includes('openLinkPicker("meeting", selectedMeeting.id, "task")'), "Meeting details must link back to tasks.");
assert(source.includes('openLinkPicker("task", task.id, "meeting")'), "Tasks must be linkable to meetings.");

assert(source.includes("const latestMeeting = data.meetings.find(item => item.id === selectedMeeting.id)"), "The meeting details panel must stay synchronized after relation changes.");
assert(source.includes("if (latestMeeting !== selectedMeeting) setSelectedMeeting(latestMeeting)"), "The selected meeting must refresh from the current local record.");

assert(source.includes("styles.screenToolbar") && source.includes("styles.searchInput"), "List screens must use the shared toolbar and search field.");
assert(source.includes("taskMainRow") && source.includes("taskActionsRow"), "Task cards must separate content from actions for narrow screens.");
assert(source.includes('accessibilityLabel="Поиск по встречам"') && source.includes('accessibilityLabel="Поиск по заметкам"') && source.includes('accessibilityLabel="Поиск по задачам"'), "Search inputs must have explicit accessibility labels.");
assert(source.includes("Build 18") && !source.includes("Build 14"), "The profile version must match the current build.");
process.stdout.write("MAVIKA Build 18 UI layout smoke test passed.\\n");

assert(source.includes('<ScrollView style={styles.formScroll}') && source.includes("styles.formScrollContent"), "Long forms must scroll inside the bounded modal on compact screens.");

assert(source.includes('shiftMonthDateKey(selectedCalendarDay, delta)'), "Calendar month navigation must preserve the selected day where possible.");
assert(source.includes('accessibilityLabel="Перейти к сегодняшней дате"'), "Calendar must expose a direct action to return to today.");
assert(source.includes('label="Добавить встречу"') && source.includes('label="Добавить задачу"'), "Calendar must provide quick creation actions for both record types.");
assert(source.includes('accessibilityLabel="Связать задачу с заметкой"'), "Tasks must support direct links to notes.");
assert(source.includes('searchQuery.trim().toLocaleLowerCase()'), "List search must ignore accidental leading and trailing spaces.");
assert(source.includes('const archived = Boolean(previousRecord?.archived)'), "Editing a record must preserve its archived state.");
assert(source.includes('cancelScheduledNotificationAsync(notificationId)'), "Editing records must cancel obsolete reminders before replacement.");
assert(source.includes('type === "task" && !item.done'), "Completed tasks must not receive new reminders when restored from archive.");
assert(source.includes('scheduleRecordReminder({ ...item, archived: false, notificationIds: [] }, type)'), "Restored meetings must be unarchived before reminder occurrences are calculated.");
assert(source.includes('if (!done && !task.archived && data.settings.notifications)'), "Archived tasks must not schedule reminders when their completion state changes.");
assert(source.includes("const saveFormLock = useRef(new Set())") || source.includes("const saveFormLock = useRef(false)"), "Form submission must be locked against duplicate taps.");
assert(source.includes("if (saveFormLock.current) return;"), "A second save must be ignored while the first save is running.");
process.stdout.write("MAVIKA Build 18 core module smoke tests passed.\\n");

assert(source.includes('<View style={[styles.calendarLegend, { borderTopColor: theme.line }]}'), "Calendar legend separators must respect the active theme.");


assert(source.includes('import { BlurView } from "expo-blur"'), "Glass surfaces must use the native Expo blur component.");
assert(source.includes('experimentalBlurMethod={Platform.OS === "android" ? "dimezisBlurView" : "none"}'), "Android glass must use the supported native blur path.");
assert(source.includes('<GlassSurface theme={theme} style={[styles.tabBar'), "The floating navigation must use the shared glass surface.");
assert(designSource.includes("glassSurface") && designSource.includes("glassCard") && designSource.includes("glassActive"), "Light and dark themes must define the shared glass material tokens.");
assert(packageConfig.dependencies["expo-blur"], "The native blur dependency must be pinned in the mobile package.");
const uiSource = fs.readFileSync(path.join(__dirname, "..", "src", "components", "MavikaUI.js"), "utf8");
const stylesSource = fs.readFileSync(path.join(__dirname, "..", "src", "theme", "MavikaStyles.js"), "utf8");
assert(uiSource.includes("export function MavikaButton"), "The Figma button family must be available as a reusable React Native component.");
for (const variant of ["primary", "secondary", "outline", "ghost", "destructive"]) {
  assert(uiSource.includes(variant + ":"), "Missing button variant: " + variant);
}
assert(uiSource.includes('size === "large" ? 48 : 44'), "Button sizes must map to the Figma medium/large component dimensions.");
assert(uiSource.includes("accessibilityState={{ disabled: isDisabled }}"), "Disabled button state must be exposed to accessibility services.");
assert(uiSource.includes('variant={secondary ? "secondary" : "primary"}'), "Existing ActionButton call sites must remain backward compatible.");
assert(uiSource.includes("const MEETING_STATUS = Object.freeze"), "Meeting card status variants must be explicit and reusable.");
for (const status of ["upcoming", "completed", "cancelled"]) {
  assert(uiSource.includes(status + ":"), "Missing meeting card status variant: " + status);
}
assert(uiSource.includes("statusConfig ?") && uiSource.includes("meetingStatusPill"), "Meeting card status must be optional and must not invent a status for existing records.");
assert(stylesSource.includes("meetingStatusPill:") && stylesSource.includes("meetingStatusText:"), "Meeting status chips must use shared responsive styles.");
process.stdout.write("MAVIKA Figma component integration smoke tests passed.\\n");
