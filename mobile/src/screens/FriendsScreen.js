import React, { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Alert, Modal, Pressable, Share, Text, TextInput, View } from "react-native";
import { MavikaIcon } from "../components/MavikaUI";
import { activateAccount, getSessionProfile, loginAccount, recoverAccount, mavikaApi, signOut } from "../services/MavikaApi";
import { listLocalFriends, saveLocalFriends } from "../storage/MavikaLocalRepository";

const FILTERS = [
  { key: "friends", label: "Мои друзья" },
  { key: "incoming", label: "Входящие" },
  { key: "outgoing", label: "Отправленные" }
];

export default function FriendsScreen({ theme, onBack }) {
  const [activeFilter, setActiveFilter] = useState("friends");
  const [mavikaId, setMavikaId] = useState("");
  const [username, setUsername] = useState("");
  const [promoCode, setPromoCode] = useState("");
  const [password, setPassword] = useState("");
  const [recoveryKey, setRecoveryKey] = useState("");
  const [pendingRecoveryKey, setPendingRecoveryKey] = useState("");
  const [pendingRecoveryAccount, setPendingRecoveryAccount] = useState(null);
  const [newPassword, setNewPassword] = useState("");
  const [authMode, setAuthMode] = useState("activate");
  const [inviteCode, setInviteCode] = useState("");
  const [inviteBusy, setInviteBusy] = useState(false);
  const [myId, setMyId] = useState("");
  const [profileUserId, setProfileUserId] = useState(null);
  const [items, setItems] = useState([]);
  const [authenticated, setAuthenticated] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [profilePreview, setProfilePreview] = useState(null);
  const [profilePreviewIsFriend, setProfilePreviewIsFriend] = useState(false);

  const normalizedId = useMemo(
    () => mavikaId.toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 10),
    [mavikaId]
  );
  const validId = /^MVK-[A-Z0-9]{6}$/.test(normalizedId);

  const refresh = useCallback(async (filter = activeFilter) => {
    const data = filter === "friends"
      ? await mavikaApi.friends()
      : await mavikaApi.requests(filter);
    const rows = Array.isArray(data) ? data : [];
    if (filter === "friends") await saveLocalFriends(rows, profileUserId);
    setItems(rows);
  }, [activeFilter, profileUserId]);

  const initialize = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const profile = await getSessionProfile();
      if (profile) {
        setMyId(profile.mavika_id);
        setProfileUserId(profile.user_id);
        setAuthenticated(true);
        if (activeFilter === "friends") {
          setItems(await listLocalFriends(profile.user_id));
        }
        const data = activeFilter === "friends"
          ? await mavikaApi.friends()
          : await mavikaApi.requests(activeFilter);
        const rows = Array.isArray(data) ? data : [];
        if (activeFilter === "friends") await saveLocalFriends(rows, profile.user_id);
        setItems(rows);
      }
    } catch (e) {
      setError(e.message || "Не удалось загрузить данные.");
    } finally {
      setLoading(false);
    }
  }, [activeFilter]);

  useEffect(() => { initialize(); }, [initialize]);

  const finishAuthentication = async account => {
    setMyId(account.mavika_id || "");
    setProfileUserId(account.user_id);
    setInviteCode(account.invite_code || "");
    setAuthenticated(true);
    setPromoCode("");
    setPassword("");
    setRecoveryKey("");
    setNewPassword("");
    setPendingRecoveryKey("");
    setPendingRecoveryAccount(null);
    const friendRows = await mavikaApi.friends();
    await saveLocalFriends(friendRows, account.user_id);
    setItems(Array.isArray(friendRows) ? friendRows : []);
    setActiveFilter("friends");
  };

  const handleActivate = async () => {
    if (!username.trim() || !promoCode.trim() || password.length < 12) {
      setError("Введи имя, одноразовый код и пароль не короче 12 символов.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const account = await activateAccount(username, promoCode, password);
      if (account.recovery_key) {
        setPendingRecoveryKey(account.recovery_key);
        setPendingRecoveryAccount(account);
      } else {
        await finishAuthentication(account);
      }
    } catch (e) {
      setError(e.message || "Не удалось активировать аккаунт.");
    } finally {
      setBusy(false);
    }
  };

  const handleLogin = async () => {
    if (!username.trim() || !password) {
      setError("Введи имя пользователя и пароль.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await loginAccount(username, password);
      const profile = await getSessionProfile();
      if (!profile) throw new Error("Пароль принят, но профиль пока не загрузился. Повтори вход позже.");
      await finishAuthentication(profile);
    } catch (e) {
      setError(e.message || "Не удалось войти.");
    } finally {
      setBusy(false);
    }
  };

  const handleRecover = async () => {
    if (!username.trim() || !recoveryKey.trim() || newPassword.length < 12) {
      setError("Введи имя, ключ восстановления и новый пароль от 12 символов.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const account = await recoverAccount(username, recoveryKey, newPassword);
      setPendingRecoveryKey(account.recovery_key || "");
      setPendingRecoveryAccount(account);
    } catch (e) {
      setError(e.message || "Не удалось восстановить доступ.");
    } finally {
      setBusy(false);
    }
  };

  const acknowledgeRecoveryKey = async () => {
    if (!pendingRecoveryAccount) return;
    try {
      const profile = await getSessionProfile();
      await finishAuthentication(profile || pendingRecoveryAccount);
    } catch (e) {
      setError("Ключ сохранён на экране. Не удалось загрузить профиль: " + (e.message || "ошибка сети"));
    }
  };

  const handleFilter = async key => {
    setActiveFilter(key);
    if (!authenticated) return;
    setBusy(true);
    setError("");
    try {
      const data = key === "friends"
        ? await mavikaApi.friends()
        : await mavikaApi.requests(key);
      const rows = Array.isArray(data) ? data : [];
      if (key === "friends") await saveLocalFriends(rows, profileUserId);
      setItems(rows);
    } catch (e) {
      setError(e.message || "Не удалось обновить список.");
    } finally {
      setBusy(false);
    }
  };

  const submitSearch = async () => {
    if (!validId) {
      setError("Введи MAVIKA ID в формате MVK-XXXXXX.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const found = await mavikaApi.findUser(normalizedId);
      setProfilePreview(found);
      setProfilePreviewIsFriend(false);
    } catch (e) {
      setError(e.message || "Пользователь не найден.");
    } finally {
      setBusy(false);
    }
  };

  const sendFriendRequestFromPreview = async () => {
    if (!profilePreview?.mavika_id || busy) return;
    setBusy(true);
    setError("");
    try {
      await mavikaApi.sendRequest(profilePreview.mavika_id);
      setProfilePreview(null);
      setMavikaId("");
      await refresh("outgoing");
      setActiveFilter("outgoing");
      Alert.alert("Готово", "Запрос на добавление в друзья отправлен.");
    } catch (e) {
      setError(e.message || "Не удалось отправить запрос.");
    } finally {
      setBusy(false);
    }
  };

  const handleAccept = async requestId => {
    setBusy(true);
    setError("");
    try {
      await mavikaApi.accept(requestId);
      await refresh("incoming");
    } catch (e) { setError(e.message || "Не удалось принять запрос."); }
    finally { setBusy(false); }
  };

  const handleDecline = async requestId => {
    setBusy(true);
    setError("");
    try {
      await mavikaApi.decline(requestId);
      await refresh(activeFilter);
    } catch (e) { setError(e.message || "Не удалось отклонить запрос."); }
    finally { setBusy(false); }
  };

  const handleRemove = mavikaIdToRemove => {
    Alert.alert("Удалить из друзей?", mavikaIdToRemove, [
      { text: "Отмена", style: "cancel" },
      { text: "Удалить", style: "destructive", onPress: async () => {
        setBusy(true);
        try {
          await mavikaApi.removeFriend(mavikaIdToRemove);
          await refresh("friends");
        } catch (e) { setError(e.message || "Не удалось удалить друга."); }
        finally { setBusy(false); }
      }}
    ]);
  };

  const handleCreateInvite = async () => {
    setInviteBusy(true);
    setError("");
    try {
      const result = await mavikaApi.createInvitation();
      if (!result.invite_code) throw new Error("Сервер не вернул код приглашения.");
      setInviteCode(result.invite_code);
    } catch (e) {
      setError(e.message || "Не удалось создать приглашение.");
    } finally {
      setInviteBusy(false);
    }
  };

  const handleShareInvite = async () => {
    if (!inviteCode) return;
    try {
      await Share.share({
        title: "Приглашение в MAVIKA",
        message: `Тебя приглашают в MAVIKA. Одноразовый код активации: ${inviteCode}`
      });
    } catch (e) {
      setError(e.message || "Не удалось открыть меню отправки.");
    }
  };

  const handleSignOut = async () => {
    setBusy(true);
    setError("");
    try {
      await signOut();
      setAuthenticated(false);
      setMyId("");
      setInviteCode("");
      setItems([]);
    } catch (e) {
      setError(e.message || "Не удалось завершить локальную сессию.");
    } finally {
      setBusy(false);
    }
  };

  const card = { padding: 16, borderRadius: 18, backgroundColor: theme.glassCard || theme.surface, borderWidth: 1, borderColor: theme.glassBorder || theme.line, gap: 10 };
  const buttonStyle = { minHeight: 42, borderRadius: 12, paddingHorizontal: 13, alignItems: "center", justifyContent: "center", backgroundColor: theme.primary };
  const secondaryButton = { ...buttonStyle, backgroundColor: theme.primarySoft };
  const inputStyle = { minHeight: 48, borderRadius: 12, paddingHorizontal: 13, color: theme.ink, backgroundColor: theme.background, borderWidth: 1, borderColor: theme.line, fontSize: 14 };

  return (
    <View style={{ gap: 16 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <Pressable onPress={onBack} accessibilityRole="button" accessibilityLabel="Назад" hitSlop={10} style={{ width: 42, height: 42, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: theme.glassCard || theme.surface, borderWidth: 1, borderColor: theme.glassBorder || theme.line }}>
          <MavikaIcon name="previous" size={20} color={theme.ink} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={{ color: theme.ink, fontSize: 24, fontWeight: "800" }}>Друзья</Text>
          <Text style={{ color: theme.muted, fontSize: 12, marginTop: 3 }}>Контакты MAVIKA через Online Core</Text>
        </View>
        <View style={{ width: 42, height: 42, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: theme.primarySoft }}>
          <MavikaIcon name="friends" size={21} color={theme.primary} />
        </View>
      </View>

      {!authenticated ? (
        <>
        {pendingRecoveryKey ? (
          <View style={card}>
            <Text style={{ color: theme.ink, fontSize: 16, fontWeight: "800" }}>Ключ восстановления — сохрани его</Text>
            <Text style={{ color: theme.muted, fontSize: 12, lineHeight: 18 }}>Нажми и удерживай ключ, чтобы скопировать его. Он останется на экране, пока ты не подтвердишь сохранение.</Text>
            <Text selectable style={{ color: theme.primary, fontSize: 15, fontWeight: "800", letterSpacing: 0.3 }}>{pendingRecoveryKey}</Text>
            <Pressable disabled={!pendingRecoveryAccount} onPress={acknowledgeRecoveryKey} style={buttonStyle}>
              <Text style={{ color: theme.primaryText || "#FFFFFF", fontWeight: "800" }}>Я сохранил ключ — продолжить</Text>
            </Pressable>
          </View>
        ) : null}
        <View style={card}>
          <Text style={{ color: theme.ink, fontSize: 16, fontWeight: "800" }}>Аккаунт MAVIKA Online</Text>
          <View style={{ flexDirection: "row", gap: 6 }}>
            {[
              ["activate", "Регистрация"],
              ["login", "Вход"],
              ["recover", "Восстановление"]
            ].map(([mode, label]) => (
              <Pressable key={mode} onPress={() => { setAuthMode(mode); setError(""); }} style={{ flex: 1, minHeight: 38, borderRadius: 10, alignItems: "center", justifyContent: "center", backgroundColor: authMode === mode ? theme.primarySoft : theme.background }}>
                <Text style={{ color: authMode === mode ? theme.primary : theme.muted, fontSize: 11, fontWeight: "800" }}>{label}</Text>
              </Pressable>
            ))}
          </View>
          <Text style={{ color: theme.muted, fontSize: 12, lineHeight: 18 }}>
            {authMode === "activate" ? "Создай аккаунт по имени и одноразовому коду. После регистрации сохрани ключ восстановления отдельно от устройства." : authMode === "login" ? "Войди по имени пользователя и постоянному паролю." : "Восстанови доступ одноразовым ключом восстановления. После этого старые сессии будут отозваны."}
          </Text>
          <TextInput value={username} onChangeText={setUsername} placeholder="Имя пользователя" placeholderTextColor={theme.muted} autoCapitalize="none" autoCorrect={false} maxLength={32} style={inputStyle} />
          {authMode === "activate" ? <TextInput value={promoCode} onChangeText={setPromoCode} placeholder="Одноразовый код приглашения" placeholderTextColor={theme.muted} autoCapitalize="none" autoCorrect={false} style={inputStyle} /> : null}
          {authMode === "recover" ? <TextInput value={recoveryKey} onChangeText={setRecoveryKey} placeholder="Ключ восстановления" placeholderTextColor={theme.muted} autoCapitalize="none" autoCorrect={false} style={inputStyle} /> : null}
          {authMode === "recover" ? (
            <TextInput value={newPassword} onChangeText={setNewPassword} placeholder="Новый пароль (от 12 символов)" placeholderTextColor={theme.muted} secureTextEntry autoCapitalize="none" style={inputStyle} />
          ) : (
            <TextInput value={password} onChangeText={setPassword} placeholder={authMode === "activate" ? "Пароль (от 12 символов)" : "Пароль"} placeholderTextColor={theme.muted} secureTextEntry autoCapitalize="none" style={inputStyle} />
          )}
          <Pressable disabled={busy} onPress={authMode === "activate" ? handleActivate : authMode === "login" ? handleLogin : handleRecover} style={({ pressed }) => ({ ...buttonStyle, opacity: busy ? 0.6 : pressed ? 0.85 : 1 })}>
            <Text style={{ color: theme.primaryText || "#FFFFFF", fontWeight: "800" }}>{busy ? "Обработка…" : authMode === "activate" ? "Создать аккаунт" : authMode === "login" ? "Войти" : "Восстановить доступ"}</Text>
          </Pressable>
          <Text style={{ color: theme.muted, fontSize: 11, lineHeight: 17 }}>Выход из аккаунта не удаляет локальные заметки, встречи, задачи и файлы на устройстве.</Text>
        </View>
        </>
      ) : (
        <>
          <View style={card}>
            <Text style={{ color: theme.muted, fontSize: 11 }}>Твой MAVIKA ID</Text>
            <Text selectable style={{ color: theme.ink, fontSize: 23, fontWeight: "800", letterSpacing: 1 }}>{myId || "—"}</Text>
            <View style={{ gap: 8 }}>
              <Text style={{ color: theme.muted, fontSize: 11 }}>Одноразовый код приглашения</Text>
              {inviteCode ? (
                <>
                  <Text selectable style={{ color: theme.primary, fontSize: 14, fontWeight: "800" }}>{inviteCode}</Text>
                  <Pressable disabled={inviteBusy} onPress={handleShareInvite} style={secondaryButton}>
                    <Text style={{ color: theme.primary, fontWeight: "800" }}>Поделиться кодом</Text>
                  </Pressable>
                </>
              ) : (
                <Text style={{ color: theme.muted, fontSize: 12 }}>Код показывается при выпуске. Если он потерян, выпусти новый.</Text>
              )}
              <Pressable disabled={inviteBusy} onPress={handleCreateInvite} style={({ pressed }) => ({ ...secondaryButton, opacity: inviteBusy ? 0.6 : pressed ? 0.85 : 1 })}>
                <Text style={{ color: theme.primary, fontWeight: "800" }}>{inviteBusy ? "Создание…" : inviteCode ? "Выпустить новый код" : "Создать код приглашения"}</Text>
              </Pressable>
            </View>
            <Pressable onPress={handleSignOut} style={{ alignSelf: "flex-start", paddingVertical: 6 }}>
              <Text style={{ color: theme.primary, fontSize: 12, fontWeight: "700" }}>Выйти из Online Core</Text>
            </Pressable>
          </View>
          <View style={card}>
            <Text style={{ color: theme.ink, fontSize: 16, fontWeight: "800" }}>Добавить друга</Text>
            <Text style={{ color: theme.muted, fontSize: 12, lineHeight: 18 }}>Найди пользователя по его MAVIKA ID. Номер телефона и доступ к контактам не нужны.</Text>
            <TextInput value={mavikaId} onChangeText={setMavikaId} placeholder="MVK-XXXXXX" placeholderTextColor={theme.muted} autoCapitalize="characters" autoCorrect={false} maxLength={10} onSubmitEditing={submitSearch} style={inputStyle} />
            <Pressable disabled={busy} onPress={submitSearch} style={({ pressed }) => ({ ...buttonStyle, opacity: busy ? 0.6 : pressed ? 0.85 : 1 })}>
              <Text style={{ color: theme.primaryText || "#FFFFFF", fontWeight: "800" }}>Найти друга</Text>
            </Pressable>
          </View>
          <View style={{ flexDirection: "row", padding: 4, borderRadius: 14, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.line, gap: 3 }}>
            {FILTERS.map(filter => {
              const selected = activeFilter === filter.key;
              return <Pressable key={filter.key} onPress={() => handleFilter(filter.key)} accessibilityRole="tab" accessibilityState={{ selected }} style={{ flex: 1, minHeight: 42, paddingHorizontal: 3, borderRadius: 10, alignItems: "center", justifyContent: "center", backgroundColor: selected ? theme.primarySoft : "transparent" }}>
                <Text numberOfLines={1} adjustsFontSizeToFit style={{ color: selected ? theme.primary : theme.muted, fontSize: 11, fontWeight: selected ? "800" : "600" }}>{filter.label}</Text>
              </Pressable>;
            })}
          </View>
          {busy ? <ActivityIndicator color={theme.primary} /> : null}
          {items.length ? items.map(item => {
            const id = item.mavika_id || item.from || item.to || "—";
            return <View key={item.request_id || id} style={{ ...card, flexDirection: "row", alignItems: "center", gap: 10 }}>
              <Pressable onPress={() => { if (activeFilter === "friends") { setProfilePreview({ ...item, mavika_id: id }); setProfilePreviewIsFriend(true); } }} disabled={activeFilter !== "friends"} style={{ flex: 1, minHeight: 42, justifyContent: "center" }} accessibilityRole={activeFilter === "friends" ? "button" : undefined} accessibilityLabel={activeFilter === "friends" ? `Открыть профиль ${id}` : undefined}>
                <Text style={{ color: theme.ink, fontWeight: "800", fontSize: 14 }}>{id}</Text>
                <Text style={{ color: theme.muted, fontSize: 10, marginTop: 3 }}>{activeFilter === "friends" ? "Друг MAVIKA · Открыть профиль" : item.created_at ? new Date(item.created_at).toLocaleDateString() : "Запрос на добавление"}</Text>
              </Pressable>
              {activeFilter === "incoming" ? <>
                <Pressable disabled={busy} onPress={() => handleAccept(item.request_id)} style={buttonStyle}><Text style={{ color: theme.primaryText || "#FFFFFF", fontWeight: "700", fontSize: 11 }}>Принять</Text></Pressable>
                <Pressable disabled={busy} onPress={() => handleDecline(item.request_id)} style={secondaryButton}><Text style={{ color: theme.primary, fontWeight: "700", fontSize: 11 }}>Отклонить</Text></Pressable>
              </> : activeFilter === "outgoing" ? (
                <Pressable disabled={busy} onPress={() => handleDecline(item.request_id)} style={secondaryButton}><Text style={{ color: theme.primary, fontWeight: "700", fontSize: 11 }}>Отменить</Text></Pressable>
              ) : (
                <Pressable disabled={busy} onPress={() => handleRemove(id)} style={secondaryButton}><Text style={{ color: theme.primary, fontWeight: "700", fontSize: 11 }}>Удалить</Text></Pressable>
              )}
            </View>;
          }) : !busy ? <View style={{ ...card, alignItems: "center", paddingVertical: 24 }}>
            <MavikaIcon name={activeFilter === "friends" ? "friends" : activeFilter === "incoming" ? "inbox" : "send"} size={28} color={theme.primary} />
            <Text style={{ color: theme.ink, fontSize: 15, fontWeight: "800", textAlign: "center" }}>{activeFilter === "friends" ? "Друзей пока нет" : activeFilter === "incoming" ? "Входящих запросов нет" : "Отправленных запросов нет"}</Text>
            <Text style={{ color: theme.muted, fontSize: 12, textAlign: "center" }}>Здесь отобразятся реальные данные Online Core.</Text>
          </View> : null}
        </>
      )}

      {loading ? <ActivityIndicator color={theme.primary} /> : null}
      {error ? <View style={{ padding: 12, borderRadius: 12, backgroundColor: theme.primarySoft }}><Text style={{ color: theme.danger || theme.ink, fontSize: 12 }}>{error}</Text></View> : null}
      <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 10, padding: 13, borderRadius: 15, backgroundColor: theme.primarySoft }}>
        <MavikaIcon name="shield" size={18} color={theme.primary} />
        <View style={{ flex: 1, gap: 3 }}>
          <Text style={{ color: theme.ink, fontSize: 12, fontWeight: "800" }}>Приватность под контролем</Text>
          <Text style={{ color: theme.muted, fontSize: 11, lineHeight: 17 }}>Сервер хранит только учётную запись, MAVIKA ID и явно созданные связи дружбы. Личные данные пространства автоматически не передаются.</Text>
        </View>
      </View>

      <Modal visible={Boolean(profilePreview)} transparent animationType="fade" onRequestClose={() => setProfilePreview(null)}>
        <View style={{ flex: 1, justifyContent: "center", padding: 22, backgroundColor: "rgba(10, 20, 18, 0.48)" }}>
          <Pressable onPress={() => setProfilePreview(null)} style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }} accessibilityRole="button" accessibilityLabel="Закрыть карточку профиля" />
          <View style={{ padding: 22, borderRadius: 26, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.line, gap: 14 }}>
            <View style={{ alignItems: "flex-end" }}>
              <Pressable onPress={() => setProfilePreview(null)} hitSlop={12} accessibilityRole="button" accessibilityLabel="Закрыть">
                <MavikaIcon name="previous" size={21} color={theme.muted} />
              </Pressable>
            </View>
            <View style={{ alignItems: "center", gap: 9 }}>
              <View style={{ width: 76, height: 76, borderRadius: 25, alignItems: "center", justifyContent: "center", backgroundColor: theme.primarySoft }}>
                <MavikaIcon name="profile" size={34} color={theme.primary} />
              </View>
              <Text style={{ color: theme.ink, fontSize: 20, fontWeight: "800" }}>
                {profilePreview?.display_name || profilePreview?.username || "Пользователь MAVIKA"}
              </Text>
              <Text style={{ color: theme.muted, fontSize: 13 }}>MAVIKA ID: {profilePreview?.mavika_id || "—"}</Text>
              <View style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: 20, backgroundColor: theme.primarySoft }}>
                <Text style={{ color: theme.primary, fontSize: 11, fontWeight: "800" }}>{profilePreviewIsFriend ? "Уже в друзьях" : "Профиль MAVIKA"}</Text>
              </View>
            </View>
            <Text style={{ color: theme.muted, fontSize: 12, lineHeight: 18, textAlign: "center" }}>
              {profilePreviewIsFriend ? "Контакт из твоего списка друзей. Личные данные доступны только в пределах разрешённой информации профиля." : "Перед отправкой запроса проверь MAVIKA ID. Номер телефона и доступ к контактам не требуются."}
            </Text>
            {!profilePreviewIsFriend ? (
              <Pressable disabled={busy} onPress={sendFriendRequestFromPreview} style={{ minHeight: 48, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: theme.primary, opacity: busy ? 0.6 : 1 }}>
                <Text style={{ color: theme.primaryText || "#FFFFFF", fontWeight: "800" }}>{busy ? "Отправка…" : "Добавить в друзья"}</Text>
              </Pressable>
            ) : null}
            <Pressable onPress={() => setProfilePreview(null)} style={{ minHeight: 44, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: theme.primarySoft }}>
              <Text style={{ color: theme.primary, fontWeight: "800" }}>Закрыть</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </View>
  );
}
