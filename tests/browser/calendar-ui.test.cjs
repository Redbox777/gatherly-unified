"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");

class MockElement {
  constructor(tagName) {
    this.tagName = tagName;
    this.children = [];
    this.attributes = {};
    this.listeners = {};
    this.textContent = "";
    this.className = "";
    this.classList = {
      add: (...names) => {
        const current = new Set(this.className.split(" ").filter(Boolean));
        names.forEach(name => current.add(name));
        this.className = [...current].join(" ");
      }
    };
  }

  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = [...children]; }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  addEventListener(name, callback) { this.listeners[name] = callback; }
  click() { this.listeners.click?.(); }
}

const findAll = (root, className) => {
  const found = [];
  const visit = node => {
    if (node.className.split(" ").includes(className)) found.push(node);
    node.children.forEach(visit);
  };
  visit(root);
  return found;
};

const loadCalendar = () => {
  const source = fs.readFileSync(
    path.join(__dirname, "../../app/interfaces/web/static/calendar-ui.js"),
    "utf8"
  );
  const document = { createElement: tag => new MockElement(tag), addEventListener() {} };
  const window = {};
  class FixedDate extends Date {
    constructor(...args) {
      super(...(args.length ? args : ["2026-12-28T12:00:00"]));
    }
  }
  vm.runInNewContext(source, { window, document, Date: FixedDate, Intl, Map, Set });
  return window.GatherlyCalendarUI;
};

test("calendar renders a Monday-first month grid and opens the selected meeting", () => {
  const Calendar = loadCalendar();
  const container = new MockElement("section");
  const opened = [];
  const calendar = Calendar.create({
    container,
    formatTime: () => "10:30",
    onOpenEvent: id => opened.push(id)
  });
  calendar.render([
    { id: "event-1", title: "Тестовая встреча", starts_at: "2026-12-28T10:30:00" }
  ]);

  assert.equal(findAll(container, "calendar-weekday").length, 7);
  assert.equal(findAll(container, "calendar-day").length, 42);
  assert.equal(findAll(container, "calendar-event").length, 1);
  assert.equal(findAll(container, "calendar-event-time")[0].textContent, "10:30");
  findAll(container, "calendar-event-open")[0].click();
  assert.deepEqual(opened, ["event-1"]);
});

test("calendar keeps the selected day aligned when navigating months", () => {
  const Calendar = loadCalendar();
  const container = new MockElement("section");
  const calendar = Calendar.create({ container, formatTime: () => "" });
  calendar.render([]);

  const next = findAll(container, "calendar-control-button").find(item => item.textContent === "›");
  next.click();

  const heading = findAll(container, "calendar-selected")[0].children[0].textContent;
  assert.match(heading, /28/);
  assert.match(findAll(container, "calendar-month-title")[0].textContent, /2027/);
});


test("calendar switches to the month of an adjacent-day selection", () => {
  const Calendar = loadCalendar();
  const container = new MockElement("section");
  const calendar = Calendar.create({ container, formatTime: () => "" });
  calendar.render([]);
  const adjacentDay = findAll(container, "calendar-day").find(day =>
    day.className.includes("outside-month") && day.textContent === "30"
  );
  adjacentDay.click();
  assert.match(findAll(container, "calendar-month-title")[0].textContent, /ноябрь 2026/);
  assert.match(findAll(container, "calendar-selected")[0].children[0].textContent, /30/);
});
