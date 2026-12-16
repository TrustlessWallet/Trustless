import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Marker } from 'react-native-maps';
import { Text } from '../StyledText';

export default function ClusterMarker({ coordinate, pointCount, onPress, theme }: any) {
  return (
    <Marker
      accessibilityRole="button"
      accessibilityLabel={`Zoom in to ${pointCount} places`}
      coordinate={coordinate}
      onPress={onPress}
    >
      <View style={[styles.cluster, { borderColor: theme.colors.background, backgroundColor: theme.colors.bitcoin }]}>
        <Text style={styles.text}>
          {pointCount > 99 ? '99+' : pointCount}
        </Text>
      </View>
    </Marker>
  );
}

const styles = StyleSheet.create({
  cluster: {
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: 2.5,
    justifyContent: 'center',
    alignItems: 'center',
  },
  text: {
    fontSize: 14,
    color: '#000000',
    fontFamily: 'SpaceMono-Bold',
  },
});