import React from "react";
import { Platform, Pressable, Text, View } from "react-native";
import { BlurView } from "expo-blur";
import { House, Users, CalendarDays, NotebookText, ListChecks, UserRound, Plus, ArrowUpRight, ChevronLeft, ChevronRight, Check, Link2, Archive, Trash2, AlertTriangle, Clock3, MapPin, ArrowRight, MessageCircle, Folder, Layers, Briefcase, Search, Inbox, Send, UserPlus, Shield } from "lucide-react-native";
import { styles } from "../theme/MavikaStyles";

export function GlassSurface({ children, theme, style, intensity = 46 }) {
  const dark = theme.name === "Тёмная";
  return (
    <BlurView
      tint={dark ? "dark" : "light"}
      intensity={intensity}
      experimentalBlurMethod={Platform.OS === "android" ? "dimezisBlurView" : "none"}
      style={[styles.glassSurface, { backgroundColor: theme.glassSurface || theme.surface, borderColor: theme.glassBorder || theme.line }, style]}
    >
      <View pointerEvents="none" style={[styles.glassHighlight, { backgroundColor: theme.glassHighlight || theme.line }]} />
      {children}
    </BlurView>
  );
}

export function BrandMark({ theme, small = false }) {
  return (
    <View style={[styles.brandMark, { backgroundColor: theme.ink }, small && styles.brandMarkSmall]}>
      <View style={styles.brandFeather} />
      <View style={styles.brandWing} />
      <View style={styles.brandEye} />
    </View>
  );
}

const ICONS = Object.freeze({
  home: House,
  meetings: Users,
  calendar: CalendarDays,
  notes: NotebookText,
  tasks: ListChecks,
  profile: UserRound,
  plus: Plus,
  external: ArrowUpRight,
  previous: ChevronLeft,
  next: ChevronRight,
  check: Check,
  link: Link2,
  archive: Archive,
  delete: Trash2,
  warning: AlertTriangle,
  time: Clock3,
  location: MapPin,
  arrow: ArrowRight,
  friends: UserRound,
  messages: MessageCircle,
  groups: Users,
  sharedMeetings: CalendarDays,
  materials: Folder,
  collections: Layers,
  projects: Briefcase,
  search: Search,
  inbox: Inbox,
  send: Send,
  userPlus: UserPlus,
  shield: Shield
});

export function MavikaIcon({ name, size = 20, color, strokeWidth = 1.8 }) {
  const Icon = ICONS[name] || House;
  return <Icon size={size} color={color} strokeWidth={strokeWidth} />;
}

export function ActionButton({ label, onPress, theme, secondary = false, compact = false, grid = false, meetingClose = false, icon }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [
        styles.actionButton,
        { backgroundColor: secondary ? (theme.glassCard || theme.surface) : theme.primary, borderColor: secondary ? (theme.glassBorder || theme.line) : theme.primary, borderWidth: secondary ? 1 : 0 },
        compact && styles.actionButtonCompact,
        grid && styles.actionButtonGrid,
        meetingClose && styles.meetingCloseButton,
        pressed && styles.pressed
      ]}
    >
      {icon ? <MavikaIcon name={icon} size={17} color={secondary ? theme.ink : (theme.primaryText || "#FFFFFF")} /> : null}
      <Text style={[
        styles.actionButtonText,
        grid && styles.actionButtonTextGrid,
        { color: secondary ? theme.ink : (theme.primaryText || "#FFFFFF") }
      ]}>{label}</Text>
    </Pressable>
  );
}

export function SectionTitle({ eyebrow, title, theme, action, onAction }) {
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

export function formatMeetingDate(value) {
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
export function MeetingCard({ meeting, theme, onPress }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.card, { backgroundColor: theme.glassCard || theme.surface, borderColor: theme.glassBorder || theme.line, shadowColor: theme.shadow }, pressed && styles.pressed]}>
      <View style={styles.cardTopline}>
        <View style={[styles.datePill, { backgroundColor: theme.primarySoft }]}>
          <Text style={[styles.datePillText, { color: theme.primary }]}>{formatMeetingDate(meeting.date)}</Text>
        </View>
        <View style={styles.metaWithIcon}><MavikaIcon name="time" size={14} color={theme.muted} /><Text style={[styles.cardMeta, { color: theme.muted }]}>{meeting.time}</Text></View>
      </View>
      <Text style={[styles.cardTitle, { color: theme.ink }]}>{meeting.title}</Text>
      <View style={styles.metaWithIcon}><MavikaIcon name="location" size={14} color={theme.muted} /><Text style={[styles.cardMeta, { color: theme.muted }]}>{meeting.place}</Text></View>
      <View style={[styles.cardFooter, { borderTopColor: theme.line }]}>
        <Text style={[styles.cardMeta, { color: theme.muted }]}>{meeting.people} участника</Text>
        <View style={styles.metaWithIcon}><Text style={[styles.textLink, { color: theme.primary }]}>Подробнее</Text><MavikaIcon name="arrow" size={14} color={theme.primary} /></View>
      </View>
    </Pressable>
  );
}

export function EmptyState({ title, copy, theme, action, onAction }) {
  return (
    <View style={[styles.emptyCard, { backgroundColor: theme.glassCard || theme.surface, borderColor: theme.glassBorder || theme.line }]}>
      <Text style={[styles.emptyTitle, { color: theme.ink }]}>{title}</Text>
      <Text style={[styles.bodyCopy, { color: theme.muted }]}>{copy}</Text>
      {action ? <ActionButton label={action} onPress={onAction} theme={theme} compact /> : null}
    </View>
  );
}

export function SpaceSwitcher({ activeSpace, onChange, theme }) {
  const options = [
    { key: "personal", label: "Моё пространство", icon: "home" },
    { key: "shared", label: "Наше пространство", icon: "groups" }
  ];
  return (
    <GlassSurface theme={theme} style={styles.spaceSwitcher} intensity={34}>
      {options.map(option => {
        const active = activeSpace === option.key;
        return (
          <Pressable
            key={option.key}
            accessibilityRole="button"
            accessibilityLabel={option.label}
            accessibilityState={{ selected: active }}
            onPress={() => onChange(option.key)}
            style={[styles.spaceSwitchButton, active && { backgroundColor: theme.glassActive || theme.primarySoft, borderColor: theme.glassBorder || theme.line }]}
          >
            <MavikaIcon name={option.icon} size={17} color={active ? theme.primary : theme.muted} />
            <Text numberOfLines={1} style={[styles.spaceSwitchLabel, { color: active ? theme.primary : theme.muted }]}>{option.label}</Text>
          </Pressable>
        );
      })}
    </GlassSurface>
  );
}

export function TabButton({ label, icon, active, onPress, theme }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: active }}
      style={[styles.tabItem, active && { backgroundColor: theme.glassActive || theme.primarySoft, borderColor: theme.glassBorder || theme.line }]}
    >
      <MavikaIcon name={icon} size={20} color={active ? theme.primary : theme.muted} strokeWidth={1.8} />
      <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.tabLabel, { color: active ? theme.primary : theme.muted }]}>{label}</Text>
    </Pressable>
  );
}
