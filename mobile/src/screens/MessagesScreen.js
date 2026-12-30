import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator, AppState, Modal, Pressable, ScrollView, Text, TextInput, View
} from "react-native";
import * as Crypto from "expo-crypto";
import { MavikaIcon } from "../components/MavikaUI";
import { getOrCreateGuestProfile, mavikaApi } from "../services/MavikaApi";
import {
  createLocalDirectConversation, getLocalConversationServerId,
  getPendingDirectConversationOperations, getPendingMessageOperations,
  listLocalConversations, listLocalFriends, listLocalMessages,
  markLocalConversationSynced, markLocalMessageFailed, markLocalMessageSent,
  queueLocalMessage, recordMessageRetry, retryLocalMessage, saveIncomingMessage,
  saveLocalConversation, saveLocalFriends, updateLocalReadCursor
} from "../storage/MavikaLocalRepository";

function timeLabel(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export default function MessagesScreen({ theme, onBack }) {
  const [profile, setProfile] = useState(null);
  const [conversations, setConversations] = useState([]);
  const [friends, setFriends] = useState([]);
  const [showFriendPicker, setShowFriendPicker] = useState(false);
  const [profilePreview, setProfilePreview] = useState(null);
  const [selected, setSelected] = useState(null);
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const syncLock = useRef(false);
  const messageListRef = useRef(null);
  const shouldScrollToEndRef = useRef(false);
  const nearBottomRef = useRef(true);
  const [error, setError] = useState("");

  const refreshLocalConversations = useCallback(async () => {
    const local = await listLocalConversations();
    setConversations(local);
    return local;
  }, []);

  const refreshMessages = useCallback(async conversationId => {
    const local = await listLocalMessages(conversationId);
    setMessages(local);
  }, []);

  const syncPending = useCallback(async currentProfile => {
    if (!currentProfile?.user_id || syncLock.current) return;
    syncLock.current = true;
    setSyncing(true);
    try {
      const pendingConversations = await getPendingDirectConversationOperations(20);
      for (const operation of pendingConversations) {
        try {
          const remote = await mavikaApi.openDirectConversation(operation.payload.mavika_id);
          await markLocalConversationSynced(operation.operationId, operation.localConversationId, remote);
        } catch (createError) {
          if (createError.status === 401) break;
          // Keep the local draft queued. The next manual or automatic retry will create it.
        }
      }
      const pending = await getPendingMessageOperations(20);
      for (const operation of pending) {
        try {
          const serverConversationId = await getLocalConversationServerId(operation.payload.conversation_id);
          if (!serverConversationId) continue;
          const result = await mavikaApi.sendMessage(
            serverConversationId,
            {
              client_operation_id: operation.payload.client_operation_id,
              body: operation.payload.body
            }
          );
          await markLocalMessageSent(operation.operationId, result);
        } catch (sendError) {
          if (sendError.status === 401) break;
          if (sendError.status && sendError.status >= 400 && sendError.status < 500 && sendError.status !== 429) {
            await markLocalMessageFailed(operation.operationId, sendError.message);
          } else {
            await recordMessageRetry(operation.operationId, operation.attemptCount, sendError.message);
          }
        }
      }
    } finally {
      syncLock.current = false;
      setSyncing(false);
    }
  }, []);

  const initialize = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      await refreshLocalConversations();
      const current = await getOrCreateGuestProfile();
      setProfile(current);
      const cachedFriends = await listLocalFriends(current?.user_id);
      setFriends(cachedFriends);
      if (!current) {
        setLoading(false);
        return;
      }
      const results = await Promise.allSettled([
        mavikaApi.conversations(),
        mavikaApi.friends()
      ]);
      let connectionFailed = false;
      if (results[0].status === "fulfilled") {
        for (const conversation of results[0].value) await saveLocalConversation(conversation);
        await refreshLocalConversations();
      } else {
        connectionFailed = true;
      }
      if (results[1].status === "fulfilled") {
        const friendRows = Array.isArray(results[1].value) ? results[1].value : [];
        await saveLocalFriends(friendRows, current.user_id);
        setFriends(friendRows);
      } else {
        connectionFailed = true;
      }
      if (connectionFailed) {
        setError("Нет связи с сервером. Доступны сохранённые друзья и диалоги. Новые диалоги и сообщения синхронизируются после подключения.");
      }
      await syncPending(current);
      await refreshLocalConversations();
    } catch (e) {
      setError(e.message || "Не удалось открыть сообщения.");
    } finally {
      setLoading(false);
    }
  }, [refreshLocalConversations, syncPending]);

  useEffect(() => { initialize(); }, [initialize]);
  useEffect(() => {
    if (!profile?.user_id) return undefined;
    let mounted = true;
    let inFlight = false;

    const refreshInBackground = async () => {
      if (inFlight || AppState.currentState !== "active") return;
      inFlight = true;
      try {
        await syncPending(profile);
        const current = selected;
        if (current) {
          const conversationId = current.conversationId || current.conversation_id;
          const serverId = current.serverConversationId || await getLocalConversationServerId(conversationId);
          if (serverId) {
            const remote = await mavikaApi.messages(serverId, null, 50);
            for (const message of remote.messages || []) {
              await saveIncomingMessage(conversationId, message, profile.user_id);
            }
            if (mounted) {
              await refreshMessages(conversationId);
              await refreshLocalConversations();
            }
          }
        }
      } catch {
        // Preserve local history and retry on the next active cycle.
      } finally {
        inFlight = false;
      }
    };

    const subscription = AppState.addEventListener("change", state => {
      if (state === "active") refreshInBackground();
    });
    const timer = setInterval(refreshInBackground, 15000);
    refreshInBackground();

    return () => {
      mounted = false;
      clearInterval(timer);
      subscription.remove();
    };
  }, [
    profile?.user_id, selected?.conversationId, selected?.conversation_id,
    selected?.serverConversationId, syncPending, refreshMessages, refreshLocalConversations
  ]);

  const openConversation = async conversation => {
    shouldScrollToEndRef.current = true;
    nearBottomRef.current = true;
    setSelected(conversation);
    setError("");
    await refreshMessages(conversation.conversationId || conversation.conversation_id);
    const id = conversation.conversationId || conversation.conversation_id;
    const serverId = conversation.serverConversationId || await getLocalConversationServerId(id);
    try {
      if (!serverId) {
        setError("Черновик диалога сохранён на устройстве. Он будет создан на сервере после подключения.");
      } else {
        const remote = await mavikaApi.messages(serverId, null, 50);
        for (const message of remote.messages || []) {
          await saveIncomingMessage(id, message, profile?.user_id);
        }
        const last = (remote.messages || []).reduce((value, message) => Math.max(value, Number(message.sequence) || 0), 0);
        if (last > 0) {
          await mavikaApi.markConversationRead(serverId, last);
          await updateLocalReadCursor(id, last);
        }
      }
    } catch (e) {
      setError("Показана локальная история. Новые сообщения загрузятся при подключении.");
    }
    await refreshMessages(id);
    await refreshLocalConversations();
  };

  const startConversation = async friend => {
    setBusy(true);
    setError("");
    try {
      const existing = conversations.find(item => item.peerMavikaId === friend.mavika_id);
      let conversation = existing;
      if (!conversation) {
        conversation = await createLocalDirectConversation(friend.mavika_id);
      }
      await refreshLocalConversations();
      setShowFriendPicker(false);
      await openConversation(conversation);
      await syncPending(profile);
      await refreshLocalConversations();
      await refreshMessages(conversation.conversationId);
      const serverId = await getLocalConversationServerId(conversation.conversationId);
      if (serverId) setError("");
    } catch (e) {
      setError(e.message || "Не удалось подготовить диалог.");
    } finally {
      setBusy(false);
    }
  };

  const openPeerProfile = peerMavikaId => {
    const friend = friends.find(item => item.mavika_id === peerMavikaId);
    setProfilePreview(friend || { mavika_id: peerMavikaId });
  };

  const send = async () => {
    const body = draft.trim();
    if (!body || !selected || !profile?.user_id || busy) return;
    const conversationId = selected.conversationId || selected.conversation_id;
    setBusy(true);
    setError("");
    try {
      const clientOperationId = Crypto.randomUUID();
      await queueLocalMessage({
        conversationId, senderId: profile.user_id, body, clientOperationId
      });
      nearBottomRef.current = true;
      shouldScrollToEndRef.current = true;
      setDraft("");
      await refreshMessages(conversationId);
      await refreshLocalConversations();
      // The local message is already visible. Deliver it in the background so
      // a slow or unavailable server never blocks the composer.
      void syncPending(profile).then(async () => {
        await refreshMessages(conversationId);
        await refreshLocalConversations();
      }).catch(syncError => {
        setError(syncError.message || "Сообщение сохранено и будет отправлено при подключении.");
      });
    } catch (e) {
      setError(e.message || "Не удалось сохранить сообщение на устройстве.");
    } finally {
      setBusy(false);
    }
  };

  const retry = async message => {
    setBusy(true);
    try {
      await retryLocalMessage(message.clientOperationId);
      await syncPending(profile);
      const id = selected.conversationId || selected.conversation_id;
      await refreshMessages(id);
      await refreshLocalConversations();
    } finally {
      setBusy(false);
    }
  };

  const card = {
    padding: 14, borderRadius: 16,
    backgroundColor: theme.glassCard || theme.surface,
    borderWidth: 1, borderColor: theme.glassBorder || theme.line,
    gap: 8
  };
  const button = {
    minHeight: 42, borderRadius: 12, paddingHorizontal: 14,
    alignItems: "center", justifyContent: "center",
    backgroundColor: theme.primary
  };
  const secondary = { ...button, backgroundColor: theme.primarySoft };
  const input = {
    minHeight: 46, maxHeight: 120, flex: 1, borderRadius: 12,
    paddingHorizontal: 12, paddingVertical: 10, color: theme.ink,
    backgroundColor: theme.background, borderWidth: 1, borderColor: theme.line
  };

  return (
    <View style={{ gap: 14 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <Pressable onPress={onBack} style={{ width: 42, height: 42, borderRadius: 13, alignItems: "center", justifyContent: "center", backgroundColor: theme.glassCard || theme.surface, borderWidth: 1, borderColor: theme.glassBorder || theme.line }}>
          <MavikaIcon name="previous" size={19} color={theme.ink} />
        </Pressable>
        <View style={{ flex: 1, minHeight: 42, justifyContent: "center" }}>
          <Text style={{ color: theme.ink, fontSize: 20, fontWeight: "800" }}>Сообщения</Text>
          <Text style={{ color: theme.muted, fontSize: 11 }}>Переписки с друзьями</Text>
        </View>
        <Pressable onPress={initialize} disabled={loading || syncing} style={secondary}>
          <Text style={{ color: theme.primary, fontWeight: "800", fontSize: 12 }}>{error ? "Повторить" : "Обновить"}</Text>
        </Pressable>
      </View>

      {!profile ? (
        <View style={card}>
          <Text style={{ color: theme.ink, fontWeight: "800", fontSize: 15 }}>Нужен аккаунт MAVIKA</Text>
          <Text style={{ color: theme.muted, fontSize: 12, lineHeight: 18 }}>Сначала активируй аккаунт в разделе «Друзья». После этого здесь появятся личные переписки.</Text>
          <Pressable onPress={onBack} style={button}><Text style={{ color: "#FFFFFF", fontWeight: "800" }}>Вернуться</Text></Pressable>
        </View>
      ) : selected ? (
        <>
          <ScrollView style={{ maxHeight: 460 }} contentContainerStyle={{ gap: 9, paddingVertical: 4 }}>
            {messages.length ? messages.map(message => {
              const own = message.senderId === profile.user_id;
              return (
                <View key={message.clientOperationId} style={{ alignSelf: own ? "flex-end" : "flex-start", maxWidth: "88%", padding: 12, borderRadius: 15, backgroundColor: own ? theme.primarySoft : theme.glassCard || theme.surface, borderWidth: 1, borderColor: theme.glassBorder || theme.line, gap: 5 }}>
                  <Text style={{ color: theme.ink, fontSize: 14, lineHeight: 20 }}>{message.body}</Text>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 7 }}>
                    <Text style={{ color: theme.muted, fontSize: 10 }}>{timeLabel(message.createdAt)}</Text>
                    {message.status === "queued" ? <Text style={{ color: theme.muted, fontSize: 10 }}>Ожидает отправки</Text> : null}
                    {message.status === "failed" ? (
                      <Pressable onPress={() => retry(message)} disabled={busy}>
                        <Text style={{ color: theme.danger || theme.primary, fontSize: 10, fontWeight: "800" }}>Ошибка · Повторить</Text>
                      </Pressable>
                    ) : null}
                    {message.status === "sent" && own ? <Text style={{ color: theme.muted, fontSize: 10 }}>Отправлено</Text> : null}
                  </View>
                </View>
              );
            }) : <View style={{ ...card, alignItems: "center", paddingVertical: 24 }}>
              <Text style={{ color: theme.ink, fontWeight: "800" }}>Начало переписки</Text>
              <Text style={{ color: theme.muted, fontSize: 12 }}>Напиши первое сообщение.</Text>
            </View>}
          </ScrollView>
          <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 8 }}>
            <TextInput value={draft} onChangeText={setDraft} placeholder="Сообщение…" placeholderTextColor={theme.muted} multiline maxLength={4000} style={input} />
            <Pressable onPress={send} disabled={!draft.trim() || busy} style={{ ...button, minWidth: 52, opacity: !draft.trim() || busy ? 0.55 : 1 }}>
              {busy ? <ActivityIndicator color="#FFFFFF" /> : <MavikaIcon name="send" size={18} color="#FFFFFF" />}
            </Pressable>
          </View>
        </>
      ) : (
        <>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
            <Text style={{ color: theme.ink, fontSize: 15, fontWeight: "800" }}>Мои диалоги</Text>
            <Pressable onPress={() => setShowFriendPicker(value => !value)} style={{ ...button, minHeight: 42, paddingHorizontal: 14 }}>
              <Text style={{ color: "#FFFFFF", fontWeight: "800", fontSize: 12 }}>{showFriendPicker ? "Скрыть друзей" : "+ Новый диалог"}</Text>
            </Pressable>
          </View>
          {conversations.length ? conversations.map(conversation => (
            <Pressable key={conversation.conversationId} onPress={() => openConversation(conversation)} style={card}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                <View style={{ width: 40, height: 40, borderRadius: 14, backgroundColor: theme.primarySoft, alignItems: "center", justifyContent: "center" }}>
                  <MavikaIcon name="messages" size={19} color={theme.primary} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: theme.ink, fontWeight: "800" }}>{conversation.peerMavikaId}</Text>
                  <Text numberOfLines={1} style={{ color: theme.muted, fontSize: 12 }}>{conversation.lastMessage?.body || (conversation.syncStatus === "pending" ? "Ожидает подключения к серверу" : "Открой диалог")}</Text>
                </View>
                <Text style={{ color: theme.muted, fontSize: 10 }}>{timeLabel(conversation.updatedAt)}</Text>
              </View>
            </Pressable>
          )) : <View style={card}><Text style={{ color: theme.muted, fontSize: 12 }}>Пока нет переписок. Выбери друга ниже, чтобы начать разговор.</Text></View>}

          {showFriendPicker ? (
            <>
              <Text style={{ color: theme.ink, fontSize: 15, fontWeight: "800", marginTop: 4 }}>Выбери собеседника</Text>
              {friends.length ? friends.map(friend => (
                <View key={friend.mavika_id} style={{ ...card, flexDirection: "row", alignItems: "center", gap: 10 }}>
                  <Pressable onPress={() => setProfilePreview(friend)} style={{ flex: 1, minHeight: 44, flexDirection: "row", alignItems: "center", gap: 10 }}>
                    <View style={{ width: 42, height: 42, borderRadius: 15, backgroundColor: theme.primarySoft, alignItems: "center", justifyContent: "center" }}>
                      <MavikaIcon name="profile" size={20} color={theme.primary} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={{ color: theme.ink, fontWeight: "800" }}>{friend.display_name || friend.username || friend.mavika_id}</Text>
                      <Text style={{ color: theme.muted, fontSize: 11 }}>MAVIKA ID: {friend.mavika_id} · Профиль</Text>
                    </View>
                  </Pressable>
                  <Pressable onPress={() => startConversation(friend)} disabled={busy} style={{ ...secondary, minHeight: 40 }}>
                    <Text style={{ color: theme.primary, fontWeight: "800", fontSize: 12 }}>Написать</Text>
                  </Pressable>
                </View>
              )) : <View style={card}><Text style={{ color: theme.muted, fontSize: 12 }}>Сохранённых друзей пока нет. Нажми «Обновить» при подключении к серверу.</Text></View>}
            </>
          ) : null}
        </>
      )}

      {loading || syncing ? <ActivityIndicator color={theme.primary} /> : null}
      {error ? <View style={{ padding: 12, borderRadius: 12, backgroundColor: theme.primarySoft }}><Text style={{ color: theme.danger || theme.ink, fontSize: 12 }}>{error}</Text></View> : null}
      <View style={{ ...card, flexDirection: "row", alignItems: "flex-start" }}>
        <MavikaIcon name="shield" size={17} color={theme.primary} />
        <View style={{ flex: 1 }}>
          <Text style={{ color: theme.ink, fontSize: 12, fontWeight: "800" }}>Важно о приватности</Text>
          <Text style={{ color: theme.muted, fontSize: 11, lineHeight: 16 }}>Сообщения хранятся на устройстве в зашифрованном виде и передаются по HTTPS. На тестовом сервере текст хранится в открытом виде; сквозного шифрования пока нет.</Text>
        </View>
      </View>

      {selected ? (
        <Modal
          visible={Boolean(selected)}
          animationType="slide"
          presentationStyle="fullScreen"
          onRequestClose={() => setSelected(null)}
        >
          <View style={{ flex: 1, backgroundColor: theme.background, paddingHorizontal: 14, paddingTop: 34, paddingBottom: 12, gap: 12 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
              <Pressable
                onPress={() => setSelected(null)}
                style={{ width: 42, height: 42, borderRadius: 13, alignItems: "center", justifyContent: "center", backgroundColor: theme.glassCard || theme.surface, borderWidth: 1, borderColor: theme.glassBorder || theme.line }}
                accessibilityRole="button"
                accessibilityLabel="Назад к списку диалогов"
              >
                <MavikaIcon name="previous" size={19} color={theme.ink} />
              </Pressable>
              <Pressable
                onPress={() => openPeerProfile(selected?.peerMavikaId)}
                style={{ flex: 1, minHeight: 42, justifyContent: "center" }}
                accessibilityRole="button"
                accessibilityLabel="Открыть профиль собеседника"
              >
                <Text style={{ color: theme.ink, fontSize: 18, fontWeight: "800" }}>{selected?.peerMavikaId || "Личный диалог"}</Text>
                <Text style={{ color: theme.muted, fontSize: 11 }}>Личный диалог · Профиль</Text>
              </Pressable>
            </View>
            <ScrollView
            ref={messageListRef}
            style={{ flex: 1 }}
            contentContainerStyle={{ gap: 9, paddingVertical: 8, flexGrow: 1 }}
            showsVerticalScrollIndicator
            scrollEventThrottle={16}
            onScroll={event => {
              const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
              const distanceFromBottom = contentSize.height - (contentOffset.y + layoutMeasurement.height);
              nearBottomRef.current = distanceFromBottom <= 96;
            }}
            onContentSizeChange={() => {
              if (shouldScrollToEndRef.current || nearBottomRef.current) {
                messageListRef.current?.scrollToEnd({ animated: !shouldScrollToEndRef.current });
                shouldScrollToEndRef.current = false;
              }
            }}
          >
            {messages.length ? messages.map(message => {
              const own = message.senderId === profile.user_id;
              return (
                <View key={message.clientOperationId} style={{ alignSelf: own ? "flex-end" : "flex-start", maxWidth: "88%", padding: 12, borderRadius: 15, backgroundColor: own ? theme.primarySoft : theme.glassCard || theme.surface, borderWidth: 1, borderColor: theme.glassBorder || theme.line, gap: 5 }}>
                  <Text style={{ color: theme.ink, fontSize: 14, lineHeight: 20 }}>{message.body}</Text>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 7 }}>
                    <Text style={{ color: theme.muted, fontSize: 10 }}>{timeLabel(message.createdAt)}</Text>
                    {message.status === "queued" ? <Text style={{ color: theme.muted, fontSize: 10 }}>Ожидает отправки</Text> : null}
                    {message.status === "failed" ? (
                      <Pressable onPress={() => retry(message)} disabled={busy}>
                        <Text style={{ color: theme.danger || theme.primary, fontSize: 10, fontWeight: "800" }}>Ошибка · Повторить</Text>
                      </Pressable>
                    ) : null}
                    {message.status === "sent" && own ? <Text style={{ color: theme.muted, fontSize: 10 }}>Отправлено</Text> : null}
                  </View>
                </View>
              );
            }) : <View style={{ ...card, alignItems: "center", paddingVertical: 24 }}>
              <Text style={{ color: theme.ink, fontWeight: "800" }}>Начало переписки</Text>
              <Text style={{ color: theme.muted, fontSize: 12 }}>Напиши первое сообщение.</Text>
            </View>}
          </ScrollView>
          <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 8 }}>
            <TextInput value={draft} onChangeText={setDraft} placeholder="Сообщение…" placeholderTextColor={theme.muted} multiline maxLength={4000} style={input} />
            <Pressable onPress={send} disabled={!draft.trim() || busy} style={{ ...button, minWidth: 52, opacity: !draft.trim() || busy ? 0.55 : 1 }}>
              {busy ? <ActivityIndicator color="#FFFFFF" /> : <MavikaIcon name="send" size={18} color="#FFFFFF" />}
            </Pressable>
          </View>
            {error ? <View style={{ padding: 10, borderRadius: 12, backgroundColor: theme.primarySoft }}><Text style={{ color: theme.danger || theme.ink, fontSize: 12 }}>{error}</Text></View> : null}
          </View>
        </Modal>
      ) : null}
      <Modal visible={Boolean(profilePreview)} transparent animationType="fade" onRequestClose={() => setProfilePreview(null)}>
        <View style={{ flex: 1, justifyContent: "center", padding: 22, backgroundColor: "rgba(10, 20, 18, 0.48)" }}>
          <Pressable onPress={() => setProfilePreview(null)} style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }} accessibilityRole="button" accessibilityLabel="Закрыть карточку пользователя" />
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
                <Text style={{ color: theme.primary, fontSize: 11, fontWeight: "800" }}>Контакт MAVIKA</Text>
              </View>
            </View>
            <Text style={{ color: theme.muted, fontSize: 12, lineHeight: 18, textAlign: "center" }}>
              Здесь будет отображаться только та информация профиля, которую пользователь разрешил показывать другим.
            </Text>
            <Pressable disabled={busy} onPress={async () => {
              const peer = profilePreview;
              setProfilePreview(null);
              if (peer?.mavika_id) await startConversation(peer);
            }} style={{ minHeight: 48, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: theme.primary, opacity: busy ? 0.6 : 1 }}>
              <Text style={{ color: theme.primaryText || "#FFFFFF", fontWeight: "800" }}>Открыть переписку</Text>
            </Pressable>
            <Pressable onPress={() => setProfilePreview(null)} style={{ minHeight: 44, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: theme.primarySoft }}>
              <Text style={{ color: theme.primary, fontWeight: "800" }}>Закрыть</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </View>
  );
}
