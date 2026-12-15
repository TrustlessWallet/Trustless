import { StyledInput } from './StyledInput';
import React from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useTheme } from '../contexts/ThemeContext';

export function TerminalSearchInput({
  label,
  value,
  onChangeText,
  onFocus,
  onBlur,
  compact = false,
  disabled = false,
  searching = false,
  onSubmit,
}: {
  disabled?: boolean;
  searching?: boolean;
  onSubmit?: () => void;
  onBlur?: () => void;
  onFocus?: () => void;
  compact?: boolean;
  label: string;
  value: string;
  onChangeText: (value: string) => void;
}) {
  const { theme } = useTheme();
  return (
    <View style={{ paddingHorizontal: 24, paddingTop: compact ? 0 : 8, paddingBottom: compact ? 4 : 8 }}>
      <StyledInput
        editable={!disabled}
        accessibilityLabel={label}
        placeholder={label}
        value={value}
        onChangeText={onChangeText}
        containerStyle={compact ? { height: 44 } : undefined}
        onSubmitEditing={onSubmit}
        onFocus={onFocus}
        onBlur={onBlur}
        autoCorrect={false}
        autoCapitalize="none"
        returnKeyType="search"
        maxLength={128}
        rightElement={
          onSubmit ? (
            <Pressable
              accessibilityRole="button"
              disabled={disabled}
              accessibilityState={{ busy: searching, disabled }}
              accessibilityLabel="Search address"
              onPress={onSubmit}
              style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}
            >
              {searching ? (
                <ActivityIndicator color={theme.colors.primary} />
              ) : (
                <Feather name="search" size={18} color={theme.colors.muted} />
              )}
            </Pressable>
          ) : value ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Clear ${label.toLowerCase()}`}
              onPress={() => onChangeText('')}
              style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}
            >
              <Feather name="x" size={18} color={theme.colors.muted} />
            </Pressable>
          ) : (
            <Feather name="search" size={18} color={theme.colors.muted} />
          )
        }
      />
    </View>
  );
}
