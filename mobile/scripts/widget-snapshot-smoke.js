const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const source = fs.readFileSync(path.join(__dirname, "../src/domain/MavikaWidgetSnapshot.js"), "utf8");
assert(source.includes("schemaVersion: 1"));
assert(source.includes("upcomingMeetings"));
assert(source.includes("openTaskCount"));
assert(source.includes("topTasks"));
process.stdout.write("MAVIKA widget snapshot contract tests passed.\\n");
