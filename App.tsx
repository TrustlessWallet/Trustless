import React, { useState, useEffect, useRef } from 'react';
import { Pressable, StatusBar, LogBox, View, Image, Text, TextInput, Animated } from 'react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import AppNavigator from './src/navigation/AppNavigator';
import { TerminalProProvider } from './src/contexts/TerminalProContext';
import { WalletProvider } from './src/contexts/WalletContext';
import { ThemeProvider, useTheme } from './src/contexts/ThemeContext';
import { WalletModeProvider } from './src/contexts/WalletModeContext';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { setNetwork, onNetworkChange } from './src/constants/network';
import {
  useFonts,
  SpaceMono_400Regular,
  SpaceMono_400Regular_Italic,
  SpaceMono_700Bold,
  SpaceMono_700Bold_Italic,
} from '@expo-google-fonts/space-mono';
import * as Font from 'expo-font';
import { Feather } from '@expo/vector-icons';
import 'react-native-get-random-values';

import './shim';

import { registerRootComponent } from 'expo';
import { dbHasWallets, initDatabase } from './src/services/database';
import { restoreOnboardingSeen } from './src/services/onboardingSeen';
import PrivacySwitcherOverlay from './src/components/PrivacySwitcherOverlay';


interface TextWithDefaultProps extends Text { defaultProps?: { allowFontScaling?: boolean }; }
interface TextInputWithDefaultProps extends TextInput { defaultProps?: { allowFontScaling?: boolean }; }

((Text as unknown) as TextWithDefaultProps).defaultProps = ((Text as unknown) as TextWithDefaultProps).defaultProps || {};
((Text as unknown) as TextWithDefaultProps).defaultProps!.allowFontScaling = false;

((TextInput as unknown) as TextInputWithDefaultProps).defaultProps = ((TextInput as unknown) as TextInputWithDefaultProps).defaultProps || {};
((TextInput as unknown) as TextInputWithDefaultProps).defaultProps!.allowFontScaling = false;

LogBox.ignoreLogs(['Setting a timer', 'AsyncStorage has been extracted']);

const queryClient = new QueryClient();
const NETWORK_PREF_KEY = '@network_preference';
const THEME_PREF_KEY = '@app_theme_preference';

const ThemedStatusBar = () => {
  const { isDark, theme } = useTheme();
  return (
    <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} backgroundColor={isDark ? '#000000' : theme.colors.background} />
  );
};


export default function App() {
  const [initialIsDark, setInitialIsDark] = useState(false);
  const [splashIsDark, setSplashIsDark] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [startup, setStartup] = useState<'loading' | 'ready' | 'failed'>('loading');
  const dbInitialized = useRef(false);
  const [appKey, setAppKey] = useState(0);

  const [showLaunchOverlay, setShowLaunchOverlay] = useState(true);
  const [navBootReady, setNavBootReady] = useState(false);

  const launchOpacity = useRef(new Animated.Value(1)).current;

  const [fontsLoaded, fontError] = useFonts({
    'SpaceMono-Regular': SpaceMono_400Regular,
    'SpaceMono-Italic': SpaceMono_400Regular_Italic,
    'SpaceMono-Bold': SpaceMono_700Bold,
    'SpaceMono-BoldItalic': SpaceMono_700Bold_Italic,
  });

  useEffect(() => {
    let current = true;
    let unsubscribe: (() => void) | undefined;
    const prepareApp = async () => {
      try {
        if (!dbInitialized.current) {
          await initDatabase();
          dbInitialized.current = true;
        }
        await restoreOnboardingSeen(dbHasWallets).catch(error => console.warn('Could not restore onboarding preference:', error));
        await Font.loadAsync(Feather.font).catch(() => console.warn('Could not load icons.'));
        const [savedNetwork, savedTheme] = await Promise.all([
          AsyncStorage.getItem(NETWORK_PREF_KEY),
          AsyncStorage.getItem(THEME_PREF_KEY).catch(() => null),
        ]);
        if (!current) return;
        setNetwork(savedNetwork === 'testnet' ? 'testnet' : 'mainnet');
        setInitialIsDark(savedTheme === 'dark');
        setSplashIsDark(savedTheme === 'dark');
        // Subscribe after restoration so the initial read cannot trigger a second boot.
        unsubscribe = onNetworkChange(() => {
          launchOpacity.setValue(1);
          setShowLaunchOverlay(true);
          setNavBootReady(false);
          setAppKey(prev => prev + 1);
          void AsyncStorage.getItem(THEME_PREF_KEY).then(value => {
            if (current) setSplashIsDark(value === 'dark');
          }).catch(() => {});
        });
        setStartup('ready');
      } catch {
        if (current) setStartup('failed');
      }
    };
    void prepareApp();
    return () => { current = false; unsubscribe?.(); };
  }, [attempt, launchOpacity]);

  useEffect(() => {
    const appReady = (fontsLoaded || fontError) && startup === 'ready' && navBootReady;
    if (!appReady) return;

    const fade = Animated.timing(launchOpacity, { toValue: 0, duration: 300, useNativeDriver: true });
    fade.start(({ finished }) => {
      if (finished) setShowLaunchOverlay(false);
    });

    return () => fade.stop();
  }, [fontsLoaded, fontError, startup, navBootReady, launchOpacity]);


  if (startup === 'failed') {
    return (
      <View style={{ flex: 1, backgroundColor: '#ffffff', padding: 32, alignItems: 'center', justifyContent: 'center' }}>
        <Text accessibilityRole="alert" style={{ color: '#000000', fontSize: 18, textAlign: 'center' }}>
          Couldn’t open local wallet data. Try again.
        </Text>
        <Pressable accessibilityRole="button" onPress={() => {
          setStartup('loading');
          setAttempt(value => value + 1);
        }} style={{ backgroundColor: '#000000', borderRadius: 8, padding: 16, marginTop: 24 }}>
          <Text style={{ color: '#ffffff' }}>Try again</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: initialIsDark ? '#000000' : '#ffffff' }}>

      {startup === 'ready' && (
        <QueryClientProvider client={queryClient}>
          <ThemeProvider initialIsDark={initialIsDark}>
            <TerminalProProvider>
              <WalletProvider key={appKey}>
                <WalletModeProvider><View style={{ flex: 1 }}>
                  <ThemedStatusBar />
                  <PrivacySwitcherOverlay isBooting={showLaunchOverlay} />
                    <AppNavigator onBootReady={() => setNavBootReady(true)} />
                </View></WalletModeProvider>
              </WalletProvider>
          </TerminalProProvider>
          </ThemeProvider>
        </QueryClientProvider>
      )}

      {showLaunchOverlay && (
        <Animated.View
          pointerEvents="none"
          style={{
            position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
            backgroundColor: splashIsDark ? '#000000' : '#ffffff',
            opacity: launchOpacity, zIndex: 99999
          }}
        >
          <Image
            source={splashIsDark
              ? require('./assets/splash-icon-black.png')
              : require('./assets/splash-icon-white.png')}
            style={{ height: '100%', width: '100%', resizeMode: 'cover' }}
            fadeDuration={0}
          />
        </Animated.View>
      )}

    </View>
  );
}

registerRootComponent(App);
