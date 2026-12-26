import * as Crypto from "expo-crypto";

export function createMavikaId(namespace = "record") {
  const uuid = typeof Crypto.randomUUID === "function"
    ? Crypto.randomUUID()
    : "fallback-" + Math.random().toString(36).slice(2) + "-" + Math.random().toString(36).slice(2);
  return String(namespace).replace(/[^a-z0-9_-]/gi, "").slice(0, 24) + "-" + uuid;
}
