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

export async function encryptPortableBackup(plaintext, password) {
  if (typeof password !== "string" || password.length < 12) {
    throw new Error("Пароль резервной копии должен содержать не менее 12 символов.");
  }
  const salt = await getRandomBytesAsync(16);
  const keyBytes = await pbkdf2Async(sha256, password, salt, { c: ITERATIONS, dkLen: 32, asyncTick: 10 });
  const key = await AESEncryptionKey.import(keyBytes);
  const sealed = await aesEncryptAsync(new TextEncoder().encode(plaintext), key);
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
  if (typeof password !== "string" || password.length < 12) {
    throw new Error("Укажи пароль резервной копии (не менее 12 символов).");
  }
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
  return new TextDecoder().decode(plaintext);
}
