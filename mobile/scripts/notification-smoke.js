const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");

const service = fs.readFileSync(path.join(__dirname, "..", "src", "services", "MavikaNotifications.js"), "utf8");
const app = fs.readFileSync(path.join(__dirname, "..", "App.js"), "utf8");

assert(service.includes("export async function requestLocalNotificationPermission"), "Notification permission flow must be exported by the service.");
assert(service.includes("export async function scheduleRecordReminder"), "Reminder scheduling must be exported by the service.");
assert(service.includes("Notifications.setNotificationChannelAsync"), "Android must use a dedicated local reminder channel.");
assert(service.includes("Notifications.scheduleNotificationAsync"), "Reminders must be scheduled through the OS notification API.");
assert(service.includes("upcomingMeetings([record], localDateKey(), 366)"), "Recurring meeting reminders must use upcoming local occurrences.");
assert(service.includes("SchedulableTriggerInputTypes.DATE"), "Reminders must use date-based local triggers.");
assert(app.includes('from "./src/services/MavikaNotifications"'), "App must consume the extracted notification service.");
assert(!app.includes("async function scheduleRecordReminder"), "Reminder scheduling must not remain duplicated inside App.js.");

process.stdout.write("MAVIKA notification service smoke tests passed.\n");
