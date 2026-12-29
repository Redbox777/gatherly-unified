import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator, Pressable, ScrollView, Text, TextInput, View
} from "react-native";
import * as Crypto from "expo-crypto";
import { MavikaIcon } from "../components/MavikaUI";
import { getSessionProfile, mavikaApi } from "../services/MavikaApi";
import {
  getPendingMessageOperations, listLocalConversations, listLocalMessages,
  markLocalMessageFailed, markLocalMessageSent, queueLocalMessage,
  recordMessageRetry, retryLocalMessage, saveIncomingMessage,
  saveLocalConversation, updateLocalReadCursor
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
  const [selected, setSelected] = useState(null);
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const syncLock = useRef(false);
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
      const pending = await getPendingMessageOperations(20);
      for (const operation of pending) {
        try {
          const result = await mavikaApi.sendMessage(
            operation.payload.conversation_id,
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
      const local = await refreshLocalConversations();
      const current = await getSessionProfile();
      setProfile(current);
      if (!current) {
        setLoading(false);
        return;
      }
      try {
        const remote = await mavikaApi.conversations();
        for (const conversation of remote) await saveLocalConversation(conversation);
        await refreshLocalConversations();
        const friendRows = await mavikaApi.friends();
        setFriends(Array.isArray(friendRows) ? friendRows : []);
        await syncPending(current);
      } catch (networkError) {
        setError("Нет связи с сервером. Сохранённые диалоги доступны, отправка продолжится при подключении.");
        if (!local.length) setFriends([]);
      }
    } catch (e) {
      setError(e.message || "Не удалось открыть сообщения.");
    } finally {
      setLoading(false);
    }
  }, [refreshLocalConversations, syncPending]);

  useEffect(() => { initialize(); }, [initialize]);

  const openConversation = async conversation => {
    setSelected(conversation);
    setError("");
    await refreshMessages(conversation.conversationId || conversation.conversation_id);
    const id = conversation.conversationId || conversation.conversation_id;
    try {
      const remote = await mavikaApi.messages(id, null, 50);
      for (const message of remote.messages || []) {
        await saveIncomingMessage(id, message, profile?.user_id);
      }
      const last = (remote.messages || []).reduce((value, message) => Math.max(value, Number(message.sequence) || 0), 0);
      if (last > 0) {
        await mavikaApi.markConversationRead(id, last);
        await updateLocalReadCursor(id, last);
      }
    } catch (e) {
      if (!e.status) setError("Показана локальная история. Новые сообщения загрузятся при подключении.");
    }
    await refreshMessages(id);
    await refreshLocalConversations();
  };

  const startConversation = async friend => {
    setBusy(true);
    setError("");
    try {
      const conversation = await mavikaApi.openDirectConversation(friend.mavika_id);
      await saveLocalConversation(conversation);
      await refreshLocalConversations();
      await openConversation({
        conversationId: conversation.conversation_id,
        peerMavikaId: conversation.peer_mavika_id
      });
    } catch (e) {
      setError(e.message || "Не удалось открыть диалог. Для создания нового диалога нужен интернет.");
    } finally {
      setBusy(false);
    }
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
      setDraft("");
      await refreshMessages(conversationId);
      await refreshLocalConversations();
      await syncPending(profile);
      await refreshMessages(conversationId);
      await refreshLocalConversations();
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
        <Pressable onPress={selected ? () => setSelected(null) : onBack} style={{ width: 42, height: 42, borderRadius: 13, alignItems: "center", justifyContent: "center", backgroundColor: theme.glassCard || theme.surface, borderWidth: 1, borderColor: theme.glassBorder || theme.line }}>
          <MavikaIcon name="previous" size={19} color={theme.ink} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={{ color: theme.ink, fontSize: 20, fontWeight: "800" }}>{selected ? selected.peerMavikaId : "Сообщения"}</Text>
          <Text style={{ color: theme.muted, fontSize: 11 }}>{selected ? "Личный диалог" : "Переписки с друзьями"}</Text>
        </View>
        <Pressable onPress={initialize} disabled={loading || syncing} style={secondary}>
          <Text style={{ color: theme.primary, fontWeight: "800", fontSize: 12 }}>Обновить</Text>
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
          <Text style={{ color: theme.ink, fontSize: 15, fontWeight: "800" }}>Мои диалоги</Text>
          {conversations.length ? conversations.map(conversation => (
            <Pressable key={conversation.conversationId} onPress={() => openConversation(conversation)} style={card}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                <View style={{ width: 40, height: 40, borderRadius: 14, backgroundColor: theme.primarySoft, alignItems: "center", justifyContent: "center" }}>
                  <MavikaIcon name="messages" size={19} color={theme.primary} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: theme.ink, fontWeight: "800" }}>{conversation.peerMavikaId}</Text>
                  <Text numberOfLines={1} style={{ color: theme.muted, fontSize: 12 }}>{conversation.lastMessage?.body || "Открой диалог"}</Text>
                </View>
                <Text style={{ color: theme.muted, fontSize: 10 }}>{timeLabel(conversation.updatedAt)}</Text>
              </View>
            </Pressable>
          )) : <View style={card}><Text style={{ color: theme.muted, fontSize: 12 }}>Пока нет переписок. Выбери друга ниже, чтобы начать разговор.</Text></View>}

          <Text style={{ color: theme.ink, fontSize: 15, fontWeight: "800", marginTop: 4 }}>Начать разговор</Text>
          {friends.length ? friends.map(friend => (
            <Pressable key={friend.mavika_id} onPress={() => startConversation(friend)} disabled={busy} style={card}>
              <View style={{ flexDirection: "row", alignItems: "center" }}>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: theme.ink, fontWeight: "800" }}>{friend.mavika_id}</Text>
                  <Text style={{ color: theme.muted, fontSize: 11 }}>Друг MAVIKA</Text>
                </View>
                <Text style={{ color: theme.primary, fontWeight: "800" }}>Написать →</Text>
              </View>
            </Pressable>
          )) : <View style={card}><Text style={{ color: theme.muted, fontSize: 12 }}>Список друзей загрузится при подключении к серверу.</Text></View>}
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
    </View>
  );
}
