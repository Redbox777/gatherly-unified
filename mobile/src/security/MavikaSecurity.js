import {
  AESEncryptionKey,
  AESKeySize,
  AESSealedData,
  aesDecryptAsync,
  aesEncryptAsync
} from "expo-crypto";
import * as SecureStore from "expo-secure-store";

const KEY_ALIAS = "mavika.local-data-key.v1";
const ENVELOPE_FORMAT = "mavika-aes-gcm-v1";
let keyPromise = null;

function utf8ToBytes(value) {
  const encoded = encodeURIComponent(value);
  const bytes = [];
  for (let i = 0; i < encoded.length; i += 1) {
    if (encoded[i] === "%") {
      bytes.push(parseInt(encoded.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      bytes.push(encoded.charCodeAt(i));
    }
  }
  return new Uint8Array(bytes);
}

function bytesToUtf8(bytes) {
  let encoded = "";
  for (let i = 0; i < bytes.length; i += 1) {
    encoded += "%" + bytes[i].toString(16).padStart(2, "0");
  }
  return decodeURIComponent(encoded);
}

async function loadExistingKey() {
  const encoded = await SecureStore.getItemAsync(KEY_ALIAS);
  if (!encoded) return null;
  return AESEncryptionKey.import(encoded, "hex");
}

async function getOrCreateKey() {
  if (!keyPromise) {
    keyPromise = (async () => {
      const existing = await loadExistingKey();
      if (existing) return existing;
      const generated = await AESEncryptionKey.generate(AESKeySize.AES256);
      const encoded = await generated.encoded("hex");
      await SecureStore.setItemAsync(KEY_ALIAS, encoded);
      return generated;
    })().catch(error => {
      keyPromise = null;
      throw error;
    });
  }
  return keyPromise;
}

export async function encryptPrivateText(plaintext) {
  const key = await getOrCreateKey();
  const sealed = await aesEncryptAsync(utf8ToBytes(plaintext), key);
  return JSON.stringify({
    format: ENVELOPE_FORMAT,
    version: 1,
    algorithm: "AES-256-GCM",
    payload: await sealed.combined("base64")
  });
}

export async function decryptPrivateText(envelopeText) {
  const envelope = typeof envelopeText === "string" ? JSON.parse(envelopeText) : envelopeText;
  if (!envelope || envelope.format !== ENVELOPE_FORMAT || envelope.version !== 1 || typeof envelope.payload !== "string") {
    throw new Error("Unsupported or malformed encrypted MAVIKA data.");
  }
  const key = await loadExistingKey();
  if (!key) {
    throw new Error("MAVIKA encryption key is unavailable. Encrypted data was not changed.");
  }
  const sealed = AESSealedData.fromCombined(envelope.payload);
  const plaintext = await aesDecryptAsync(sealed, key, { output: "bytes" });
  return bytesToUtf8(plaintext);
}

export function isEncryptedPrivateText(value) {
  try {
    const parsed = typeof value === "string" ? JSON.parse(value) : value;
    return Boolean(parsed && parsed.format === ENVELOPE_FORMAT && parsed.version === 1);
  } catch {
    return false;
  }
}
