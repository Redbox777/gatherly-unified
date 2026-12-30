import React, { useMemo, useState } from "react";
import { Modal, Pressable, ScrollView, StatusBar, Text, TextInput, View } from "react-native";
import { ArrowLeft, ArrowRight, Bell, CalendarDays, Check, ChevronRight, Home, MessageCircle, MoreHorizontal, Paperclip, Search, Send, Settings2, ShieldCheck, Sparkles, Users, UserRound, Video, X } from "lucide-react-native";
import { MAVIKA_LIGHT_THEME, MAVIKA_DARK_THEME } from "../theme/MavikaDesignSystem";

const DEMO_CHATS = [
  { id: "alina", name: "Алина", initials: "А", preview: "Давай обсудим планы на выходные", time: "09:42", unread: 2, color: "#DCEFE8" },
  { id: "team", name: "Идеи и проекты", initials: "ИП", preview: "Новый вариант уже посмотрел?", time: "Вчера", unread: 0, color: "#E5EAF7" },
  { id: "alex", name: "Алексей", initials: "А", preview: "Отправил материалы", time: "Вт", unread: 0, color: "#F5EBDD" }
];
const INITIAL_MESSAGES = [
  { id: "m1", own: false, text: "Привет! Как продвигается проект?", time: "09:34" },
  { id: "m2", own: true, text: "Постепенно. Сейчас как раз обновляю интерфейс.", time: "09:36" },
  { id: "m3", own: false, text: "Здорово. Покажешь, когда будет готово?", time: "09:42" }
];
function IconButton({ icon: Icon, onPress, theme, label }) {
  return <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} hitSlop={8} style={{ width: 42, height: 42, borderRadius: 15, alignItems: "center", justifyContent: "center", backgroundColor: theme.surfaceSoft, borderWidth: 1, borderColor: theme.line }}><Icon size={18} color={theme.ink} strokeWidth={1.8} /></Pressable>;
}
function Card({ children, theme, style }) {
  return <View style={[{ backgroundColor: theme.surface, borderColor: theme.line, borderWidth: 1, borderRadius: 21, padding: 16 }, style]}>{children}</View>;
}
function Label({ children, theme }) {
  return <Text style={{ color: theme.primary, fontSize: 10, fontWeight: "800", letterSpacing: 1.25, marginBottom: 7 }}>{children}</Text>;
}
function Heading({ children, theme, sub }) {
  return <View style={{ marginBottom: 18 }}><Text style={{ color: theme.ink, fontSize: 27, fontWeight: "800", letterSpacing: -0.8 }}>{children}</Text>{sub ? <Text style={{ color: theme.muted, fontSize: 13, marginTop: 5 }}>{sub}</Text> : null}</View>;
}


const FEATURE_GROUPS = [
  { id: "people", title: "Люди и контакты", description: "Друзья, профили и приглашения", items: [
    ["friends", "Список друзей", "Все контакты MAVIKA, статусы и быстрые переходы."],
    ["add-friend", "Добавить друга", "Поиск по MAVIKA ID и безопасное подтверждение контакта."],
    ["invite", "Приглашения и QR", "Пригласительный код, QR-карточка и управление сроком действия."],
    ["contact", "Карточка контакта", "Профиль человека, общие пространства и способы связи."],
    ["requests", "Запросы в друзья", "Входящие и исходящие запросы, подтверждение и отклонение."],
    ["groups", "Группы контактов", "Личные списки людей и быстрый выбор участников."]
  ]},
  { id: "messaging", title: "Сообщения и связь", description: "Личные и групповые диалоги", items: [
    ["inbox", "Все диалоги", "Список чатов, фильтры, закреплённые и непрочитанные."],
    ["new-chat", "Новый диалог", "Выбор одного или нескольких контактов для начала общения."],
    ["group-chat", "Групповой чат", "Название, участники, роли и настройки группового диалога."],
    ["chat-info", "Информация о чате", "Участники, медиа, поиск и параметры уведомлений."],
    ["attachments", "Файлы и вложения", "Фото, документы, ссылки и общий архив переписки."],
    ["calls", "Звонки и встречи", "Экран подготовки аудио- или видеовстречи."],
    ["message-security", "Защита переписки", "Состояние защиты, устройства и понятные сведения о ключах."]
  ]},
  { id: "spaces", title: "Пространства", description: "Личное и совместное взаимодействие", items: [
    ["personal-space", "Моё пространство", "Личные планы, заметки, задачи и материалы."],
    ["shared-space", "Совместное пространство", "Общая рабочая область с участниками и модулями."],
    ["create-space", "Создать пространство", "Название, описание, тип и первоначальные настройки."],
    ["space-members", "Участники пространства", "Приглашения, роли и список участников."],
    ["space-access", "Права доступа", "Просмотр, редактирование, приглашения и управление."],
    ["space-activity", "История активности", "Кто и какие изменения внёс в совместное пространство."]
  ]},
  { id: "calendar", title: "Календарь и встречи", description: "Планирование личных и общих событий", items: [
    ["calendar-month", "Календарь — месяц", "Обзор месяца, события и быстрый переход к дате."],
    ["calendar-week", "Календарь — неделя", "Расписание по дням и временная сетка."],
    ["calendar-day", "Календарь — день", "Подробный план дня и свободные интервалы."],
    ["meeting-create", "Создать встречу", "Название, дата, время, место и участники."],
    ["meeting-detail", "Карточка встречи", "Описание, участники, заметки и связанные задачи."],
    ["meeting-reminders", "Напоминания о встречах", "Время уведомлений и правила повторения."]
  ]},
  { id: "work", title: "Задачи и проекты", description: "Личные дела и совместная работа", items: [
    ["tasks", "Список задач", "Сроки, приоритеты, статусы и фильтры."],
    ["task-create", "Создать задачу", "Название, описание, срок, исполнитель и связи."],
    ["task-detail", "Карточка задачи", "Подробности, чек-лист, комментарии и история."],
    ["projects", "Список проектов", "Проекты, прогресс и участники."],
    ["project-detail", "Карточка проекта", "Цели, этапы, задачи и материалы проекта."],
    ["project-board", "Доска проекта", "Колонки статусов и перемещение задач."],
    ["project-members", "Команда проекта", "Участники, роли и распределение ответственности."]
  ]},
  { id: "knowledge", title: "Заметки и материалы", description: "Личная база знаний и общие документы", items: [
    ["notes", "Список заметок", "Поиск, папки, теги и недавние записи."],
    ["note-editor", "Редактор заметки", "Текст, форматирование, вложения и автосохранение."],
    ["note-detail", "Просмотр заметки", "Содержание, автор, дата и связанные объекты."],
    ["files", "Файлы и документы", "Локальные материалы и файлы пространства."],
    ["links", "Связи между объектами", "Связать встречу, задачу, заметку и проект."]
  ]},
  { id: "discovery", title: "Поиск и уведомления", description: "Быстрая навигация по MAVIKA", items: [
    ["global-search", "Глобальный поиск", "Поиск по людям, чатам, встречам, задачам и заметкам."],
    ["notifications", "Центр уведомлений", "Единая лента событий с фильтрами и отметками прочтения."],
    ["notification-settings", "Настройки уведомлений", "Тихие часы, категории и настройки каждого пространства."]
  ]},
  { id: "assistant", title: "Помощник PIKA", description: "Будущий интеллектуальный слой MAVIKA", items: [
    ["pika-home", "Главный экран PIKA", "Помощник, быстрые действия и контекст текущего пространства."],
    ["pika-context", "Контекст и разрешения PIKA", "Выбор данных, к которым помощник может обращаться."]
  ]},
  { id: "account", title: "Аккаунт и безопасность", description: "Вход, восстановление и управление устройствами", items: [
    ["sign-in", "Вход в аккаунт", "Никнейм, пароль и безопасное управление сессией."],
    ["recovery", "Восстановление доступа", "Ключ восстановления и понятные шаги проверки."],
    ["sessions", "Активные сеансы", "Список устройств, завершение отдельных сеансов."],
    ["devices", "Мои устройства", "Подключение второго устройства и подтверждение переноса."],
    ["sync", "Синхронизация", "Состояние синхронизации личных и совместных данных."],
    ["privacy", "Приватность и доступ", "Контроль видимости профиля и данных."]
  ]},
  { id: "system", title: "Настройки и поддержка", description: "Персонализация, резервные копии и диагностика", items: [
    ["appearance", "Оформление", "Светлая и тёмная темы, плотность и размер текста."],
    ["backup", "Резервная копия", "Создание, проверка и восстановление локальной копии."],
    ["storage", "Хранилище", "Объём данных, вложения и управление локальными файлами."],
    ["diagnostics", "Диагностика", "Проверка локального состояния и экспорт журнала."],
    ["help", "Помощь и обратная связь", "Инструкции, ответы и отправка отчёта об ошибке."]
  ]}
];

export default function MavikaRedesignPreview({ visible, onClose, data, themeMode = "light" }) {
  const [page, setPage] = useState("home");
  const [chatId, setChatId] = useState(null);
  const [dark, setDark] = useState(themeMode === "emerald");
  const [draft, setDraft] = useState("");
  const [messages, setMessages] = useState(INITIAL_MESSAGES);
  const [space, setSpace] = useState("personal");
  const [selectedFeature, setSelectedFeature] = useState(null);
  const theme = dark ? MAVIKA_DARK_THEME : MAVIKA_LIGHT_THEME;
  const upcoming = useMemo(() => (data?.meetings || []).slice(0, 2), [data?.meetings]);
  const tasks = useMemo(() => (data?.tasks || []).slice(0, 3), [data?.tasks]);
  const profileName = data?.profile?.displayName || "Моё пространство";
  const activeChat = DEMO_CHATS.find(item => item.id === chatId);
  const allFeatures = FEATURE_GROUPS.flatMap(group => group.items.map(item => ({ id: item[0], title: item[1], description: item[2], group: group.title, groupId: group.id })));
  const activeFeature = allFeatures.find(item => item.id === selectedFeature);
  const close = () => { setPage("home"); setChatId(null); onClose?.(); };
  const sendDemo = () => {
    const value = draft.trim();
    if (!value) return;
    setMessages(current => [...current, { id: "m" + Date.now(), own: true, text: value, time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) }]);
    setDraft("");
  };
  const nav = [
    { id: "home", label: "Главная", Icon: Home },
    { id: "chats", label: "Чаты", Icon: MessageCircle },
    { id: "space", label: "Пространство", Icon: Users },
    { id: "profile", label: "Профиль", Icon: UserRound }
  ];
  const renderHome = () => <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 110, gap: 16 }} showsVerticalScrollIndicator={false}>
    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}><View><Label theme={theme}>ВАШЕ ПРОСТРАНСТВО</Label><Text style={{ color: theme.ink, fontSize: 24, fontWeight: "800" }}>Доброе утро</Text></View><IconButton icon={Bell} theme={theme} label="Уведомления" onPress={() => {}} /></View>
    <Pressable onPress={() => setPage("catalog")}><Card theme={theme} style={{ flexDirection: "row", alignItems: "center", gap: 13, paddingVertical: 15 }}><View style={{ width: 44, height: 44, borderRadius: 15, backgroundColor: theme.primarySoft, alignItems: "center", justifyContent: "center" }}><Sparkles size={20} color={theme.primary} /></View><View style={{ flex: 1 }}><Text style={{ color: theme.ink, fontSize: 14, fontWeight: "800" }}>Каталог возможностей MAVIKA</Text><Text style={{ color: theme.muted, fontSize: 11, marginTop: 4 }}>Все будущие разделы и функции · {allFeatures.length} экранов</Text></View><ChevronRight size={18} color={theme.muted} /></Card></Pressable>
    <View style={{ backgroundColor: theme.hero, borderRadius: 26, padding: 22, overflow: "hidden" }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 18 }}><Sparkles size={16} color="#72D4BE" /><Text style={{ color: "#A8D9CC", fontSize: 10, fontWeight: "800", letterSpacing: 1.3 }}>MAVIKA · YOUR SPACE</Text></View>
      <Text style={{ color: "#F5FAF8", fontSize: 26, lineHeight: 32, fontWeight: "800", letterSpacing: -0.5 }}>Всё важное —{"\n"}в одном месте.</Text>
      <Text style={{ color: "#C2D3D7", fontSize: 13, lineHeight: 20, marginTop: 10, maxWidth: 270 }}>Встречи, идеи, люди и планы. Собирай свою жизнь в удобном ритме.</Text>
      <View style={{ flexDirection: "row", gap: 9, marginTop: 20 }}>
        <View style={{ backgroundColor: "rgba(255,255,255,0.12)", borderRadius: 14, padding: 12, flex: 1 }}><Text style={{ color: "#BBD0D2", fontSize: 10 }}>Встречи</Text><Text style={{ color: "#FFFFFF", fontSize: 22, fontWeight: "800", marginTop: 3 }}>{data?.meetings?.length || 0}</Text></View>
        <View style={{ backgroundColor: "rgba(255,255,255,0.12)", borderRadius: 14, padding: 12, flex: 1 }}><Text style={{ color: "#BBD0D2", fontSize: 10 }}>Задачи</Text><Text style={{ color: "#FFFFFF", fontSize: 22, fontWeight: "800", marginTop: 3 }}>{data?.tasks?.filter(x => !x.done).length || 0}</Text></View>
      </View>
    </View>
    <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}><Text style={{ color: theme.ink, fontSize: 18, fontWeight: "800" }}>Ближайшие встречи</Text><Pressable onPress={() => setPage("space")}><Text style={{ color: theme.primary, fontSize: 12, fontWeight: "700" }}>Все  ›</Text></Pressable></View>
    {upcoming.length ? upcoming.map(item => <Card key={item.id} theme={theme} style={{ flexDirection: "row", alignItems: "center", gap: 13 }}>
      <View style={{ width: 48, height: 52, borderRadius: 15, backgroundColor: theme.primarySoft, alignItems: "center", justifyContent: "center" }}><CalendarDays size={20} color={theme.primary} /><Text style={{ color: theme.primary, fontSize: 9, fontWeight: "800", marginTop: 2 }}>{String(item.date || "").slice(8,10) || "—"}</Text></View>
      <View style={{ flex: 1 }}><Text style={{ color: theme.ink, fontSize: 14, fontWeight: "800" }}>{item.title}</Text><Text style={{ color: theme.muted, fontSize: 11, marginTop: 4 }}>{item.time || "Время не указано"} · {item.place || "Место не выбрано"}</Text></View><ChevronRight size={17} color={theme.muted} />
    </Card>) : <Card theme={theme}><Text style={{ color: theme.muted, fontSize: 13 }}>Здесь появятся ближайшие встречи.</Text></Card>}
    <Text style={{ color: theme.ink, fontSize: 18, fontWeight: "800" }}>На сегодня</Text>
    {tasks.map(item => <Card key={item.id} theme={theme} style={{ flexDirection: "row", alignItems: "center", gap: 11, paddingVertical: 13 }}><View style={{ width: 22, height: 22, borderRadius: 8, borderWidth: 1.5, borderColor: item.done ? theme.primary : theme.line, backgroundColor: item.done ? theme.primary : "transparent", alignItems: "center", justifyContent: "center" }}>{item.done ? <Check size={14} color="#FFFFFF" /> : null}</View><Text style={{ color: item.done ? theme.muted : theme.ink, textDecorationLine: item.done ? "line-through" : "none", fontSize: 13, fontWeight: "600", flex: 1 }}>{item.title}</Text><ChevronRight size={16} color={theme.muted} /></Card>)}
  </ScrollView>;
  const renderChats = () => <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 110, gap: 13 }} showsVerticalScrollIndicator={false}>
    <Heading theme={theme} sub="Личные диалоги и общение">Сообщения</Heading>
    <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 14, height: 48, borderRadius: 15, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.line }}><Search size={17} color={theme.muted} /><Text style={{ color: theme.muted, fontSize: 13 }}>Поиск по перепискам</Text></View>
    {DEMO_CHATS.map(item => <Pressable key={item.id} onPress={() => { setChatId(item.id); setPage("chat"); }}><Card theme={theme} style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
      <View style={{ width: 48, height: 48, borderRadius: 17, backgroundColor: dark ? theme.primarySoft : item.color, alignItems: "center", justifyContent: "center" }}><Text style={{ color: theme.primary, fontSize: 15, fontWeight: "800" }}>{item.initials}</Text></View>
      <View style={{ flex: 1, gap: 4 }}><Text style={{ color: theme.ink, fontSize: 14, fontWeight: "800" }}>{item.name}</Text><Text numberOfLines={1} style={{ color: theme.muted, fontSize: 12 }}>{item.preview}</Text></View>
      <View style={{ alignItems: "flex-end", gap: 7 }}><Text style={{ color: theme.muted, fontSize: 10 }}>{item.time}</Text>{item.unread ? <View style={{ minWidth: 19, height: 19, borderRadius: 10, backgroundColor: theme.primary, alignItems: "center", justifyContent: "center" }}><Text style={{ color: "#FFFFFF", fontSize: 10, fontWeight: "800" }}>{item.unread}</Text></View> : null}</View>
    </Card></Pressable>)}
    <Text style={{ color: theme.muted, fontSize: 11, lineHeight: 16 }}>Это демонстрационные переписки для оценки интерфейса. Они не отправляют сообщения реальным пользователям.</Text>
  </ScrollView>;
  const renderChat = () => <View style={{ flex: 1, paddingHorizontal: 16, paddingTop: 12, paddingBottom: 12 }}>
    <View style={{ flexDirection: "row", alignItems: "center", gap: 11, paddingBottom: 14, borderBottomWidth: 1, borderBottomColor: theme.line }}>
      <IconButton icon={ArrowLeft} theme={theme} label="Назад к чатам" onPress={() => setPage("chats")} />
      <View style={{ width: 42, height: 42, borderRadius: 15, backgroundColor: theme.primarySoft, alignItems: "center", justifyContent: "center" }}><Text style={{ color: theme.primary, fontWeight: "800" }}>{activeChat?.initials || "А"}</Text></View>
      <View style={{ flex: 1 }}><Text style={{ color: theme.ink, fontSize: 15, fontWeight: "800" }}>{activeChat?.name || "Диалог"}</Text><Text style={{ color: theme.primary, fontSize: 11 }}>в сети · макет</Text></View>
      <IconButton icon={Video} theme={theme} label="Видеовстреча (макет)" onPress={() => {}} /><IconButton icon={MoreHorizontal} theme={theme} label="Ещё (макет)" onPress={() => {}} />
    </View>
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ gap: 10, paddingVertical: 16 }} showsVerticalScrollIndicator>
      <Text style={{ color: theme.muted, fontSize: 10, textAlign: "center", marginBottom: 8 }}>СЕГОДНЯ</Text>
      {messages.map(item => <View key={item.id} style={{ alignSelf: item.own ? "flex-end" : "flex-start", maxWidth: "86%", padding: 13, borderRadius: 18, borderBottomRightRadius: item.own ? 6 : 18, borderBottomLeftRadius: item.own ? 18 : 6, backgroundColor: item.own ? theme.primarySoft : theme.surface, borderWidth: 1, borderColor: theme.line }}><Text style={{ color: theme.ink, fontSize: 14, lineHeight: 20 }}>{item.text}</Text><Text style={{ color: theme.muted, fontSize: 10, textAlign: "right", marginTop: 5 }}>{item.time} {item.own ? "✓✓" : ""}</Text></View>)}
    </ScrollView>
    <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 8, paddingTop: 10, borderTopWidth: 1, borderTopColor: theme.line }}>
      <IconButton icon={Paperclip} theme={theme} label="Вложение (макет)" onPress={() => {}} />
      <TextInput value={draft} onChangeText={setDraft} placeholder="Сообщение…" placeholderTextColor={theme.muted} multiline style={{ flex: 1, maxHeight: 100, minHeight: 46, paddingHorizontal: 14, paddingVertical: 12, color: theme.ink, backgroundColor: theme.surface, borderRadius: 16, borderWidth: 1, borderColor: theme.line }} />
      <Pressable onPress={sendDemo} style={{ width: 48, height: 48, borderRadius: 16, backgroundColor: theme.primary, alignItems: "center", justifyContent: "center" }}><Send size={18} color="#FFFFFF" /></Pressable>
    </View>
    <Text style={{ color: theme.muted, fontSize: 10, marginTop: 6, textAlign: "center" }}>Локальный предпросмотр · отправка только внутри макета</Text>
  </View>;
  const renderSpace = () => <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 110, gap: 16 }} showsVerticalScrollIndicator={false}>
    <Heading theme={theme} sub="Личное и совместное — отдельно, но рядом">Пространство</Heading>
    <View style={{ flexDirection: "row", backgroundColor: theme.surfaceSoft, borderRadius: 17, padding: 4, borderWidth: 1, borderColor: theme.line }}>
      {["personal", "shared"].map(key => <Pressable key={key} onPress={() => setSpace(key)} style={{ flex: 1, minHeight: 42, borderRadius: 13, alignItems: "center", justifyContent: "center", backgroundColor: space === key ? theme.surface : "transparent" }}><Text style={{ color: space === key ? theme.primary : theme.muted, fontWeight: "700", fontSize: 12 }}>{key === "personal" ? "Моё" : "Наше"}</Text></Pressable>)}
    </View>
    <Card theme={theme} style={{ padding: 20, backgroundColor: theme.hero, borderColor: theme.hero }}><Users size={24} color="#74D3BC" /><Text style={{ color: "#FFFFFF", fontSize: 21, fontWeight: "800", marginTop: 16 }}>{space === "personal" ? "Личное пространство" : "Совместное пространство"}</Text><Text style={{ color: "#C3D4D9", fontSize: 12, lineHeight: 19, marginTop: 8 }}>{space === "personal" ? "Твои заметки, планы и материалы. Доступны на этом устройстве." : "Общие встречи, проекты и договорённости с выбранными участниками."}</Text></Card>
    {(space === "personal" ? [{ Icon: CalendarDays, title: "Мои встречи", detail: "Личный календарь и планы" }, { Icon: Check, title: "Мои задачи", detail: "Приоритеты и напоминания" }, { Icon: MessageCircle, title: "Заметки", detail: "Мысли и идеи" }] : [{ Icon: Users, title: "Участники", detail: "Люди и уровни доступа" }, { Icon: CalendarDays, title: "Общие встречи", detail: "Время, место и участники" }, { Icon: ShieldCheck, title: "Права доступа", detail: "Кто видит и редактирует данные" }]).map(item => <Card key={item.title} theme={theme} style={{ flexDirection: "row", alignItems: "center", gap: 13 }}><View style={{ width: 44, height: 44, borderRadius: 15, backgroundColor: theme.primarySoft, alignItems: "center", justifyContent: "center" }}><item.Icon size={19} color={theme.primary} /></View><View style={{ flex: 1 }}><Text style={{ color: theme.ink, fontSize: 14, fontWeight: "800" }}>{item.title}</Text><Text style={{ color: theme.muted, fontSize: 11, marginTop: 4 }}>{item.detail}</Text></View><ChevronRight size={17} color={theme.muted} /></Card>)}
    <Text style={{ color: theme.muted, fontSize: 11, lineHeight: 16 }}>Экран показывает целевую структуру. Часть совместных модулей пока находится в планировании.</Text>
  </ScrollView>;

  const renderCatalog = () => <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 110, gap: 15 }} showsVerticalScrollIndicator={false}>
    <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}><IconButton icon={ArrowLeft} theme={theme} label="На главную" onPress={() => setPage("home")} /><View style={{ flex: 1 }}><Heading theme={theme} sub={allFeatures.length + " экранов и состояний интерфейса"}>Карта MAVIKA</Heading></View></View>
    <Card theme={theme} style={{ backgroundColor: theme.hero, borderColor: theme.hero }}><Text style={{ color: "#FFFFFF", fontSize: 17, fontWeight: "800" }}>От макета к работающим модулям</Text><Text style={{ color: "#C3D4D9", fontSize: 12, lineHeight: 18, marginTop: 7 }}>Каждый пункт открывает отдельный экран-предпросмотр. Пока это UI-каркас: реальные данные, API и действия будем подключать поэтапно.</Text></Card>
    {FEATURE_GROUPS.map(group => <Card key={group.id} theme={theme} style={{ gap: 10 }}>
      <View><Text style={{ color: theme.ink, fontSize: 16, fontWeight: "800" }}>{group.title}</Text><Text style={{ color: theme.muted, fontSize: 11, marginTop: 4 }}>{group.description}</Text></View>
      {group.items.map(item => <Pressable key={item[0]} onPress={() => { setSelectedFeature(item[0]); setPage("feature"); }} style={{ minHeight: 48, flexDirection: "row", alignItems: "center", gap: 10, borderTopWidth: 1, borderTopColor: theme.line, paddingTop: 9 }}>
        <View style={{ width: 28, height: 28, borderRadius: 10, backgroundColor: theme.primarySoft, alignItems: "center", justifyContent: "center" }}><Text style={{ color: theme.primary, fontSize: 10, fontWeight: "900" }}>M</Text></View>
        <View style={{ flex: 1 }}><Text style={{ color: theme.ink, fontSize: 13, fontWeight: "700" }}>{item[1]}</Text><Text style={{ color: theme.muted, fontSize: 10, marginTop: 2 }}>{item[2]}</Text></View>
        <ChevronRight size={16} color={theme.muted} />
      </Pressable>)}
    </Card>)}
  </ScrollView>;

  const renderFeatureMock = () => {
    const row = (title, detail, mark = "•") => <View key={title} style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 11, borderBottomWidth: 1, borderBottomColor: theme.line }}><View style={{ width: 34, height: 34, borderRadius: 12, backgroundColor: theme.primarySoft, alignItems: "center", justifyContent: "center" }}><Text style={{ color: theme.primary, fontWeight: "900" }}>{mark}</Text></View><View style={{ flex: 1 }}><Text style={{ color: theme.ink, fontSize: 13, fontWeight: "700" }}>{title}</Text><Text style={{ color: theme.muted, fontSize: 10, marginTop: 3 }}>{detail}</Text></View><ChevronRight size={15} color={theme.muted} /></View>;
    if (activeFeature?.groupId === "people") return <Card theme={theme}><Text style={{ color: theme.ink, fontSize: 15, fontWeight: "800" }}>Контакты</Text>{row("Алина", "Друг · недавно была в сети", "А")}{row("Алексей", "Друг · профиль доступен", "А")}{row("Новый контакт", "Добавление по MAVIKA ID", "+")}</Card>;
    if (activeFeature?.groupId === "messaging") return <Card theme={theme}><Text style={{ color: theme.ink, fontSize: 15, fontWeight: "800" }}>Предпросмотр переписки</Text>{row("Алина", "Давай обсудим планы на выходные", "А")}{row("Идеи и проекты", "Новый вариант уже посмотрел?", "И")}{row("Вложения", "Фото, документы и ссылки", "↗")}</Card>;
    if (activeFeature?.groupId === "spaces") return <Card theme={theme}><Text style={{ color: theme.ink, fontSize: 15, fontWeight: "800" }}>Структура пространства</Text>{row("Обзор", "Общая информация и активность", "⌂")}{row("Участники", "Люди и уровни доступа", "◎")}{row("Модули", "Встречи, задачи, заметки и файлы", "▦")}</Card>;
    if (activeFeature?.groupId === "calendar") return <Card theme={theme}><Text style={{ color: theme.ink, fontSize: 15, fontWeight: "800" }}>Расписание · неделя</Text><View style={{ flexDirection: "row", justifyContent: "space-between", marginTop: 14 }}>{["ПН","ВТ","СР","ЧТ","ПТ","СБ","ВС"].map((d,i)=><View key={d} style={{ alignItems: "center", gap: 7 }}><Text style={{ color: theme.muted, fontSize: 9 }}>{d}</Text><View style={{ width: 29, height: 34, borderRadius: 10, backgroundColor: i===2 ? theme.primary : theme.primarySoft, alignItems: "center", justifyContent: "center" }}><Text style={{ color: i===2 ? "#FFFFFF" : theme.primary, fontSize: 11, fontWeight: "800" }}>{12+i}</Text></View></View>)}</View>{row("10:30 · Планирование", "Переговорная · 3 участника", "◷")}{row("15:00 · Обсуждение", "Онлайн · 2 участника", "◷")}</Card>;
    if (activeFeature?.groupId === "work") return <Card theme={theme}><Text style={{ color: theme.ink, fontSize: 15, fontWeight: "800" }}>Мои задачи</Text>{["Подготовить план проекта","Обсудить макеты","Проверить список требований"].map((t,i)=><View key={t} style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: theme.line }}><View style={{ width: 21, height: 21, borderRadius: 7, borderWidth: 1.5, borderColor: theme.primary }} /><View style={{ flex: 1 }}><Text style={{ color: theme.ink, fontSize: 12, fontWeight: "700" }}>{t}</Text><Text style={{ color: theme.muted, fontSize: 10, marginTop: 3 }}>{["Сегодня · высокий приоритет","Завтра · обычный","На этой неделе · обычный"][i]}</Text></View></View>)}</Card>;
    if (activeFeature?.groupId === "knowledge") return <Card theme={theme}><Text style={{ color: theme.ink, fontSize: 15, fontWeight: "800" }}>Рабочая заметка</Text><View style={{ minHeight: 125, marginTop: 12, padding: 14, borderRadius: 14, backgroundColor: theme.surfaceSoft, borderWidth: 1, borderColor: theme.line }}><Text style={{ color: theme.ink, fontSize: 14, fontWeight: "800" }}>Новая идея</Text><Text style={{ color: theme.muted, fontSize: 12, lineHeight: 19, marginTop: 8 }}>Здесь будет текст заметки, ссылки на связанные встречи, задачи и материалы…</Text></View>{row("Связанные объекты", "Встреча · Проект · Задача", "↗")}</Card>;
    if (activeFeature?.groupId === "discovery") return <Card theme={theme}><View style={{ height: 44, borderRadius: 13, backgroundColor: theme.surfaceSoft, borderWidth: 1, borderColor: theme.line, justifyContent: "center", paddingHorizontal: 13 }}><Text style={{ color: theme.muted, fontSize: 12 }}>Поиск по всей MAVIKA…</Text></View>{row("Новое сообщение", "Алина · 2 минуты назад", "●")}{row("Встреча обновлена", "Команда · сегодня", "◷")}{row("Задача назначена", "Проект MAVIKA", "✓")}</Card>;
    if (activeFeature?.groupId === "assistant") return <Card theme={theme}><Text style={{ color: theme.ink, fontSize: 15, fontWeight: "800" }}>PIKA · помощник</Text><View style={{ alignSelf: "flex-start", maxWidth: "90%", backgroundColor: theme.surfaceSoft, borderRadius: 15, padding: 12, marginTop: 12 }}><Text style={{ color: theme.ink, fontSize: 12, lineHeight: 18 }}>Привет! Я помогу разобрать планы и найти нужную информацию в разрешённых разделах.</Text></View><View style={{ alignSelf: "flex-end", maxWidth: "85%", backgroundColor: theme.primarySoft, borderRadius: 15, padding: 12, marginTop: 9 }}><Text style={{ color: theme.ink, fontSize: 12 }}>Собери мои задачи на неделю.</Text></View><Text style={{ color: theme.muted, fontSize: 10, marginTop: 12 }}>Демонстрация интерфейса. AI-функции пока не подключены.</Text></Card>;
    if (activeFeature?.groupId === "account") return <Card theme={theme}><Text style={{ color: theme.ink, fontSize: 15, fontWeight: "800" }}>Безопасность аккаунта</Text>{row("Устройство", "Это устройство · активный сеанс", "▣")}{row("Восстановление", "Ключ восстановления хранится отдельно", "⌑")}{row("Синхронизация", "Настройка будет доступна после подключения", "↻")}</Card>;
    return <Card theme={theme}><Text style={{ color: theme.ink, fontSize: 15, fontWeight: "800" }}>Настройки MAVIKA</Text>{row("Внешний вид", "Светлая и тёмная темы", "◐")}{row("Резервная копия", "Создание и восстановление", "▤")}{row("Диагностика", "Состояние локального хранилища", "✓")}</Card>;
  };

  const renderFeature = () => <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 40, gap: 15 }} showsVerticalScrollIndicator={false}>
    <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}><IconButton icon={ArrowLeft} theme={theme} label="Назад к карте" onPress={() => setPage("catalog")} /><View style={{ flex: 1 }}><Text style={{ color: theme.muted, fontSize: 10, fontWeight: "800", letterSpacing: 1 }}>{activeFeature?.group || "РАЗДЕЛ"}</Text><Text style={{ color: theme.ink, fontSize: 23, fontWeight: "800", marginTop: 3 }}>{activeFeature?.title || "Экран"}</Text></View></View>
    <Card theme={theme} style={{ backgroundColor: theme.hero, borderColor: theme.hero, padding: 20 }}><Text style={{ color: "#A8D9CC", fontSize: 10, fontWeight: "900", letterSpacing: 1.2 }}>MAVIKA · UI PREVIEW</Text><Text style={{ color: "#FFFFFF", fontSize: 19, fontWeight: "800", marginTop: 10 }}>Продуманный экран, готовый к подключению</Text><Text style={{ color: "#C3D4D9", fontSize: 12, lineHeight: 19, marginTop: 8 }}>{activeFeature?.description || "Макет будущего раздела."}</Text><View style={{ alignSelf: "flex-start", marginTop: 14, backgroundColor: "rgba(255,255,255,0.13)", borderRadius: 20, paddingHorizontal: 11, paddingVertical: 7 }}><Text style={{ color: "#FFFFFF", fontSize: 10, fontWeight: "800" }}>МАКЕТ · НЕ ПОДКЛЮЧЕНО</Text></View></Card>
    {renderFeatureMock()}
    <View style={{ gap: 9 }}>
      <Text style={{ color: theme.ink, fontSize: 16, fontWeight: "800" }}>Структура раздела</Text>
      {["Основная информация и быстрые действия", "Список объектов и подробный просмотр", "Создание и редактирование", "Связи с другими разделами MAVIKA", "Состояния загрузки, пустого списка и ошибки"].map((label, index) => <Card key={label} theme={theme} style={{ flexDirection: "row", alignItems: "center", gap: 11, paddingVertical: 13 }}><View style={{ width: 27, height: 27, borderRadius: 9, backgroundColor: theme.primarySoft, alignItems: "center", justifyContent: "center" }}><Text style={{ color: theme.primary, fontSize: 11, fontWeight: "900" }}>{index + 1}</Text></View><Text style={{ color: theme.ink, fontSize: 12, fontWeight: "600", flex: 1 }}>{label}</Text><ChevronRight size={15} color={theme.muted} /></Card>)}
    </View>
    <Card theme={theme}><Text style={{ color: theme.ink, fontSize: 14, fontWeight: "800" }}>Как будет подключаться функция</Text><Text style={{ color: theme.muted, fontSize: 12, lineHeight: 19, marginTop: 7 }}>Сначала проверим требования и локальную модель данных, затем подключим логику, API и обработку ошибок. До этого экран остаётся демонстрационным и не меняет реальные данные.</Text></Card>
    <Pressable onPress={() => setPage("catalog")} style={{ minHeight: 48, borderRadius: 15, backgroundColor: theme.primary, alignItems: "center", justifyContent: "center" }}><Text style={{ color: "#FFFFFF", fontSize: 13, fontWeight: "800" }}>Вернуться ко всем функциям</Text></Pressable>
  </ScrollView>;

  const renderProfile = () => <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 110, gap: 16 }} showsVerticalScrollIndicator={false}>
    <Heading theme={theme} sub="Настройки и личные данные">Профиль</Heading>
    <Card theme={theme} style={{ alignItems: "center", paddingVertical: 25 }}><View style={{ width: 82, height: 82, borderRadius: 28, backgroundColor: theme.primarySoft, alignItems: "center", justifyContent: "center", marginBottom: 13 }}><UserRound size={34} color={theme.primary} /></View><Text style={{ color: theme.ink, fontSize: 19, fontWeight: "800" }}>{profileName}</Text><Text style={{ color: theme.muted, fontSize: 12, marginTop: 5 }}>MAVIKA ID · {data?.profile?.mavikaId || "LOCAL-0001"}</Text><View style={{ backgroundColor: theme.primarySoft, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 20, marginTop: 12 }}><Text style={{ color: theme.primary, fontSize: 10, fontWeight: "800" }}>ЛОКАЛЬНЫЙ ПРОФИЛЬ</Text></View></Card>
    <Card theme={theme}><View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}><Settings2 size={18} color={theme.primary} /><Text style={{ color: theme.ink, fontWeight: "800", fontSize: 14 }}>Внешний вид</Text></View><Text style={{ color: theme.muted, fontSize: 12, marginTop: 8, lineHeight: 18 }}>Переключай светлую и тёмную темы, чтобы оценить контраст и читаемость.</Text><View style={{ flexDirection: "row", gap: 9, marginTop: 14 }}><Pressable onPress={() => setDark(false)} style={{ flex: 1, padding: 12, borderRadius: 13, borderWidth: 1.5, borderColor: !dark ? theme.primary : theme.line, backgroundColor: "#F4F6F8" }}><Text style={{ color: "#183040", fontSize: 12, fontWeight: "700", textAlign: "center" }}>Светлая</Text></Pressable><Pressable onPress={() => setDark(true)} style={{ flex: 1, padding: 12, borderRadius: 13, borderWidth: 1.5, borderColor: dark ? theme.primary : theme.line, backgroundColor: "#102332" }}><Text style={{ color: "#FFFFFF", fontSize: 12, fontWeight: "700", textAlign: "center" }}>Тёмная</Text></Pressable></View></Card>
    <Card theme={theme}><View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}><ShieldCheck size={18} color={theme.primary} /><Text style={{ color: theme.ink, fontWeight: "800", fontSize: 14 }}>Приватность</Text></View><Text style={{ color: theme.muted, fontSize: 12, lineHeight: 18, marginTop: 8 }}>Настройки доступа и защиты будут собраны в одном понятном разделе.</Text></Card>
    <Pressable onPress={onClose} style={{ minHeight: 48, borderRadius: 15, borderWidth: 1, borderColor: theme.line, alignItems: "center", justifyContent: "center" }}><Text style={{ color: theme.ink, fontSize: 13, fontWeight: "700" }}>Закрыть предпросмотр</Text></Pressable>
  </ScrollView>;
  return <Modal visible={visible} animationType="slide" presentationStyle="fullScreen" onRequestClose={close}>
    <View style={{ flex: 1, backgroundColor: theme.background }}>
      <StatusBar barStyle={dark ? "light-content" : "dark-content"} backgroundColor={theme.background} />
      <View style={{ minHeight: 62, paddingHorizontal: 18, paddingTop: 7, paddingBottom: 8, flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderBottomWidth: 1, borderBottomColor: theme.line }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}><View style={{ width: 35, height: 35, borderRadius: 12, backgroundColor: theme.hero, alignItems: "center", justifyContent: "center" }}><Text style={{ color: "#FFFFFF", fontWeight: "900", fontSize: 15 }}>M</Text></View><View><Text style={{ color: theme.ink, fontSize: 14, fontWeight: "900", letterSpacing: 1.7 }}>MAVIKA</Text><Text style={{ color: theme.muted, fontSize: 9, letterSpacing: 1 }}>REDESIGN PREVIEW</Text></View></View>
        <View style={{ flexDirection: "row", gap: 8 }}><Pressable onPress={() => setDark(value => !value)} style={{ minHeight: 38, paddingHorizontal: 12, borderRadius: 13, backgroundColor: theme.surfaceSoft, justifyContent: "center" }}><Text style={{ color: theme.ink, fontSize: 11, fontWeight: "700" }}>{dark ? "Тёмная" : "Светлая"}</Text></Pressable><IconButton icon={X} theme={theme} label="Закрыть предпросмотр" onPress={close} /></View>
      </View>
      {page === "chat" ? renderChat() : page === "catalog" ? renderCatalog() : page === "feature" ? renderFeature() : page === "home" ? renderHome() : page === "chats" ? renderChats() : page === "space" ? renderSpace() : renderProfile()}
      {page !== "chat" && page !== "feature" && page !== "catalog" ? <View style={{ position: "absolute", bottom: 0, left: 0, right: 0, paddingHorizontal: 12, paddingTop: 8, paddingBottom: 12, backgroundColor: theme.background, borderTopWidth: 1, borderTopColor: theme.line, flexDirection: "row", justifyContent: "space-around" }}>
        {nav.map(item => <Pressable key={item.id} onPress={() => setPage(item.id)} style={{ minWidth: 64, alignItems: "center", gap: 4, paddingVertical: 5 }}><item.Icon size={19} color={page === item.id ? theme.primary : theme.muted} strokeWidth={page === item.id ? 2.4 : 1.7} /><Text style={{ color: page === item.id ? theme.primary : theme.muted, fontSize: 9, fontWeight: page === item.id ? "800" : "600" }}>{item.label}</Text></Pressable>)}
      </View> : null}
    </View>
  </Modal>;
}
