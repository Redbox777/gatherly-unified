import { localDateKey, upcomingMeetings } from "./MavikaDomain";

export function createWidgetSnapshot(data, now = new Date()) {
  const today = localDateKey(now);
  const nextMeeting = upcomingMeetings(data.meetings || [], today, 30)[0] || null;
  const openTasks = (data.tasks || [])
    .filter(task => !task.done && !task.archived)
    .sort((a,b) => String(a.due || "9999-99-99").localeCompare(String(b.due || "9999-99-99")))
    .slice(0, 3)
    .map(task => ({ id: task.id, title: task.title, due: task.due || "Без срока" }));
  return {
    schemaVersion: 1,
    generatedAt: now.toISOString(),
    displayName: String(data.profile?.displayName || "Моё пространство").slice(0,40),
    nextMeeting: nextMeeting ? {
      id: nextMeeting.seriesId,
      title: nextMeeting.title,
      date: nextMeeting.date,
      time: nextMeeting.time || ""
    } : null,
    openTaskCount: (data.tasks || []).filter(task => !task.done && !task.archived).length,
    topTasks: openTasks
  };
}
