import React from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import TerminalSheetHeader from '../screens/TerminalSheetHeader';
import { Text } from './StyledText';
import { useTheme } from '../contexts/ThemeContext';

export default function TerminalNotice({ title, message, dismiss }: { title: string; message: string; dismiss: () => void }) {
  const { theme } = useTheme();
  return <>
    <TerminalSheetHeader title={title} closeLabel="Dismiss message" onClose={dismiss} />
    <ScrollView contentContainerStyle={styles.content}>
      <Text style={{ color: theme.colors.primary, fontFamily: 'SpaceMono-Regular', fontSize: 15 }}>{message}</Text>
    </ScrollView>
  </>;
}

const styles = StyleSheet.create({ content: { paddingHorizontal: 24, paddingTop: 16, paddingBottom: 32 } });
