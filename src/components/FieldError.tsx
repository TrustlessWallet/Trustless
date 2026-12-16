import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useTheme } from '../contexts/ThemeContext';
import { Text } from './StyledText';

export function FieldError({ message }: { message: string }) {
  const { theme } = useTheme();
  return (
    <View style={styles.row}>
      <Feather
        accessible={false}
        name="alert-circle"
        size={16}
        color={theme.colors.primary}
        style={styles.icon}
      />
      <Text
        accessibilityRole="alert"
        accessibilityLiveRegion="polite"
        allowFontScaling
        maxFontSizeMultiplier={1.6}
        style={styles.text}
      >
        {message}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-start', marginTop: 8, gap: 8 },
  icon: { marginTop: 2 },
  text: { flex: 1, fontSize: 13, lineHeight: 20 },
});
