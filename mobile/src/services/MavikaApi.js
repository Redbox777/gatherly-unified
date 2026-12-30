import * as SecureStore from "expo-secure-store";

export const MAVIKA_API_URL = "https://mavika-api-test.onrender.com";
const SESSION_KEY = "mavika.native.session.v1";
const PROFILE_KEY = "mavika.native.profile.v1";

async function readSession() {
  return SecureStore.getItemAsync(SESSION_KEY);
}

async function request(path, { method = "GET", body, session, allow401 = false } = {}) {
  const headers = { Accept: "application/json", Origin: MAVIKA_API_URL };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (session) headers.Authorization = `Bearer ${session}`;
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
    const translatedDetails = {
      "Invalid username or password": "Неверное имя пользователя или пароль.",
      "Invalid recovery credentials": "Неверное имя пользователя или ключ восстановления.",
      "Recovery key was already used": "Этот ключ восстановления уже использован. Нужен актуальный ключ.",
      "Authentication required": "Сессия недействительна. Войди снова."
    };
    const error = new Error(translatedDetails[detail] || detail || messages[response.status] || `Ошибка сервера: ${response.status}`);
    error.status = response.status;
    throw error;
  }
  if (response.status === 204) return null;
  return response.json();
}

export async function activateAccount(username, promoCode, password) {
  let response;
  try {
    response = await fetch(`${MAVIKA_API_URL}/mavika/auth/activate`, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        Origin: MAVIKA_API_URL
      },
      body: JSON.stringify({
        username: username.trim(),
        promo_code: promoCode.trim(),
        password
      })
    });
  } catch {
    throw new Error("Не удалось связаться с сервером. Проверь интернет-соединение.");
  }
  if (!response.ok) {
    let detail = "";
    try {
      const payload = await response.json();
      detail = payload.detail || "";
    } catch {}
    const translatedDetails = {
      "Invalid or already used invitation code": "Неверный или уже использованный код приглашения.",
      "Nickname is already taken": "Это имя пользователя уже занято.",
      "Invitation code was already used": "Код приглашения уже использован.",
      "Nickname must be 3–32 letters, digits, dots, dashes or underscores": "Имя: 3–32 символа — буквы, цифры, точка, дефис или подчёркивание."
    };
    const messages = {
      401: "Неверный или уже использованный код приглашения.",
      409: "Это имя уже занято или код уже использован.",
      422: "Проверь имя (3–32 символа) и пароль (не менее 12 символов)."
    };
    throw new Error(translatedDetails[detail] || detail || messages[response.status] || `Не удалось активировать аккаунт: HTTP ${response.status}`);
  }
  const account = await response.json();
  if (!account.access_token) throw new Error("Сервер не выдал токен доступа.");
  await SecureStore.setItemAsync(SESSION_KEY, account.access_token, {
    keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY
  });
  await SecureStore.setItemAsync(PROFILE_KEY, JSON.stringify({
    user_id: account.user_id, username: account.username, mavika_id: account.mavika_id,
    role: account.role, level: account.level, experience: account.experience
  }));
  return account;
}

export async function loginAccount(username, password) {
  const account = await request("/mavika/auth/login", {
    method: "POST", body: { username: username.trim(), password }
  });
  await SecureStore.setItemAsync(SESSION_KEY, account.access_token, {
    keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY
  });
  return account;
}

export async function recoverAccount(username, recoveryKey, newPassword) {
  const account = await request("/mavika/auth/recover", {
    method: "POST",
    body: { username: username.trim(), recovery_key: recoveryKey.replace(/\s+/g, ""), new_password: newPassword }
  });
  await SecureStore.setItemAsync(SESSION_KEY, account.access_token, {
    keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY
  });
  return account;
}

export async function getSessionProfile() {
  const session = await readSession();
  if (!session) return null;
  try {
    const profile = await request("/mavika/auth/me", { session, allow401: true });
    if (!profile) {
      await SecureStore.deleteItemAsync(SESSION_KEY);
      await SecureStore.deleteItemAsync(PROFILE_KEY);
      return null;
    }
    await SecureStore.setItemAsync(PROFILE_KEY, JSON.stringify(profile));
    return profile;
  } catch (error) {
    const cached = await SecureStore.getItemAsync(PROFILE_KEY);
    if (cached) {
      try { return JSON.parse(cached); } catch {}
    }
    throw error;
  }
}

export async function createGuestSession() {
  const account = await request("/mavika/auth/guest", { method: "POST" });
  if (!account.access_token || !account.user_id || !account.mavika_id) {
    throw new Error("Тестовый сервер не выдал гостевой профиль.");
  }
  await SecureStore.setItemAsync(SESSION_KEY, account.access_token, {
    keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY
  });
  const profile = {
    user_id: account.user_id,
    username: account.username,
    mavika_id: account.mavika_id,
    role: account.role,
    level: account.level,
    experience: account.experience,
    test_guest: true
  };
  await SecureStore.setItemAsync(PROFILE_KEY, JSON.stringify(profile));
  return profile;
}

export async function getOrCreateGuestProfile() {
  const profile = await getSessionProfile();
  return profile || createGuestSession();
}

export async function signOut() {
  const session = await readSession();
  if (session) {
    try { await request("/mavika/auth/logout", { method: "POST", session }); } catch {}
  }
  await SecureStore.deleteItemAsync(SESSION_KEY);
  await SecureStore.deleteItemAsync(PROFILE_KEY);
}

async function authenticated(path, options = {}) {
  const session = await readSession();
  if (!session) throw new Error("Сначала войди в аккаунт.");
  return request(path, { ...options, session });
}

export const mavikaApi = {
  myProfile: () => authenticated("/mavika/auth/me"),
  findUser: id => authenticated(`/mavika/users/${encodeURIComponent(id)}`),
  sendRequest: id => authenticated("/mavika/friend-requests", { method: "POST", body: { mavika_id: id } }),
  friends: () => authenticated("/mavika/friends"),
  requests: direction => authenticated(`/mavika/friend-requests?direction=${direction}`),
  accept: id => authenticated(`/mavika/friend-requests/${encodeURIComponent(id)}/accept`, { method: "POST" }),
  decline: id => authenticated(`/mavika/friend-requests/${encodeURIComponent(id)}`, { method: "DELETE" }),
  removeFriend: id => authenticated(`/mavika/friends/${encodeURIComponent(id)}`, { method: "DELETE" }),
  createInvitation: () => authenticated("/mavika/invitations", { method: "POST" }),
  sessions: () => authenticated("/mavika/auth/sessions"),
  revokeSession: sessionId => authenticated(`/mavika/auth/sessions/${encodeURIComponent(sessionId)}`, { method: "DELETE" }),
  conversations: () => authenticated("/mavika/conversations"),
  openDirectConversation: mavikaId => authenticated("/mavika/conversations/direct", {
    method: "POST", body: { mavika_id: mavikaId }
  }),
  messages: (conversationId, beforeSequence, limit = 50) => {
    const params = new URLSearchParams({ limit: String(limit) });
    if (beforeSequence) params.set("before_sequence", String(beforeSequence));
    return authenticated(`/mavika/conversations/${encodeURIComponent(conversationId)}/messages?${params.toString()}`);
  },
  sendMessage: (conversationId, payload) => authenticated(
    `/mavika/conversations/${encodeURIComponent(conversationId)}/messages`,
    { method: "POST", body: payload }
  ),
  markConversationRead: (conversationId, sequence) => authenticated(
    `/mavika/conversations/${encodeURIComponent(conversationId)}/read`,
    { method: "POST", body: { sequence } }
  )
};
