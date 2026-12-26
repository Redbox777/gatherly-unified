import { AESEncryptionKey, AESSealedData, aesDecryptAsync, aesEncryptAsync, getRandomBytesAsync } from "expo-crypto";
import { pbkdf2Async } from "@noble/hashes/pbkdf2.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";

const FORMAT = "mavika-portable-backup-aes-gcm-v1";
const ITERATIONS = 524288;

export function isPortableBackup(value) {
  try {
    const parsed = typeof value === "string" ? JSON.parse(value) : value;
    return Boolean(parsed && parsed.format === FORMAT && parsed.version === 1);
  } catch {
    return false;
  }
}

function utf8ToBytes(value) {
  const encoded = encodeURIComponent(value);
  const bytes = [];
  for (let i = 0; i < encoded.length; i += 1) {
    if (encoded[i] === "%") { bytes.push(parseInt(encoded.slice(i + 1, i + 3), 16)); i += 2; }
    else bytes.push(encoded.charCodeAt(i));
  }
  return new Uint8Array(bytes);
}
function bytesToUtf8(bytes) {
  return decodeURIComponent(Array.from(bytes, byte => "%" + byte.toString(16).padStart(2, "0")).join(""));
}

export async function encryptPortableBackup(plaintext, password) {
  if (typeof password !== "string" || password.length < 12 || password.length > 256) {
    throw new Error("Пароль резервной копии должен содержать от 12 до 256 символов.");
  }
  const salt = await getRandomBytesAsync(16);
  const keyBytes = await pbkdf2Async(sha256, password, salt, { c: ITERATIONS, dkLen: 32, asyncTick: 10 });
  const key = await AESEncryptionKey.import(keyBytes);
  const sealed = await aesEncryptAsync(utf8ToBytes(plaintext), key);
  return JSON.stringify({
    format: FORMAT,
    version: 1,
    kdf: "PBKDF2-HMAC-SHA256",
    iterations: ITERATIONS,
    salt: bytesToHex(salt),
    cipher: "AES-256-GCM",
    payload: await sealed.combined("base64")
  });
}

export async function decryptPortableBackup(envelopeText, password) {
  if (typeof password !== "string" || password.length < 12 || password.length > 256) {
    throw new Error("Укажи пароль резервной копии длиной от 12 до 256 символов.");
  }
  if (typeof envelopeText === "string" && envelopeText.length > 30 * 1024 * 1024) throw new Error("Файл резервной копии слишком большой.");
  const envelope = typeof envelopeText === "string" ? JSON.parse(envelopeText) : envelopeText;
  if (!isPortableBackup(envelope) || envelope.kdf !== "PBKDF2-HMAC-SHA256" ||
      envelope.cipher !== "AES-256-GCM" || typeof envelope.salt !== "string" ||
      typeof envelope.payload !== "string" || envelope.iterations !== ITERATIONS) {
    throw new Error("Неподдерживаемый формат переносимой копии.");
  }
  const salt = hexToBytes(envelope.salt);
  if (salt.length !== 16) throw new Error("Повреждена соль резервной копии.");
  const keyBytes = await pbkdf2Async(sha256, password, salt, { c: ITERATIONS, dkLen: 32, asyncTick: 10 });
  const key = await AESEncryptionKey.import(keyBytes);
  const sealed = AESSealedData.fromCombined(envelope.payload);
  const plaintext = await aesDecryptAsync(sealed, key, { output: "bytes" });
  return bytesToUtf8(plaintext);
}
