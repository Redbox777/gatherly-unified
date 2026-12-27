const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");

const root = path.join(__dirname, "..");
const field = fs.readFileSync(path.join(root, "src", "components", "MavikaField.js"), "utf8");
const tokens = fs.readFileSync(path.join(root, "src", "theme", "MavikaDesignSystem.js"), "utf8");

assert(field.includes("export function MavikaField"), "The isolated field component must be exported.");
for (const kind of ["text", "search", "multiline", "date", "time"]) {
  assert(field.includes('kind === "' + kind + '"') || field.includes("kind = \"" + kind + "\""), "Missing field kind contract: " + kind);
}
assert(field.includes("value={value == null ? \"\" : String(value)}"), "Fields must be controlled and handle nullish values.");
assert(field.includes("onChangeText={onChangeText}"), "Field edits must be emitted through the controlled callback.");
assert(field.includes("accessibilityState={{ disabled: isDisabled }}"), "Disabled state must be exposed to accessibility services.");
assert(field.includes("accessibilityInvalid={hasError}"), "Validation state must be exposed to accessibility services.");
assert(field.includes("theme.danger") && field.includes("theme.primary"), "Error and focus states must use semantic theme tokens.");
assert(field.includes("MAVIKA_DESIGN.control.minHeight"), "Single-line fields must use the shared control height token.");
assert(field.includes("MAVIKA_DESIGN.radius.control"), "Field radius must use the shared radius token.");
assert(field.includes("Date/time are text-entry fields only"), "Date/time fields must not imply a native picker is implemented.");
assert(tokens.includes("control: { minHeight: 44"), "The shared minimum control height token must remain available.");

process.stdout.write("MAVIKA field component contract smoke test passed.\\n");
