"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");

class FakeElement {
  constructor(tagName = "div") {
    this.tagName = tagName.toUpperCase();
    this.children = [];
    this.listeners = new Map();
    this.attributes = new Map();
    this.value = "";
    this.textContent = "";
    this.className = "";
    this.hidden = false;
    this.disabled = false;
    this.checked = false;
    this.selected = false;
  }

  addEventListener(name, callback) {
    this.listeners.set(name, callback);
  }

  async dispatch(name, event = {}) {
    return this.listeners.get(name)?.(event);
  }

  append(...nodes) {
    this.children.push(...nodes);
  }

  replaceChildren(...nodes) {
    this.children = [...nodes];
  }

  setAttribute(name, value) {
    this.attributes.set(name, value);
  }

  focus() {}

  reset() {}

  get selectedOptions() {
    return this.children.filter(option => option.selected);
  }
}

const elementIds = [
  "personal-notes-list", "personal-notes-count", "personal-notes-more",
  "personal-note-form", "personal-note-title", "personal-note-body",
  "personal-note-date", "personal-note-save", "personal-note-cancel",
  "personal-note-status", "personal-tasks-list", "personal-tasks-count",
  "personal-tasks-more", "personal-task-form", "personal-task-title",
  "personal-task-description", "personal-task-due-on", "personal-task-priority",
  "personal-task-tags", "personal-task-checklist", "personal-task-dependencies",
  "personal-task-completed", "personal-task-save", "personal-task-cancel",
  "personal-task-status"
];

const makeHarness = () => {
  const elements = new Map(elementIds.map(id => [id, new FakeElement()]));
  const document = {
    getElementById: id => elements.get(id) || null,
    createElement: tagName => new FakeElement(tagName)
  };
  const window = { confirm: () => true };
  const source = fs.readFileSync(
    path.join(__dirname, "../../app/interfaces/web/static/personal-tools-ui.js"),
    "utf8"
  );
  vm.runInNewContext(source, { window, document, URLSearchParams });
  return { elements, ui: window.GatherlyPersonalToolsUI };
};

test("personal tools create notes and tasks, render checklist and localized priority", async () => {
  const { elements, ui } = makeHarness();
  const notes = [];
  const tasks = [];
  const calls = [];
  const api = async (url, options = {}) => {
    calls.push({ url, options });
    const method = options.method || "GET";
    if (url.startsWith("/personal-notes?")) return { items: notes, next_cursor: null };
    if (url === "/personal-notes" && method === "POST") {
      const payload = JSON.parse(options.body);
      const note = { ...payload, id: "note-1", version: 1 };
      notes.push(note);
      return note;
    }
    if (url.startsWith("/personal-tasks?")) {
      return {
        items: tasks,
        next_cursor: url.includes("cursor=") ? null : "next-page"
      };
    }
    if (url === "/personal-tasks" && method === "POST") {
      const payload = JSON.parse(options.body);
      const task = {
        ...payload,
        id: "task-1",
        version: 1,
        checklist: payload.checklist.map((item, index) => ({
          ...item,
          id: "item-" + index
        }))
      };
      tasks.push(task);
      return task;
    }
    if (url === "/personal-tasks/task-1" && method === "PATCH") {
      const payload = JSON.parse(options.body);
      Object.assign(tasks[0], payload, { version: tasks[0].version + 1 });
      tasks[0].checklist = payload.checklist.map((item, index) => ({
        ...item,
        id: "updated-item-" + index
      }));
      return tasks[0];
    }
    throw new Error("Unexpected API call: " + method + " " + url);
  };

  const dashboard = ui.create({ api });
  await dashboard.loadAll();

  elements.get("personal-note-title").value = "Workshop idea";
  elements.get("personal-note-body").value = "Build an oak box";
  elements.get("personal-note-date").value = "2026-12-28";
  await elements.get("personal-note-form").dispatch("submit", {
    preventDefault() {}
  });

  assert.equal(notes.length, 1);
  assert.equal(notes[0].title, "Workshop idea");
  assert.equal(notes[0].note_date, "2026-12-28");
  assert.equal(elements.get("personal-notes-list").children.length, 1);

  elements.get("personal-task-title").value = "Prepare prototype";
  elements.get("personal-task-description").value = "Wood and glass";
  elements.get("personal-task-due-on").value = "2026-12-29";
  elements.get("personal-task-priority").value = "high";
  elements.get("personal-task-tags").value = "Workshop, Focus";
  elements.get("personal-task-checklist").value = "Buy wood\nCheck glass";
  await elements.get("personal-task-form").dispatch("submit", {
    preventDefault() {}
  });

  assert.equal(tasks.length, 1);
  assert.equal(JSON.stringify(tasks[0].tags), JSON.stringify(["Workshop", "Focus"]));
  assert.equal(JSON.stringify(tasks[0].checklist.map(item => item.title)), JSON.stringify(["Buy wood", "Check glass"]));
  const taskCard = elements.get("personal-tasks-list").children[0];
  const taskMain = taskCard.children[1];
  const meta = taskMain.children.find(child => child.className === "task-meta");
  assert.equal(meta.children[1].textContent, "Приоритет: Высокий");

  const checklist = taskMain.children.find(child => child.className === "personal-task-checklist-list");
  const firstItemCheckbox = checklist.children[0].children[0];
  firstItemCheckbox.checked = true;
  await firstItemCheckbox.dispatch("change");

  const update = calls.find(call =>
    call.url === "/personal-tasks/task-1" && call.options.method === "PATCH"
  );
  assert.ok(update);
  assert.equal(JSON.parse(update.options.body).checklist[0].completed, true);
  assert.equal(tasks[0].checklist[0].completed, true);
});

test("personal task pagination ignores duplicate in-flight load-more actions", async () => {
  const { elements, ui } = makeHarness();
  let resolvePage;
  let nextPageRequests = 0;
  const api = async url => {
    if (url.startsWith("/personal-notes?")) return { items: [], next_cursor: null };
    if (url.startsWith("/personal-tasks?") && url.includes("cursor=")) {
      nextPageRequests += 1;
      return new Promise(resolve => { resolvePage = resolve; });
    }
    if (url.startsWith("/personal-tasks?")) return { items: [], next_cursor: "next-page" };
    throw new Error("Unexpected API call: " + url);
  };

  const dashboard = ui.create({ api });
  await dashboard.loadAll();
  const button = elements.get("personal-tasks-more");
  const first = button.dispatch("click");
  const second = button.dispatch("click");
  assert.equal(nextPageRequests, 1);

  resolvePage({ items: [], next_cursor: null });
  await Promise.all([first, second]);
  assert.equal(button.hidden, true);
  assert.equal(button.disabled, false);
});

test("editing duplicate checklist titles preserves each item's completion state", async () => {
  const { elements, ui } = makeHarness();
  const tasks = [];
  let lastUpdate = null;
  const api = async (url, options = {}) => {
    const method = options.method || "GET";
    if (url.startsWith("/personal-notes?")) return { items: [], next_cursor: null };
    if (url.startsWith("/personal-tasks?")) return { items: tasks, next_cursor: null };
    if (url === "/personal-tasks" && method === "POST") {
      const payload = JSON.parse(options.body);
      const task = {
        ...payload,
        id: "duplicate-checklist-task",
        version: 1,
        checklist: payload.checklist.map((item, index) => ({
          ...item,
          id: "item-" + index
        }))
      };
      tasks.push(task);
      return task;
    }
    if (url === "/personal-tasks/duplicate-checklist-task" && method === "PATCH") {
      lastUpdate = JSON.parse(options.body);
      Object.assign(tasks[0], lastUpdate, { version: tasks[0].version + 1 });
      tasks[0].checklist = lastUpdate.checklist.map((item, index) => ({
        ...item,
        id: "updated-item-" + index
      }));
      return tasks[0];
    }
    throw new Error("Unexpected API call: " + method + " " + url);
  };

  const dashboard = ui.create({ api });
  await dashboard.loadAll();
  elements.get("personal-task-title").value = "Repeated steps";
  elements.get("personal-task-checklist").value = "Repeat\nRepeat";
  await elements.get("personal-task-form").dispatch("submit", { preventDefault() {} });

  let card = elements.get("personal-tasks-list").children[0];
  let checklist = card.children[1].children.find(
    child => child.className === "personal-task-checklist-list"
  );
  const secondDuplicate = checklist.children[1].children[0];
  assert.equal(secondDuplicate.attributes.get("aria-label"), "Пункт 2: Repeat");
  secondDuplicate.checked = true;
  await secondDuplicate.dispatch("change");
  assert.deepEqual(
    tasks[0].checklist.map(item => item.completed),
    [false, true]
  );

  card = elements.get("personal-tasks-list").children[0];
  await card.children[2].children[0].dispatch("click");
  await elements.get("personal-task-form").dispatch("submit", { preventDefault() {} });

  assert.deepEqual(
    lastUpdate.checklist.map(item => item.completed),
    [false, true]
  );
});

test("task updates trigger a refresh after an in-flight pagination request", async () => {
  const { elements, ui } = makeHarness();
  const serverTask = {
    id: "task-race",
    title: "Race condition",
    description: "",
    due_on: null,
    completed: false,
    priority: "normal",
    tags: [],
    checklist: [],
    depends_on_ids: [],
    version: 1
  };
  let resolveNextPage;
  let nextPageStarted = false;
  const api = async (url, options = {}) => {
    const method = options.method || "GET";
    if (url.startsWith("/personal-notes?")) {
      return { items: [], next_cursor: null };
    }
    if (url.startsWith("/personal-tasks?") && url.includes("cursor=")) {
      nextPageStarted = true;
      return new Promise(resolve => { resolveNextPage = resolve; });
    }
    if (url.startsWith("/personal-tasks?")) {
      return { items: [{ ...serverTask }], next_cursor: "next-page" };
    }
    if (url === "/personal-tasks/task-race" && method === "PATCH") {
      Object.assign(serverTask, JSON.parse(options.body), { version: 2 });
      return { ...serverTask };
    }
    throw new Error("Unexpected API call: " + url);
  };

  const dashboard = ui.create({ api });
  await dashboard.loadAll();

  const pagination = elements.get("personal-tasks-more").dispatch("click");
  assert.equal(nextPageStarted, true);

  const taskCheckbox = elements.get("personal-tasks-list").children[0].children[0];
  taskCheckbox.checked = true;
  await taskCheckbox.dispatch("change");
  assert.equal(serverTask.completed, true);

  resolveNextPage({ items: [], next_cursor: null });
  await pagination;
  await new Promise(resolve => setImmediate(resolve));

  const refreshedCheckbox = elements.get("personal-tasks-list").children[0].children[0];
  assert.equal(refreshedCheckbox.checked, true);
  assert.equal(refreshedCheckbox.disabled, false);
});

