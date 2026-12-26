import React from "react";
import { Pressable, Text, View } from "react-native";
import Svg, { Circle, Defs, LinearGradient, Path, Stop } from "react-native-svg";
import { styles } from "../theme/MavikaStyles";

export function BrandMark({ theme, small = false }) {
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

export function ActionButton({ label, onPress, theme, secondary = false, compact = false, grid = false, meetingClose = false }) {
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

export function EmptyState({ title, copy, theme, action, onAction }) {
  return (
    <View style={[styles.emptyCard, { backgroundColor: theme.surface, borderColor: theme.line }]}>
      <Text style={[styles.emptyTitle, { color: theme.ink }]}>{title}</Text>
      <Text style={[styles.bodyCopy, { color: theme.muted }]}>{copy}</Text>
      {action ? <ActionButton label={action} onPress={onAction} theme={theme} compact /> : null}
    </View>
  );
}

export function TabButton({ label, symbol, active, onPress, theme }) {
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

