import React, { useMemo, useState } from "react";
import { Alert, Pressable, Text, TextInput, View } from "react-native";
import { MavikaIcon } from "../components/MavikaUI";

const FILTERS = [
  { key: "friends", label: "Мои друзья" },
  { key: "incoming", label: "Входящие" },
  { key: "outgoing", label: "Отправленные" }
];

export default function FriendsScreen({ theme, onBack }) {
  const [activeFilter, setActiveFilter] = useState("friends");
  const [mavikaId, setMavikaId] = useState("");
  const normalizedId = useMemo(
    () => mavikaId.toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 10),
    [mavikaId]
  );
  const validId = /^MVK-[A-Z0-9]{6}$/.test(normalizedId);

  const submitSearch = () => {
    if (!validId) {
      Alert.alert("Проверь MAVIKA ID", "Введи идентификатор в формате MVK-XXXXXX.");
      return;
    }
    Alert.alert(
      "Сетевой модуль пока не подключён",
      "ID выглядит корректно, но поиск и отправка запроса станут доступны после подключения Online Core. Запрос не отправлен."
    );
  };

  const emptyContent = {
    friends: {
      icon: "friends",
      title: "Здесь появятся твои друзья",
      copy: "Добавляй людей по их MAVIKA ID. Контакт появится в списке только после взаимного подтверждения."
    },
    incoming: {
      icon: "inbox",
      title: "Входящих запросов пока нет",
      copy: "Когда кто-нибудь отправит тебе запрос и Online Core будет подключён, он появится здесь."
    },
    outgoing: {
      icon: "send",
      title: "Отправленных запросов пока нет",
      copy: "Запросы, которые ты отправишь, будут отображаться здесь до ответа пользователя."
    }
  }[activeFilter];

  return (
    <View style={{ gap: 18 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <Pressable
          onPress={onBack}
          accessibilityRole="button"
          accessibilityLabel="Назад к общему пространству"
          hitSlop={10}
          style={{ width: 42, height: 42, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: theme.glassCard || theme.surface, borderWidth: 1, borderColor: theme.glassBorder || theme.line }}
        >
          <MavikaIcon name="previous" size={20} color={theme.ink} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={{ color: theme.ink, fontSize: 24, fontWeight: "800" }}>Друзья</Text>
          <Text style={{ color: theme.muted, fontSize: 12, marginTop: 3 }}>Твои контакты в MAVIKA</Text>
        </View>
        <View style={{ width: 42, height: 42, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: theme.primarySoft }}>
          <MavikaIcon name="friends" size={21} color={theme.primary} />
        </View>
      </View>

      <View style={{ padding: 16, borderRadius: 20, backgroundColor: theme.glassCard || theme.surface, borderWidth: 1, borderColor: theme.glassBorder || theme.line, gap: 12 }}>
        <View style={{ gap: 4 }}>
          <Text style={{ color: theme.ink, fontSize: 16, fontWeight: "800" }}>Добавить друга</Text>
          <Text style={{ color: theme.muted, fontSize: 12, lineHeight: 18 }}>Найди человека по его уникальному MAVIKA ID. Номер телефона и доступ к контактам не требуются.</Text>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, minHeight: 50, borderRadius: 14, borderWidth: 1, borderColor: theme.line, backgroundColor: theme.background }}>
          <MavikaIcon name="search" size={18} color={theme.muted} />
          <TextInput
            value={mavikaId}
            onChangeText={setMavikaId}
            placeholder="MVK-XXXXXX"
            placeholderTextColor={theme.muted}
            autoCapitalize="characters"
            autoCorrect={false}
            maxLength={10}
            returnKeyType="search"
            onSubmitEditing={submitSearch}
            accessibilityLabel="MAVIKA ID друга"
            style={{ flex: 1, color: theme.ink, fontSize: 15, paddingVertical: 10 }}
          />
          {mavikaId.length > 0 ? (
            <Pressable onPress={() => setMavikaId("")} accessibilityRole="button" accessibilityLabel="Очистить MAVIKA ID" hitSlop={8}>
              <MavikaIcon name="delete" size={17} color={theme.muted} />
            </Pressable>
          ) : null}
        </View>
        <Pressable
          onPress={submitSearch}
          accessibilityRole="button"
          accessibilityLabel="Найти друга"
          style={({ pressed }) => ({ minHeight: 48, borderRadius: 14, alignItems: "center", justifyContent: "center", flexDirection: "row", gap: 8, backgroundColor: theme.primary, opacity: pressed ? 0.86 : 1 })}
        >
          <MavikaIcon name="userPlus" size={17} color={theme.primaryText || "#FFFFFF"} />
          <Text style={{ color: theme.primaryText || "#FFFFFF", fontSize: 14, fontWeight: "800" }}>Найти друга</Text>
        </Pressable>
      </View>

      <View style={{ flexDirection: "row", padding: 4, borderRadius: 15, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.line, gap: 3 }}>
        {FILTERS.map(filter => {
          const selected = activeFilter === filter.key;
          return (
            <Pressable
              key={filter.key}
              onPress={() => setActiveFilter(filter.key)}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              style={{ flex: 1, minHeight: 42, paddingHorizontal: 4, borderRadius: 11, alignItems: "center", justifyContent: "center", backgroundColor: selected ? theme.primarySoft : "transparent" }}
            >
              <Text numberOfLines={1} adjustsFontSizeToFit style={{ color: selected ? theme.primary : theme.muted, fontSize: 11, fontWeight: selected ? "800" : "600" }}>{filter.label}</Text>
            </Pressable>
          );
        })}
      </View>

      <View style={{ alignItems: "center", paddingHorizontal: 20, paddingTop: 18, paddingBottom: 22, borderRadius: 20, backgroundColor: theme.glassCard || theme.surface, borderWidth: 1, borderColor: theme.glassBorder || theme.line, gap: 10 }}>
        <View style={{ width: 58, height: 58, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: theme.primarySoft }}>
          <MavikaIcon name={emptyContent.icon} size={26} color={theme.primary} />
        </View>
        <Text style={{ color: theme.ink, fontSize: 16, fontWeight: "800", textAlign: "center" }}>{emptyContent.title}</Text>
        <Text style={{ color: theme.muted, fontSize: 12, lineHeight: 19, textAlign: "center" }}>{emptyContent.copy}</Text>
      </View>

      <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 10, padding: 13, borderRadius: 15, backgroundColor: theme.primarySoft }}>
        <MavikaIcon name="shield" size={18} color={theme.primary} />
        <View style={{ flex: 1, gap: 3 }}>
          <Text style={{ color: theme.ink, fontSize: 12, fontWeight: "800" }}>Приватность под контролем</Text>
          <Text style={{ color: theme.muted, fontSize: 11, lineHeight: 17 }}>Дружба — только по взаимному согласию. Пока сетевой модуль не подключён, поиск и запросы не отправляются, а личные данные остаются на устройстве.</Text>
        </View>
      </View>
    </View>
  );
}
