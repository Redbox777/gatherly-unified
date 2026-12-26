const assert = require("node:assert/strict");
const {
  localDateKey, isValidDateKey, isValidTime, removeRecordAndRelations,
  normalizeData, searchRecords, upcomingMeetings, validateDataIntegrity
} = require("../src/domain/MavikaDomain");

assert.equal(isValidDateKey("2024-02-29"), true);
assert.equal(isValidDateKey("2025-02-29"), false);
assert.equal(isValidTime("23:59"), true);
assert.equal(isValidTime("24:00"), false);
assert.match(localDateKey(new Date(2026, 11, 26)), /^2026-12-26$/);

const sample = {
  meetings: [{ id: "m1", title: "Meet", relatedIds: ["n1"] }],
  notes: [{ id: "n1", title: "Idea", body: "Secret idea", relatedIds: ["m1"] }],
  tasks: [{ id: "t1", title: "Task", relatedIds: ["m1"] }]
};
const deleted = removeRecordAndRelations(sample, "meeting", "m1");
assert.equal(deleted.meetings.length, 0);
assert.deepEqual(deleted.notes[0].relatedIds, []);
assert.deepEqual(deleted.tasks[0].relatedIds, []);
assert.deepEqual(sample.meetings.length, 1, "Removal must not mutate previous state");
assert.equal(searchRecords(sample, "secret").length, 1);
assert.deepEqual(upcomingMeetings([{id:"a",date:"2026-12-27"},{id:"b",date:"2026-12-25"}], "2026-12-26").map(x=>x.id), ["a"]);
assert.equal(validateDataIntegrity(sample).asymmetric, 0);
assert.throws(() => normalizeData({ meetings: [], notes: [], tasks: [{id:"x",title:"A"},{id:"x",title:"B"}] }, {profile:{},settings:{}}));
const normalized = normalizeData(sample, {version:2,theme:"light",profile:{},settings:{}});
assert.equal(normalized.tasks[0].archived, false);
process.stdout.write("MAVIKA domain regression tests passed.\n");
