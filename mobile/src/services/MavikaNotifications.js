import { Platform } from "react-native";
import * as Notifications from "expo-notifications";
import { isValidTime, localDateKey, upcomingMeetings } from "../domain/MavikaDomain";

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldPlaySound: true,
    shouldSetBadge: false,
    shouldShowBanner: true,
    shouldShowList: true
  })
});

export async function requestLocalNotificationPermission() {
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

export async function scheduleRecordReminder(record, type) {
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
