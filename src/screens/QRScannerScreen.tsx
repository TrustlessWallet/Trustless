import React, { useMemo, useRef } from 'react';
import { View, StyleSheet, TouchableOpacity, ActivityIndicator } from 'react-native';
import { Text } from '../components/StyledText';
import { Feather } from '@expo/vector-icons';
import { useScannerAccess } from '../hooks/useScannerAccess';
import { CameraView, BarcodeScanningResult } from 'expo-camera';
import { useNavigation, useRoute, RouteProp } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { RootStackParamList } from '../types';
import { useTheme } from '../contexts/ThemeContext'; 
import { Theme } from '../constants/theme'; 

type QRScannerScreenNavigationProp = NativeStackNavigationProp<RootStackParamList, 'QRScanner'>;
type QRScannerScreenRouteProp = RouteProp<RootStackParamList, 'QRScanner'>;

export const QRScannerView = ({ onScanSuccess, onClose, preserveScheme }: { preserveScheme?: boolean; onScanSuccess: (value: string) => void; onClose: () => void }) => {
  const { permission, ask, busy, action, error } = useScannerAccess();
  const isScannedRef = useRef(false);
  const { theme } = useTheme(); 
  const styles = useMemo(() => getStyles(theme), [theme]); 

  const handleBarCodeScanned = (scanningResult: BarcodeScanningResult) => {
    if (isScannedRef.current || !scanningResult.data.trim()) return;
    isScannedRef.current = true;
    
    const address = preserveScheme ? scanningResult.data.trim() : scanningResult.data.trim().replace(/^bitcoin:/i, '');
    onScanSuccess(address);
    onClose();
  };

  if (!permission) {
    return (
      <View style={styles.container}>
        <ActivityIndicator color={theme.colors.bitcoin} />
      </View>
    );
  }

  if (!permission.granted) {
    return (
      <View style={styles.container}>
        <Text style={styles.permissionText}>{error || 'Allow camera access to scan QR codes.'}</Text>
        <TouchableOpacity style={styles.permissionButton} accessibilityRole="button" disabled={busy} onPress={ask}>
          <View style={styles.buttonContentRowCentered}>
            <Feather name="camera" size={18} color={theme.colors.inversePrimary} />
            <Text style={styles.permissionButtonText}>{action}</Text>
          </View>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <CameraView
        onBarcodeScanned={handleBarCodeScanned}
        barcodeScannerSettings={{
          barcodeTypes: ["qr"],
        }}
        facing="back"
        style={{ flex: 1, width: '100%' }}
      />
      <View pointerEvents="none" style={styles.overlay}>
        <View style={styles.scanBox} />
        <Text style={styles.scanText}>Scan a QR code</Text>
      </View>
    </View>
  );
};

const getStyles = (theme: Theme) => StyleSheet.create({
  container: { 
    flex: 1, 
    backgroundColor: theme.colors.background, 
    justifyContent: 'center', 
    alignItems: 'center', 
  },
  permissionText: { 
    color: theme.colors.primary, 
    textAlign: 'center', 
    fontSize: 18, 
    marginBottom: 20, 
  },
  permissionButton: { 
    backgroundColor: theme.colors.primary, 
    paddingVertical: 12, 
    paddingHorizontal: 16, 
    borderRadius: 8 
  },
  permissionButtonText: { 
    color: theme.colors.inversePrimary, 
    fontSize: 16, 
    fontWeight: '600' 
  },
  buttonContentRowCentered: { 
    flexDirection: 'row', 
    alignItems: 'center', 
    justifyContent: 'center', 
    gap: 8 
  },
  overlay: { 
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    justifyContent: 'center', 
    alignItems: 'center', 
  },
  scanBox: { 
    width: 280, 
    height: 280, 
    borderWidth: 2, 
    borderColor: '#fff', 
    opacity: 0.7, 
    borderRadius: 12, 
  },
  scanText: { 
    color: '#fff', 
    marginTop: 20, 
    fontSize: 16, 
  },
});

const QRScannerScreen = () => {
  const navigation = useNavigation<QRScannerScreenNavigationProp>();
  const route = useRoute<QRScannerScreenRouteProp>();
  return <QRScannerView preserveScheme={route.params.preserveScheme} onScanSuccess={route.params.onScanSuccess} onClose={() => navigation.goBack()} />;
};
export default QRScannerScreen;