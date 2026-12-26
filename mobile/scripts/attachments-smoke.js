const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const source = fs.readFileSync(path.join(__dirname, "../src/security/MavikaAttachments.js"), "utf8");
assert(source.includes("encryptPrivateText(base64)"), "Attachments must be encrypted before local persistence.");
assert(source.includes("decryptPrivateText(await encryptedFile.text())"), "Preview must decrypt only into a temporary cache file.");
assert(source.includes("MAX_FILE_BYTES = 5 * 1024 * 1024"), "Per-file size limit must remain enforced.");
assert(source.includes("MAX_BACKUP_BYTES = 15 * 1024 * 1024"), "Backup attachment size must remain bounded.");
assert(source.includes("backupBase64"), "Portable backups must embed attachment bytes, not local device paths only.");
assert(source.includes("restoreAttachmentPayload"), "Restore must recreate encrypted local attachment files.");
process.stdout.write("MAVIKA attachment security contract tests passed.\\n");

const appSource = fs.readFileSync(path.join(__dirname, "..", "App.js"), "utf8");
assert(source.includes("const createdUris = []"), "Attachment operations must track files created during a transaction.");
assert(source.includes("createdUris.forEach(uri => deleteEncryptedAttachment({ uri }))"), "Partial attachment writes must be rolled back.");
assert(source.includes("for (const item of data[key] || [])"), "Restore must process attachments sequentially so rollback cannot race unfinished writes.");
assert(appSource.includes(".forEach(deleteEncryptedAttachment)"), "Canceling a form must remove unsaved encrypted attachments.");
