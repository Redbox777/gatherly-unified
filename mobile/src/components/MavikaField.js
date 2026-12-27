import React, { useState } from "react";
import { StyleSheet, Text, TextInput, View } from "react-native";
import { MAVIKA_DESIGN } from "../theme/MavikaDesignSystem";

/**
 * Reusable, controlled MAVIKA field.
 *
 * Supported kinds: text, search, multiline, date, time.
 * Date/time are text-entry fields only; callers own parsing and picker UX.
 */
export function MavikaField({
  label,
  value,
  onChangeText,
  theme,
  kind = "text",
  placeholder,
  helperText,
  error,
  disabled = false,
  required = false,
  accessibilityLabel,
  accessibilityHint,
  keyboardType,
  multiline,
  numberOfLines = 4,
  maxLength,
  autoCapitalize = "sentences",
  secureTextEntry = false,
  onBlur,
  onFocus,
  onSubmitEditing,
  returnKeyType,
  style,
  inputStyle,
  testID
}) {
  const [focused, setFocused] = useState(false);
  const isMultiline = multiline ?? kind === "multiline";
  const isDisabled = Boolean(disabled);
  const hasError = Boolean(error);
  const resolvedKeyboard = keyboardType || (
    kind === "date" || kind === "time" ? "numbers-and-punctuation" : "default"
  );
  const resolvedAutoCapitalize = kind === "search" ? "none" : autoCapitalize;
  const resolvedReturnKeyType = returnKeyType || (kind === "search" ? "search" : undefined);
  const borderColor = hasError
    ? theme.danger
    : focused
      ? theme.primary
      : theme.line;
  const supportingText = hasError ? error : helperText;

  return (
    <View style={[fieldStyles.container, style]}>
      {label ? (
        <Text style={[fieldStyles.label, { color: theme.ink }]}>
          {label}
          {required ? <Text style={{ color: theme.danger }}> *</Text> : null}
        </Text>
      ) : null}
      <TextInput
        testID={testID}
        value={value == null ? "" : String(value)}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={theme.muted}
        editable={!isDisabled}
        selectTextOnFocus={!isDisabled}
        multiline={isMultiline}
        numberOfLines={isMultiline ? numberOfLines : 1}
        maxLength={maxLength}
        keyboardType={resolvedKeyboard}
        autoCapitalize={resolvedAutoCapitalize}
        secureTextEntry={secureTextEntry}
        returnKeyType={resolvedReturnKeyType}
        onSubmitEditing={onSubmitEditing}
        onFocus={() => {
          setFocused(true);
          onFocus?.();
        }}
        onBlur={() => {
          setFocused(false);
          onBlur?.();
        }}
        accessibilityLabel={accessibilityLabel || label}
        accessibilityHint={accessibilityHint}
        accessibilityState={{ disabled: isDisabled }}
        accessibilityInvalid={hasError}
        selectionColor={theme.primary}
        textAlignVertical={isMultiline ? "top" : "center"}
        style={[
          fieldStyles.input,
          {
            minHeight: isMultiline ? 112 : MAVIKA_DESIGN.control.minHeight,
            backgroundColor: isDisabled ? theme.surfaceSoft : theme.surface,
            color: isDisabled ? theme.muted : theme.ink,
            borderColor,
            opacity: isDisabled ? 0.72 : 1
          },
          isMultiline && fieldStyles.multiline,
          inputStyle
        ]}
      />
      {supportingText ? (
        <Text
          accessibilityRole={hasError ? "alert" : undefined}
          style={[
            fieldStyles.supporting,
            { color: hasError ? theme.danger : theme.muted }
          ]}
        >
          {supportingText}
        </Text>
      ) : null}
    </View>
  );
}

const fieldStyles = StyleSheet.create({
  container: {
    width: "100%",
    marginBottom: MAVIKA_DESIGN.space.md
  },
  label: {
    fontSize: MAVIKA_DESIGN.type.size.body,
    lineHeight: 20,
    fontWeight: MAVIKA_DESIGN.type.weight.semibold,
    marginBottom: MAVIKA_DESIGN.space.xs
  },
  input: {
    width: "100%",
    borderWidth: 1,
    borderRadius: MAVIKA_DESIGN.radius.control,
    paddingHorizontal: MAVIKA_DESIGN.space.md,
    paddingVertical: MAVIKA_DESIGN.space.sm,
    fontSize: MAVIKA_DESIGN.type.size.body,
    lineHeight: 20
  },
  multiline: {
    paddingTop: MAVIKA_DESIGN.space.md,
    paddingBottom: MAVIKA_DESIGN.space.md
  },
  supporting: {
    fontSize: MAVIKA_DESIGN.type.size.caption,
    lineHeight: 16,
    marginTop: MAVIKA_DESIGN.space.xs
  }
});
