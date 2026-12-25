const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");

const source = fs.readFileSync(path.join(__dirname, "..", "App.js"), "utf8");

assert(source.includes('grid && styles.actionButtonGrid'), "Grid buttons must use a dedicated layout style.");
assert(source.includes('grid && styles.actionButtonTextGrid'), "Grid labels must use constrained text styling.");
assert(source.includes('actionButtonGrid: { flex: 1, minWidth: 0'), "Grid cells must share width and safely shrink.");
assert(source.includes('meetingActionGrid: { flexDirection: "row", alignItems: "stretch", width: "100%"'), "Action rows must occupy the modal width.");
assert(source.includes('detailCard: { width: "100%", maxWidth: 520, maxHeight: "86%"'), "Meeting details must be bounded by the viewport.");
assert(source.includes('<ScrollView\n              style={styles.detailScroll}'), "Long meeting details must scroll.");
assert(source.includes('detailActions: { width: "100%"'), "Actions must stay in a separate full-width footer.");
assert(source.includes("persistenceQueue.current = persistenceQueue.current"), "Encrypted writes must be serialized to prevent stale writes overwriting newer state.");

const start = source.indexOf('<Modal visible={Boolean(selectedMeeting)}');
const end = source.indexOf('</Modal>', start);
assert(start >= 0 && end > start, "Meeting details modal could not be located.");
const modal = source.slice(start, end);
assert.equal((modal.match(/grid\s*\/>/g) || []).length, 4, "The four secondary actions must occupy exactly four grid cells.");
for (const label of ["Связать заметку", "Связать задачу", "Изменить", "Удалить", "Закрыть"]) {
  assert(modal.includes('label="' + label + '"'), "Missing meeting action: " + label);
}
process.stdout.write("MAVIKA meeting modal layout smoke test passed.\n");
