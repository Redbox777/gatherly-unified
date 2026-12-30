const fs = require("node:fs");
const vm = require("node:vm");
const assert = require("node:assert/strict");
const source = fs.readFileSync(require("node:path").join(__dirname, "../src/domain/MavikaDomain.js"), "utf8");
const executable = source.replace(/^export /gm, "") + "\nmodule.exports = { localDateKey, isValidDateKey, isValidTime, shiftMonthDateKey, removeRecordAndRelations, normalizeData, searchRecords, upcomingMeetings, meetingOccursOnDate, validateDataIntegrity };";
const sandbox = { module: { exports: {} }, exports: {}, Date, Set, Array, String, Number, Error };
vm.runInNewContext(executable, sandbox);
const { localDateKey, isValidDateKey, isValidTime, shiftMonthDateKey, removeRecordAndRelations, normalizeData, searchRecords, upcomingMeetings, meetingOccursOnDate, validateDataIntegrity } = sandbox.module.exports;
assert.equal(isValidDateKey("2024-02-29"), true);
assert.equal(isValidDateKey("2025-02-29"), false);
assert.equal(isValidTime("23:59"), true);
assert.equal(isValidTime("24:00"), false);
assert.equal(localDateKey(new Date(2026, 11, 26)), "2026-12-26");
assert.equal(shiftMonthDateKey("2026-01-31", 1), "2026-02-28");
assert.equal(shiftMonthDateKey("2024-01-31", 1), "2024-02-29");
assert.equal(shiftMonthDateKey("2026-03-31", -1), "2026-02-28");
assert.equal(shiftMonthDateKey("2026-12-31", 1), "2027-01-31");
assert.equal(shiftMonthDateKey("invalid", 1), localDateKey());
const sample = { meetings:[{id:"m1",title:"Meet",relatedIds:["n1","t1"]}], notes:[{id:"n1",title:"Idea",body:"Secret idea",relatedIds:["m1"]}], tasks:[{id:"t1",title:"Task",relatedIds:["m1"]}] };
const deleted = removeRecordAndRelations(sample,"meeting","m1");
assert.equal(deleted.meetings.length,0);
assert.deepEqual(Array.from(deleted.notes[0].relatedIds),[]);
assert.deepEqual(Array.from(deleted.tasks[0].relatedIds),[]);
assert.equal(sample.meetings.length,1);
assert.equal(searchRecords(sample,"secret").length,1);
assert.deepEqual(Array.from(upcomingMeetings([{id:"a",date:"2026-12-27"},{id:"b",date:"2026-12-25"}],"2026-12-26").map(x=>x.id)),["a"]);
assert.equal(validateDataIntegrity(sample).asymmetric,0);
assert.throws(()=>normalizeData({meetings:[],notes:[],tasks:[{id:"x",title:"A"},{id:"x",title:"B"}]},{profile:{},settings:{}}));
assert.equal(normalizeData(sample,{version:2,theme:"light",profile:{},settings:{}}).tasks[0].archived,false);
process.stdout.write("MAVIKA domain regression tests passed.\\n");

assert.equal(meetingOccursOnDate({id:"r",date:"2026-01-31",repeatRule:"monthly"},"2026-02-28"),true);
assert.equal(meetingOccursOnDate({id:"archived",date:"2026-12-27",archived:true},"2026-12-27"),false);
assert.equal(meetingOccursOnDate({id:"daily",date:"2026-12-25",repeatRule:"daily"},"2026-12-27"),true);
assert.equal(meetingOccursOnDate({id:"weekly",date:"2026-12-21",repeatRule:"weekly"},"2026-12-28"),true);
assert.equal(meetingOccursOnDate({id:"r",date:"2026-01-31",repeatRule:"monthly"},"2026-03-30"),false);
assert.equal(upcomingMeetings([{id:"r",title:"Monthly",date:"2026-01-31",repeatRule:"monthly"}],"2026-02-01",30)[0].date,"2026-02-28");

const asymmetric = normalizeData({
  meetings:[{id:"m2",title:"Meeting",relatedIds:["n2"]}],
  notes:[{id:"n2",title:"Note",relatedIds:[]}],
  tasks:[]
},{version:2,theme:"light",profile:{displayName:"Demo"},settings:{}});
assert(asymmetric.notes[0].relatedIds.includes("m2"), "Restore must repair reverse links.");
assert.equal(validateDataIntegrity(asymmetric).asymmetric,0);

const legacyDates = normalizeData({
  meetings:[{id:"legacy-meeting",title:"Legacy",date:"date not parsed",time:"later"}],
  notes:[],
  tasks:[{id:"legacy-task",title:"Legacy task",due:"tomorrow"}]
},{version:2,theme:"light",profile:{displayName:"Demo"},settings:{}});
assert.equal(legacyDates.meetings[0].date,"date not parsed", "Build 10 local records must retain their original text during migration.");
assert.equal(legacyDates.tasks[0].due,"tomorrow", "Build 10 task due text must survive migration.");
const importedLegacyDates = normalizeData({
  meetings:[{id:"import-meeting",title:"Imported",date:"not-a-date",time:"later"}],
  notes:[],tasks:[]
},{version:2,theme:"light",profile:{displayName:"Demo"},settings:{}},{forRestore:true});
assert.equal(importedLegacyDates.meetings[0].date,"not-a-date", "Older backup date text must remain importable.");
