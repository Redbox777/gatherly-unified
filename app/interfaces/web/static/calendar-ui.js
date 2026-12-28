(() => {
  const pad = value => String(value).padStart(2, "0");
  const dateKey = date => date.getFullYear() + "-" + pad(date.getMonth() + 1) + "-" + pad(date.getDate());
  const parseDate = value => {
    if (typeof value !== "string" || !value) return null;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  };
  const create = ({ container, formatTime, onOpenEvent }) => {
    if (!container) return { render: () => {} };
    let events = [];
    const now = new Date();
    let visibleMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    let selectedDate = dateKey(now);
    const button = (label, className, action, ariaLabel) => {
      const element = document.createElement("button");
      element.type = "button";
      element.className = className;
      element.textContent = label;
      if (ariaLabel) element.setAttribute("aria-label", ariaLabel);
      element.addEventListener("click", action);
      return element;
    };
    const render = nextEvents => {
      events = Array.isArray(nextEvents) ? nextEvents.filter(item => item && typeof item.id === "string") : [];
      draw();
    };
    const draw = () => {
      container.replaceChildren();
      const toolbar = document.createElement("div");
      toolbar.className = "calendar-toolbar";
      const title = document.createElement("h3");
      title.className = "calendar-month-title";
      title.textContent = new Intl.DateTimeFormat("ru-RU", { month: "long", year: "numeric" }).format(visibleMonth);
      const controls = document.createElement("div");
      controls.className = "calendar-controls";
      controls.append(
        button("Сегодня", "calendar-control-button calendar-today", () => {
          const today = new Date();
          visibleMonth = new Date(today.getFullYear(), today.getMonth(), 1);
          selectedDate = dateKey(today);
          draw();
        }),
        button("‹", "calendar-control-button", () => {
          const day = Number(selectedDate.slice(-2)) || 1;
          visibleMonth = new Date(visibleMonth.getFullYear(), visibleMonth.getMonth() - 1, 1);
          const lastDay = new Date(visibleMonth.getFullYear(), visibleMonth.getMonth() + 1, 0).getDate();
          selectedDate = dateKey(new Date(visibleMonth.getFullYear(), visibleMonth.getMonth(), Math.min(day, lastDay)));
          draw();
        }, "Предыдущий месяц"),
        button("›", "calendar-control-button", () => {
          const day = Number(selectedDate.slice(-2)) || 1;
          visibleMonth = new Date(visibleMonth.getFullYear(), visibleMonth.getMonth() + 1, 1);
          const lastDay = new Date(visibleMonth.getFullYear(), visibleMonth.getMonth() + 1, 0).getDate();
          selectedDate = dateKey(new Date(visibleMonth.getFullYear(), visibleMonth.getMonth(), Math.min(day, lastDay)));
          draw();
        }, "Следующий месяц")
      );
      toolbar.append(title, controls);
      container.append(toolbar);
      const grid = document.createElement("div");
      grid.className = "calendar-grid";
      grid.setAttribute("role", "group");
      grid.setAttribute("aria-label", "Дни месяца");
      ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"].forEach(label => {
        const weekday = document.createElement("span");
        weekday.className = "calendar-weekday";
        weekday.textContent = label;
        grid.append(weekday);
      });
      const first = new Date(visibleMonth.getFullYear(), visibleMonth.getMonth(), 1);
      const offset = (first.getDay() + 6) % 7;
      const start = new Date(first.getFullYear(), first.getMonth(), 1 - offset);
      const eventsByDate = new Map();
      events.forEach(event => {
        const date = parseDate(event.starts_at);
        if (!date) return;
        const key = dateKey(date);
        if (!eventsByDate.has(key)) eventsByDate.set(key, []);
        eventsByDate.get(key).push(event);
      });
      for (let index = 0; index < 42; index += 1) {
        const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + index);
        const key = dateKey(date);
        const dayEvents = eventsByDate.get(key) || [];
        const day = button(String(date.getDate()), "calendar-day", () => {
          selectedDate = key;
          if (date.getMonth() !== visibleMonth.getMonth() || date.getFullYear() !== visibleMonth.getFullYear()) {
            visibleMonth = new Date(date.getFullYear(), date.getMonth(), 1);
          }
          draw();
        });
        if (date.getMonth() !== visibleMonth.getMonth()) day.classList.add("outside-month");
        if (key === selectedDate) day.classList.add("selected");
        if (key === dateKey(new Date())) day.classList.add("today");
        if (dayEvents.length) {
          day.classList.add("has-events");
          day.setAttribute("aria-label", date.getDate() + ", событий: " + dayEvents.length);
        } else day.setAttribute("aria-label", String(date.getDate()));
        day.setAttribute("aria-pressed", key === selectedDate ? "true" : "false");
        grid.append(day);
      }
      container.append(grid);
      const selected = document.createElement("div");
      selected.className = "calendar-selected";
      const selectedHeading = document.createElement("h3");
      const selectedDateObject = parseDate(selectedDate + "T12:00:00");
      selectedHeading.textContent = selectedDateObject
        ? new Intl.DateTimeFormat("ru-RU", { weekday: "long", day: "numeric", month: "long" }).format(selectedDateObject)
        : selectedDate;
      selected.append(selectedHeading);
      const selectedEvents = (eventsByDate.get(selectedDate) || []).slice().sort((a, b) =>
        (parseDate(a.starts_at)?.getTime() ?? 0) - (parseDate(b.starts_at)?.getTime() ?? 0)
      );
      if (!selectedEvents.length) {
        const empty = document.createElement("p");
        empty.className = "calendar-empty";
        empty.textContent = "На этот день встреч пока нет.";
        selected.append(empty);
      } else {
        const list = document.createElement("div");
        list.className = "calendar-event-list";
        selectedEvents.forEach(event => {
          const item = document.createElement("article");
          item.className = "calendar-event";
          const time = document.createElement("time");
          time.className = "calendar-event-time";
          time.textContent = formatTime?.(event.starts_at) || "Время не указано";
          const details = document.createElement("div");
          details.className = "calendar-event-details";
          const name = document.createElement("strong");
          name.textContent = event.title || "Без названия";
          const meta = document.createElement("span");
          meta.textContent = "Встреча";
          details.append(name, meta);
          const open = button("Подробнее", "calendar-event-open", () => onOpenEvent?.(event.id));
          item.append(time, details, open);
          list.append(item);
        });
        selected.append(list);
      }
      container.append(selected);
      const unscheduled = events.filter(event => !parseDate(event.starts_at));
      if (unscheduled.length) {
        const note = document.createElement("p");
        note.className = "calendar-unscheduled";
        note.textContent = "Без назначенной даты: " + unscheduled.length;
        container.append(note);
      }
    };
    return { render };
  };
  window.GatherlyCalendarUI = { create };
  document.addEventListener("DOMContentLoaded", () => {
    document.getElementById("profile-account-settings")?.addEventListener("click", () => {
      document.getElementById("account-settings-open")?.click();
    });
    document.getElementById("profile-notifications")?.addEventListener("click", () => {
      document.getElementById("notification-toggle")?.click();
    });
    const updateNavigation = () => {
      const hash = window.location.hash || "#overview";
      document.querySelectorAll(".nav-list .nav-link, .mobile-bottom-nav .mobile-nav-link").forEach(link => {
        const active = link.getAttribute("href") === hash;
        link.classList.toggle("active", active);
        if (active) link.setAttribute("aria-current", "page");
        else link.removeAttribute("aria-current");
      });
    };
    window.addEventListener("hashchange", updateNavigation);
    updateNavigation();
  });
})();