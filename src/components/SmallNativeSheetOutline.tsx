import React from 'react';
import { Platform, StyleSheet, View, type ViewProps } from 'react-native';
import { requireNativeView, requireOptionalNativeModule } from 'expo';
import { useSheetHeaderColor } from './SheetHeader';

const moduleName = 'TrustlessSheetOutline';
const NativeOutline = Platform.OS === 'ios' && requireOptionalNativeModule(moduleName)
  ? requireNativeView<ViewProps & { strokeColor: string }>(moduleName)
  : null;

export default function SmallNativeSheetOutline() {
  const borderColor = useSheetHeaderColor();
  if (Platform.OS !== 'ios') return null;

  // Older binaries can still show straight edges clipped by the native sheet.
  if (!NativeOutline) {
    return <View pointerEvents="none" accessibilityElementsHidden
      style={[styles.outline, { borderWidth: 1, borderColor }]} />;
  }
  return <NativeOutline pointerEvents="none" accessibilityElementsHidden
    style={styles.outline} strokeColor={borderColor} />;
}

const styles = StyleSheet.create({
  outline: { ...StyleSheet.absoluteFill, zIndex: 3 },
});
