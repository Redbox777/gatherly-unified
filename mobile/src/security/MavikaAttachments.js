import * as DocumentPicker from "expo-document-picker";
import { Directory, File, Paths } from "expo-file-system";
import { decryptPrivateText, encryptPrivateText } from "./MavikaSecurity";

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_BACKUP_BYTES = 15 * 1024 * 1024;
const ATTACHMENT_DIRECTORY = "mavika-attachments";

function bytesToBase64(bytes) {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, Math.min(offset + 0x8000, bytes.length)));
  }
  return btoa(binary);
}

function safeFileName(name) {
  return String(name || "attachment").replace(/[^a-zA-Z0-9._-]/g, "_").slice(-90) || "attachment";
}

function getAttachmentDirectory() {
  const directory = new Directory(Paths.document, ATTACHMENT_DIRECTORY);
  if (!directory.exists) directory.create({ intermediates: true, idempotent: true });
  return directory;
}
function isManagedAttachmentUri(uri) {
  const prefix = getAttachmentDirectory().uri.replace(/\/?$/, "/");
  if (typeof uri !== "string" || !uri.startsWith(prefix)) return false;
  const name = uri.slice(prefix.length);
  return Boolean(name) && !/[\\/]/.test(name) && !/%(?:2f|5c|00)/i.test(name);
}

export async function pickBackupFile() {
  const result = await DocumentPicker.getDocumentAsync({ type: ["application/json", "text/plain", "application/octet-stream"], copyToCacheDirectory: true });
  return result.canceled ? null : result.assets?.[0]?.uri || null;
}

export async function pickEncryptedAttachments(existing = []) {
  const result = await DocumentPicker.getDocumentAsync({ multiple: true, copyToCacheDirectory: true });
  if (result.canceled) return existing;
  const directory = getAttachmentDirectory();
  const next = [...existing];
  let total = existing.reduce((sum, item) => sum + (Number(item.size) || 0), 0);
  const prepared = (result.assets || []).map(asset => ({ asset, source: new File(asset.uri), size: Number(asset.size ?? new File(asset.uri).size ?? 0) }));
  if (prepared.some(item => !item.size || item.size > MAX_FILE_BYTES) ||
      total + prepared.reduce((sum, item) => sum + item.size, 0) > MAX_BACKUP_BYTES) {
    throw new Error("Файл слишком большой. Ограничение — 5 МБ на файл и 15 МБ на одну запись.");
  }
  const createdUris = [];
  try {
    for (const { asset, source, size } of prepared) {
      const base64 = bytesToBase64(new Uint8Array(await source.arrayBuffer()));
      const encrypted = await encryptPrivateText(base64);
      const name = safeFileName(asset.name || source.name);
      const destination = new File(directory, `${Date.now()}-${next.length}-${name}.mavika`);
      destination.create({ overwrite: true });
      createdUris.push(destination.uri);
      await destination.write(encrypted);
      next.push({
        id: `attachment-${Date.now()}-${next.length}`,
        name,
        uri: destination.uri,
        mimeType: asset.mimeType || source.type || "application/octet-stream",
        size,
        encrypted: true
      });
      total += size;
    }
  } catch (error) {
    createdUris.forEach(uri => deleteEncryptedAttachment({ uri }));
    throw error;
  }
  return next;
}

export async function openEncryptedAttachment(attachment) {
  if (!attachment || !isManagedAttachmentUri(attachment.uri)) throw new Error("Файл вложения не найден или путь недопустим.");
  const encryptedFile = new File(attachment.uri);
  if (!encryptedFile.exists) throw new Error("Файл вложения отсутствует на устройстве.");
  const base64 = await decryptPrivateText(await encryptedFile.text());
  const previewFile = new File(Paths.cache, `mavika-preview-${Date.now()}-${safeFileName(attachment.name)}`);
  previewFile.create({ overwrite: true });
  await previewFile.write(base64, { encoding: "base64" });
  await previewFile.preview({ title: attachment.name, mimeType: attachment.mimeType || previewFile.type });
}

export function cleanupAttachmentPreviews() {
  try {
    for (const entry of Paths.cache.list()) {
      if (entry instanceof File && entry.name.startsWith("mavika-preview-")) entry.delete();
    }
  } catch {}
}

export function deleteEncryptedAttachment(attachment) {
  try {
    if (isManagedAttachmentUri(attachment?.uri)) {
      const file = new File(attachment.uri);
      if (file.exists) file.delete();
    }
  } catch {}
}

export async function addAttachmentPayloadForBackup(data) {
  let total = 0;
  const result = { ...data };
  for (const key of ["meetings", "notes", "tasks"]) {
    result[key] = await Promise.all((data[key] || []).map(async item => {
      const attachments = [];
      for (const attachment of item.attachments || []) {
        if (!isManagedAttachmentUri(attachment.uri)) throw new Error("Вложение ссылается на недопустимый путь.");
        const file = new File(attachment.uri);
        if (!file.exists) throw new Error(`Вложение «${attachment.name}» не найдено. Резервная копия не создана.`);
        total += Number(attachment.size) || file.size || 0;
        if (total > MAX_BACKUP_BYTES) throw new Error("Общий размер вложений превышает 15 МБ.");
        const backupBase64 = await decryptPrivateText(await file.text());
        attachments.push({ ...attachment, backupBase64 });
      }
      const { notificationIds, notificationId, ...portableItem } = item;
      return { ...portableItem, attachments };
    }));
  }
  return result;
}

export async function restoreAttachmentPayload(data) {
  const directory = getAttachmentDirectory();
  const result = { ...data };
  const createdUris = [];
  try {
    for (const key of ["meetings", "notes", "tasks"]) {
      result[key] = [];
      for (const item of data[key] || []) {
        const attachments = [];
        for (const attachment of item.attachments || []) {
          if (typeof attachment.backupBase64 === "string") {
            const encrypted = await encryptPrivateText(attachment.backupBase64);
            const destination = new File(directory, `restored-${Date.now()}-${safeFileName(attachment.id || "item")}-${safeFileName(attachment.name)}.mavika`);
            destination.create({ overwrite: true });
            createdUris.push(destination.uri);
            await destination.write(encrypted);
            const { backupBase64, ...metadata } = attachment;
            attachments.push({ ...metadata, uri: destination.uri, encrypted: true });
          } else if (attachment.encrypted && isManagedAttachmentUri(attachment.uri) && new File(attachment.uri).exists) {
            attachments.push(attachment);
          }
        }
        result[key].push({ ...item, attachments });
      }
    }
    return result;
  } catch (error) {
    createdUris.forEach(uri => deleteEncryptedAttachment({ uri }));
    throw error;
  }
}
