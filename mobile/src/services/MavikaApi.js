import * as SecureStore from "expo-secure-store";

export const MAVIKA_API_URL = "https://mavika-api-test.onrender.com";
const SESSION_KEY = "mavika.native.session.v1";
const SESSION_COOKIE = "gatherly_session";

async function readSession() {
  return SecureStore.getItemAsync(SESSION_KEY);
}

async function request(path, { method = "GET", body, session, allow401 = false } = {}) {
  const headers = { Accept: "application/json", Origin: MAVIKA_API_URL };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (session) headers.Cookie = `${SESSION_COOKIE}=${session}`;
  let response;
  try {
    response = await fetch(`${MAVIKA_API_URL}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body)
    });
  } catch {
    throw new Error("Не удалось связаться с сервером. Проверь интернет-соединение.");
  }
  if (response.status === 401 && allow401) return null;
  if (!response.ok) {
    let detail = "";
    try {
      const payload = await response.json();
      detail = payload.detail || payload.message || "";
    } catch {}
    const messages = {
      401: "Сессия истекла. Войди снова.",
      403: "Сервер отклонил запрос по правилам безопасности.",
      404: "Пользователь или запрос не найден.",
      409: "Такой запрос уже существует или действие уже выполнено.",
      429: "Слишком много запросов. Попробуй позже.",
      503: "Сервис временно недоступен."
    };
    throw new Error(detail || messages[response.status] || `Ошибка сервера: ${response.status}`);
  }
  if (response.status === 204) return null;
  return response.json();
}

export async function signIn(email, password) {
  const headers = {
    Accept: "application/json",
    "Content-Type": "application/json",
    Origin: MAVIKA_API_URL
  };
  let response;
  try {
    response = await fetch(`${MAVIKA_API_URL}/auth/login`, {
      method: "POST",
      headers,
      body: JSON.stringify({ email: email.trim(), password })
    });
  } catch {
    throw new Error("Не удалось связаться с сервером. Проверь интернет-соединение.");
  }
  if (!response.ok) {
    if (response.status === 401) throw new Error("Неверная почта или пароль либо аккаунт не подтверждён.");
    throw new Error(`Не удалось войти: HTTP ${response.status}`);
  }
  const setCookie = response.headers.get("set-cookie") || "";
  const match = setCookie.match(/(?:^|[,;]\\s*)gatherly_session=([^;]+)/i);
  if (!match) {
    throw new Error("Сервер принял пароль, но Android не получил cookie сессии. Нужен отдельный native-token endpoint.");
  }
  const token = match[1];
  await SecureStore.setItemAsync(SESSION_KEY, token, {
    keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY
  });
  const profile = await request("/auth/me", { session: token });
  return profile;
}

export async function getSessionProfile() {
  const session = await readSession();
  if (!session) return null;
  const profile = await request("/auth/me", { session, allow401: true });
  if (!profile) await SecureStore.deleteItemAsync(SESSION_KEY);
  return profile;
}

export async function signOut() {
  const session = await readSession();
  if (session) {
    try { await request("/auth/logout", { method: "POST", session }); } catch {}
  }
  await SecureStore.deleteItemAsync(SESSION_KEY);
}

async function authenticated(path, options = {}) {
  const session = await readSession();
  if (!session) throw new Error("Сначала войди в аккаунт.");
  return request(path, { ...options, session });
}

export const mavikaApi = {
  myProfile: () => authenticated("/mavika/me"),
  findUser: id => authenticated(`/mavika/users/${encodeURIComponent(id)}`),
  sendRequest: id => authenticated("/mavika/friend-requests", { method: "POST", body: { mavika_id: id } }),
  friends: () => authenticated("/mavika/friends"),
  requests: direction => authenticated(`/mavika/friend-requests?direction=${direction}`),
  accept: id => authenticated(`/mavika/friend-requests/${encodeURIComponent(id)}/accept`, { method: "POST" }),
  decline: id => authenticated(`/mavika/friend-requests/${encodeURIComponent(id)}`, { method: "DELETE" }),
  removeFriend: id => authenticated(`/mavika/friends/${encodeURIComponent(id)}`, { method: "DELETE" })
};
