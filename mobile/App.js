import React, { useMemo, useState } from "react";
import {
  Modal,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View
} from "react-native";

const COLORS = {
  ink: "#102A32",
  muted: "#718187",
  paper: "#F5F7F4",
  white: "#FFFFFF",
  line: "#E3EAE6",
  emerald: "#087F73",
  emeraldSoft: "#E1F2EC",
  ruby: "#A64A5B",
  gold: "#D8A85C"
};

const INITIAL_MEETINGS = [
  {
    id: "demo-1",
    title: "Прогулка в парке",
    date: "2026-12-27",
    time: "14:00",
    place: "Центральный парк",
    people: 3
  },
  {
    id: "demo-2",
    title: "Вечер настольных игр",
    date: "2026-12-29",
    time: "18:30",
    place: "У друзей",
    people: 5
  },
  {
    id: "demo-3",
    title: "Кофе и разговоры",
    date: "2027-01-03",
    time: "12:00",
    place: "Пока не выбрано",
    people: 2
  }
];

function ActionButton({ children, onPress, secondary = false }) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        styles.actionButton,
        secondary && styles.secondaryButton,
        pressed && styles.pressed
      ]}
    >
      <Text style={[styles.actionButtonText, secondary && styles.secondaryButtonText]}>
        {children}
      </Text>
    </Pressable>
  );
}

function MeetingCard({ meeting, onPress }) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.meetingCard, pressed && styles.pressed]}
    >
      <View style={styles.meetingTopline}>
        <View style={styles.datePill}>
          <Text style={styles.datePillText}>
            {meeting.date.slice(8, 10)}.{meeting.date.slice(5, 7)}
          </Text>
        </View>
        <Text style={styles.meetingTime}>{meeting.time}</Text>
      </View>
      <Text style={styles.meetingTitle}>{meeting.title}</Text>
      <Text style={styles.meetingPlace}>{meeting.place}</Text>
      <View style={styles.meetingFooter}>
        <Text style={styles.peopleText}>{meeting.people} участника</Text>
        <Text style={styles.openDetails}>Открыть ›</Text>
      </View>
    </Pressable>
  );
}

export default function App() {
  const [activeTab, setActiveTab] = useState("home");
  const [meetings, setMeetings] = useState(INITIAL_MEETINGS);
  const [selectedMeeting, setSelectedMeeting] = useState(null);
  const [createVisible, setCreateVisible] = useState(false);
  const [title, setTitle] = useState("");
  const [date, setDate] = useState("2027-01-05");
  const [time, setTime] = useState("12:00");

  const upcomingCount = useMemo(() => meetings.length, [meetings]);

  const createMeeting = () => {
    const cleanTitle = title.trim();
    if (!cleanTitle) return;
    const nextMeeting = {
      id: "local-" + Date.now(),
      title: cleanTitle,
      date,
      time,
      place: "Место не указано",
      people: 1
    };
    setMeetings(current => [nextMeeting, ...current]);
    setTitle("");
    setCreateVisible(false);
    setActiveTab("meetings");
  };

  const openMeetings = () => setActiveTab("meetings");

  return (
    <View style={styles.screen}>
      <StatusBar barStyle="dark-content" backgroundColor={COLORS.paper} />
      <View style={styles.header}>
        <View style={styles.brandRow}>
          <View style={styles.brandMark}><View style={styles.brandFeather} /></View>
          <Text style={styles.brand}>MAVIKA</Text>
        </View>
        <View style={styles.demoBadge}><Text style={styles.demoBadgeText}>ДЕМО</Text></View>
      </View>

      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        {activeTab === "home" ? (
          <>
            <View style={styles.hero}>
              <Text style={styles.eyebrow}>ВАШЕ ЛИЧНОЕ ПРОСТРАНСТВО</Text>
              <Text style={styles.heroTitle}>Встречи, планы{"\n"}и люди — в одном месте.</Text>
              <Text style={styles.heroCopy}>
                Спокойная среда для организации повседневной жизни и общения.
              </Text>
              <ActionButton onPress={() => setCreateVisible(true)}>＋ Создать встречу</ActionButton>
            </View>

            <View style={styles.sectionHeading}>
              <View>
                <Text style={styles.sectionEyebrow}>БЛИЖАЙШИЕ СОБЫТИЯ</Text>
                <Text style={styles.sectionTitle}>Ваши встречи</Text>
              </View>
              <Pressable onPress={openMeetings}><Text style={styles.textLink}>Все ›</Text></Pressable>
            </View>
            {meetings.slice(0, 2).map(meeting => (
              <MeetingCard key={meeting.id} meeting={meeting} onPress={() => setSelectedMeeting(meeting)} />
            ))}
            <View style={styles.infoCard}>
              <Text style={styles.infoTitle}>Ваше пространство начинается здесь</Text>
              <Text style={styles.infoCopy}>
                Сейчас приложение работает в локальном демонстрационном режиме. Вход и подключение аккаунта не требуются.
              </Text>
            </View>
          </>
        ) : activeTab === "meetings" ? (
          <>
            <Text style={styles.sectionEyebrow}>ВАШ РИТМ</Text>
            <Text style={styles.pageTitle}>Мои встречи</Text>
            <Text style={styles.pageSubtitle}>{upcomingCount} события в демо-пространстве</Text>
            <ActionButton onPress={() => setCreateVisible(true)}>＋ Новая встреча</ActionButton>
            {meetings.map(meeting => (
              <MeetingCard key={meeting.id} meeting={meeting} onPress={() => setSelectedMeeting(meeting)} />
            ))}
          </>
        ) : (
          <>
            <Text style={styles.sectionEyebrow}>ЛИЧНОЕ ПРОСТРАНСТВО</Text>
            <Text style={styles.pageTitle}>Заметки</Text>
            <View style={styles.infoCard}>
              <Text style={styles.infoTitle}>Заметки появятся здесь</Text>
              <Text style={styles.infoCopy}>Следующий этап перенесёт локальные заметки и хранение данных из PWA в мобильный клиент.</Text>
            </View>
          </>
        )}
      </ScrollView>

      <View style={styles.tabBar}>
        <TabButton label="Главная" active={activeTab === "home"} onPress={() => setActiveTab("home")} symbol="⌂" />
        <TabButton label="Встречи" active={activeTab === "meetings"} onPress={() => setActiveTab("meetings")} symbol="▦" />
        <TabButton label="Заметки" active={activeTab === "notes"} onPress={() => setActiveTab("notes")} symbol="▤" />
      </View>

      <Modal visible={createVisible} transparent animationType="slide" onRequestClose={() => setCreateVisible(false)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalHandle} />
            <Text style={styles.modalEyebrow}>НОВОЕ СОБЫТИЕ</Text>
            <Text style={styles.modalTitle}>Создать встречу</Text>
            <Text style={styles.inputLabel}>Название</Text>
            <TextInput value={title} onChangeText={setTitle} placeholder="Например, прогулка в парке" placeholderTextColor="#9AA8A6" style={styles.input} maxLength={120} />
            <Text style={styles.inputLabel}>Дата (ГГГГ-ММ-ДД)</Text>
            <TextInput value={date} onChangeText={setDate} style={styles.input} />
            <Text style={styles.inputLabel}>Время</Text>
            <TextInput value={time} onChangeText={setTime} style={styles.input} />
            <ActionButton onPress={createMeeting}>Сохранить встречу</ActionButton>
            <ActionButton secondary onPress={() => setCreateVisible(false)}>Отмена</ActionButton>
          </View>
        </View>
      </Modal>

      <Modal visible={Boolean(selectedMeeting)} transparent animationType="fade" onRequestClose={() => setSelectedMeeting(null)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalEyebrow}>ВАША ВСТРЕЧА</Text>
            <Text style={styles.modalTitle}>{selectedMeeting?.title}</Text>
            <Text style={styles.detailLine}>{selectedMeeting?.date} · {selectedMeeting?.time}</Text>
            <Text style={styles.detailLine}>{selectedMeeting?.place}</Text>
            <Text style={styles.detailLine}>{selectedMeeting?.people} участника</Text>
            <ActionButton secondary onPress={() => setSelectedMeeting(null)}>Закрыть</ActionButton>
          </View>
        </View>
      </Modal>
    </View>
  );
}

function TabButton({ label, active, onPress, symbol }) {
  return (
    <Pressable onPress={onPress} style={styles.tabItem} accessibilityRole="button" accessibilityState={{ selected: active }}>
      <Text style={[styles.tabSymbol, active && styles.tabActive]}>{symbol}</Text>
      <Text style={[styles.tabLabel, active && styles.tabActive]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: COLORS.paper },
  header: { height: 62, paddingHorizontal: 22, flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderBottomWidth: 1, borderBottomColor: COLORS.line, backgroundColor: COLORS.paper },
  brandRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  brandMark: { width: 27, height: 27, borderRadius: 9, backgroundColor: COLORS.ink, alignItems: "center", justifyContent: "center", transform: [{ rotate: "-12deg" }] },
  brandFeather: { width: 9, height: 18, borderRadius: 9, backgroundColor: "#39C7AE", transform: [{ rotate: "28deg" }] },
  brand: { color: COLORS.ink, fontSize: 17, fontWeight: "800", letterSpacing: 2.2 },
  demoBadge: { backgroundColor: COLORS.emeraldSoft, borderRadius: 20, paddingHorizontal: 11, paddingVertical: 6 },
  demoBadgeText: { color: COLORS.emerald, fontSize: 10, fontWeight: "800", letterSpacing: 1.2 },
  content: { padding: 22, paddingBottom: 34 },
  hero: { backgroundColor: COLORS.ink, borderRadius: 24, padding: 24, marginBottom: 30, overflow: "hidden" },
  eyebrow: { color: "#8AD9C6", fontSize: 10, fontWeight: "800", letterSpacing: 1.3, marginBottom: 15 },
  heroTitle: { color: COLORS.white, fontSize: 29, lineHeight: 35, fontWeight: "700", letterSpacing: -0.8 },
  heroCopy: { color: "#C1D2D0", fontSize: 14, lineHeight: 21, marginTop: 13, marginBottom: 22, maxWidth: 280 },
  actionButton: { backgroundColor: COLORS.emerald, minHeight: 48, borderRadius: 14, alignItems: "center", justifyContent: "center", paddingHorizontal: 18, marginBottom: 10 },
  actionButtonText: { color: COLORS.white, fontSize: 14, fontWeight: "700" },
  secondaryButton: { backgroundColor: COLORS.emeraldSoft },
  secondaryButtonText: { color: COLORS.emerald },
  pressed: { opacity: 0.78 },
  sectionHeading: { flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between", marginBottom: 15 },
  sectionEyebrow: { color: COLORS.emerald, fontSize: 10, fontWeight: "800", letterSpacing: 1.3, marginBottom: 7 },
  sectionTitle: { color: COLORS.ink, fontSize: 23, fontWeight: "750" },
  textLink: { color: COLORS.emerald, fontWeight: "700", paddingBottom: 4 },
  meetingCard: { backgroundColor: COLORS.white, borderWidth: 1, borderColor: COLORS.line, borderRadius: 18, padding: 17, marginBottom: 12 },
  meetingTopline: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 13 },
  datePill: { backgroundColor: COLORS.emeraldSoft, borderRadius: 8, paddingHorizontal: 9, paddingVertical: 5 },
  datePillText: { color: COLORS.emerald, fontSize: 11, fontWeight: "800" },
  meetingTime: { color: COLORS.muted, fontSize: 12, fontWeight: "600" },
  meetingTitle: { color: COLORS.ink, fontSize: 17, fontWeight: "700", marginBottom: 5 },
  meetingPlace: { color: COLORS.muted, fontSize: 13 },
  meetingFooter: { flexDirection: "row", justifyContent: "space-between", borderTopWidth: 1, borderTopColor: COLORS.line, marginTop: 14, paddingTop: 12 },
  peopleText: { color: COLORS.muted, fontSize: 11 },
  openDetails: { color: COLORS.emerald, fontSize: 11, fontWeight: "700" },
  infoCard: { backgroundColor: "#EAF0EB", borderRadius: 18, padding: 18, marginTop: 10 },
  infoTitle: { color: COLORS.ink, fontSize: 15, fontWeight: "700", marginBottom: 7 },
  infoCopy: { color: COLORS.muted, fontSize: 13, lineHeight: 19 },
  pageTitle: { color: COLORS.ink, fontSize: 28, fontWeight: "750", marginBottom: 7 },
  pageSubtitle: { color: COLORS.muted, fontSize: 13, marginBottom: 20 },
  tabBar: { minHeight: 70, backgroundColor: COLORS.white, borderTopWidth: 1, borderTopColor: COLORS.line, flexDirection: "row", justifyContent: "space-around", alignItems: "center", paddingBottom: 6 },
  tabItem: { alignItems: "center", justifyContent: "center", minWidth: 76, paddingVertical: 7 },
  tabSymbol: { color: "#9AA8A6", fontSize: 20, marginBottom: 2 },
  tabLabel: { color: "#9AA8A6", fontSize: 10, fontWeight: "600" },
  tabActive: { color: COLORS.emerald },
  modalBackdrop: { flex: 1, backgroundColor: "rgba(8, 28, 33, 0.48)", justifyContent: "flex-end" },
  modalCard: { backgroundColor: COLORS.paper, borderTopLeftRadius: 25, borderTopRightRadius: 25, padding: 24, paddingBottom: 30 },
  modalHandle: { width: 38, height: 4, backgroundColor: "#CFD8D2", borderRadius: 4, alignSelf: "center", marginBottom: 20 },
  modalEyebrow: { color: COLORS.emerald, fontSize: 10, fontWeight: "800", letterSpacing: 1.2, marginBottom: 8 },
  modalTitle: { color: COLORS.ink, fontSize: 24, fontWeight: "750", marginBottom: 19 },
  inputLabel: { color: COLORS.ink, fontSize: 12, fontWeight: "700", marginBottom: 7 },
  input: { minHeight: 48, backgroundColor: COLORS.white, borderColor: COLORS.line, borderWidth: 1, borderRadius: 12, paddingHorizontal: 13, color: COLORS.ink, marginBottom: 14, fontSize: 14 },
  detailLine: { color: COLORS.muted, fontSize: 14, marginBottom: 10 }
});
