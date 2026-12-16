import React from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { ConcentricRectangle, Host, Mask, Rectangle, ZStack } from '@expo/ui/swift-ui';
import { foregroundStyle, luminanceToAlpha, padding } from '@expo/ui/swift-ui/modifiers';
import { useSheetHeaderColor } from './SheetHeader';

export default function SmallNativeSheetOutline() {
  const borderColor = useSheetHeaderColor();
  if (Platform.OS !== 'ios') return null;

  // Older iOS sheets meet the bottom edge of the screen.
  if (parseInt(Platform.Version, 10) < 26) {
    return <View pointerEvents="none" style={[styles.outline, { borderWidth: 1, borderColor }]} />;
  }

  // SwiftUI resolves both shapes against the same container. The black inset
  // cuts out the center of the mask so the controls beneath stay visible.
  return <View pointerEvents="none" accessibilityElementsHidden style={styles.outline}>
    <Host style={StyleSheet.absoluteFill} ignoreSafeArea="all">
      <Mask>
        <Rectangle modifiers={[foregroundStyle(borderColor)]} />
        <Mask.Content>
          <ZStack modifiers={[luminanceToAlpha()]}>
            <ConcentricRectangle modifiers={[foregroundStyle('#FFFFFF')]} />
            <ConcentricRectangle modifiers={[foregroundStyle('#000000'), padding({ all: 1 })]} />
          </ZStack>
        </Mask.Content>
      </Mask>
    </Host>
  </View>;
}

const styles = StyleSheet.create({
  outline: { ...StyleSheet.absoluteFill, zIndex: 3 },
});
