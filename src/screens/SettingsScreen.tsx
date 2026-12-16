import { useAppNotice } from '../components/AppNotice';
import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { View, StyleSheet, TouchableOpacity, Alert, KeyboardAvoidingView, Platform, Keyboard, ActivityIndicator, Linking, Animated } from 'react-native';
import { Text } from '../components/StyledText';
import { Feather } from '@expo/vector-icons';
import { useWallet } from '../contexts/WalletContext';
import { useTheme } from '../contexts/ThemeContext';
import { useWalletMode } from '../contexts/WalletModeContext';
import { Theme } from '../constants/theme';
import * as LocalAuthentication from 'expo-local-authentication';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useIsFocused, useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { RootStackParamList } from '../types';
import { NETWORK_NAME, IS_TESTNET, setNetwork } from '../constants/network';
import { StyledInput } from '../components/StyledInput';
import { PUBLIC_FALLBACK_KEY, getElectrumClient, resetActiveConnection, getActiveHostName, test_custom_node_connection } from '../services/electrum';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import build_info from '../constants/build.json';
import { is_tx_biometrics_enabled, set_tx_biometrics_enabled, TX_BIOMETRIC_CONFIRM_KEY } from '../services/authState';


type navigation_prop = NativeStackNavigationProp<RootStackParamList, 'MainTabs'>;

const BIOMETRICS_ENABLED_KEY = '@biometricsEnabled';
const AUTO_LOCK_TIME_KEY = '@autoLockTime';
const HIDE_WALLET_BALANCE_KEY = '@hideWalletBalance';
const DEFAULT_SCREEN_KEY = '@defaultScreen';
const NETWORK_PREF_KEY = '@network_preference';
const CUSTOM_NODE_URL_KEY = '@customNodeUrl';
const ALLOW_SELF_SIGNED_KEY = '@allowSelfSigned';
const DEFAULT_WALLET_MODE_KEY = '@defaultWalletMode';
const TAP_TO_PAY_LIMIT_KEY = '@tapToPayLimit';

const auto_lock_options = ['Off', 0, 1, 5, 30, 60];
const TAP_TO_PAY_STEP = 10000;
const TAP_TO_PAY_MAX = 1000000;
const TAP_TO_PAY_MIN = 0;
const HOLD_ACCELERATE_DELAY_MS = 400;
const HOLD_NORMAL_INTERVAL_MS = 350;
const HOLD_FAST_INTERVAL_MS = 90;
const HOLD_SPEED_UP_AFTER_MS = 1400;

const get_auto_lock_label = (value: string | number): string => {
  if (value === 'Off') return 'Off';
  const minutes = typeof value === 'string' ? parseInt(value, 10) : value;
  if (minutes === 0) return 'Immediate';
  if (minutes === 1) return '1 min';
  return `${minutes} mins`;
};

const SettingsScreen = () => {
  const {
    resetWallet,
    triggerRefresh,
    activeWallet,
    isLightningInitialized,
    lightningInitAttempted,
    lightningInitError,
  } = useWallet();
  const appNotice = useAppNotice(activeWallet?.id ?? 'no-wallet');
  const { theme, isDark, toggleTheme } = useTheme();
  const { showTerminal: show_terminal, setShowTerminal } = useWalletMode();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => get_styles(theme), [theme]);
  const navigation = useNavigation<navigation_prop>();

  const scrollY = useRef(new Animated.Value(0)).current;

  const shadowOpacity = scrollY.interpolate({
    inputRange: [0, 100],
    outputRange: [0, 1],
    extrapolate: 'clamp',
  });

  const [is_biometrics_enabled, set_is_biometrics_enabled] = useState(false);
  const [auto_lock_time_index, set_auto_lock_time_index] = useState(3);
  const [hide_wallet_balance, set_hide_wallet_balance] = useState(false);
  const [default_screen, set_default_screen] = useState<'Wallet'>('Wallet');
  const [default_wallet_mode, set_default_wallet_mode] = useState<'On-chain' | 'Lightning'>('On-chain');
  const [tap_to_pay_limit, set_tap_to_pay_limit] = useState('100000');

  const tap_step_timeout_ref = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tap_step_interval_ref = useRef<ReturnType<typeof setInterval> | null>(null);
  const tap_step_speedup_ref = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [custom_node_url, set_custom_node_url] = useState('');
  const [publicFallback, setPublicFallback] = useState(false);
  const [allow_self_signed, set_allow_self_signed] = useState(false);
  const [is_editing_node, set_is_editing_node] = useState(false);
  const [connection_status, set_connection_status] = useState<'idle' | 'testing' | 'connected' | 'failed'>('idle');
  const [active_host, set_active_host] = useState<string | null>(null);
  const [is_viewing_lightning_status, set_is_viewing_lightning_status] = useState(false);

  const is_focused = useIsFocused();
  const is_toggling_ref = useRef(false);

  const [is_tx_confirm_enabled, set_is_tx_confirm_enabled] = useState(true);

  const check_biometric_status = useCallback(async () => {
    if (is_toggling_ref.current) return;
    const is_enrolled = await LocalAuthentication.isEnrolledAsync();
    const saved_setting = await AsyncStorage.getItem(BIOMETRICS_ENABLED_KEY);

    if (!is_enrolled && saved_setting === 'true') {
      await AsyncStorage.setItem(BIOMETRICS_ENABLED_KEY, 'false');
      set_is_biometrics_enabled(false);
    } else {
      set_is_biometrics_enabled(saved_setting === 'true' && is_enrolled);
    }

    // The "Confirm transaction" sub-toggle is gated by the master switch
    // above (see is_tx_biometrics_enabled), so its displayed value can only
    // ever be trusted if it's re-derived from that same function every time
    // the master state is (re-)checked - on mount, on screen focus, and
    // whenever biometrics gets auto-disabled here because it's unenrolled.
    // Anything less and the switch can show one thing while tap-to-pay/send
    // actually does another, which is exactly the bug this closes.
    const tx_biometrics = await is_tx_biometrics_enabled();
    set_is_tx_confirm_enabled(tx_biometrics);
  }, []);

  useEffect(() => {
    const load_settings = async () => {
      const saved_lock_time = await AsyncStorage.getItem(AUTO_LOCK_TIME_KEY);
      if (saved_lock_time !== null) {
        const index = auto_lock_options.findIndex(opt => opt.toString() === saved_lock_time);
        if (index !== -1) set_auto_lock_time_index(index);
      }

      const saved_wallet_pref = await AsyncStorage.getItem(HIDE_WALLET_BALANCE_KEY);
      set_hide_wallet_balance(saved_wallet_pref === 'true');

      const saved_wallet_mode = await AsyncStorage.getItem(DEFAULT_WALLET_MODE_KEY);
      if (saved_wallet_mode === 'Lightning') {
        set_default_wallet_mode('Lightning');
      } else {
        set_default_wallet_mode('On-chain');
      }

      const saved_tap_limit = await AsyncStorage.getItem(TAP_TO_PAY_LIMIT_KEY);
      if (saved_tap_limit) {
        const clamped = Math.max(TAP_TO_PAY_MIN, Math.min(TAP_TO_PAY_MAX, parseInt(saved_tap_limit, 10) || 0));
        tapLimit.current = persistedLimit.current = clamped.toString();
        set_tap_to_pay_limit(clamped.toString());
      }

      const saved_node = await AsyncStorage.getItem(CUSTOM_NODE_URL_KEY);
      const saved_self_signed = await AsyncStorage.getItem(ALLOW_SELF_SIGNED_KEY);

      setPublicFallback(await AsyncStorage.getItem(PUBLIC_FALLBACK_KEY) === 'true');
      if (saved_node) {
        set_custom_node_url(saved_node);
        set_connection_status(getActiveHostName() ? 'connected' : 'idle');
      }

      if (saved_self_signed === 'true') {
        set_allow_self_signed(true);
      }

      set_active_host(getActiveHostName());
    };
    void load_settings().catch(() => appNotice.show('Couldn’t load settings. Reopen this screen to try again.'));
  }, []);

  useEffect(() => {
    if (is_focused) {
      void check_biometric_status().catch(() => appNotice.show('Couldn’t load biometric settings.'));
      set_active_host(getActiveHostName());
    }
  }, [is_focused, check_biometric_status]);

  // Make sure any in-flight press-and-hold timers don't outlive the screen
  useEffect(() => {
    return () => {
      if (tap_step_timeout_ref.current) clearTimeout(tap_step_timeout_ref.current);
      if (tap_step_interval_ref.current) clearInterval(tap_step_interval_ref.current);
      if (tap_step_speedup_ref.current) clearTimeout(tap_step_speedup_ref.current);
    };
  }, []);

  const toggle_biometrics = async () => {
    appNotice.dismiss();
    if (is_toggling_ref.current) return;
    is_toggling_ref.current = true;
    try {
      const is_enrolled = await LocalAuthentication.isEnrolledAsync();

      if (!is_enrolled) {
        Alert.alert(
          "Biometrics unavailable",
          "Biometric authentication is either not supported, or permission was denied.\n\nIf you previously denied permission, you can enable it in your device settings.",
          [
            { text: "Cancel", style: "cancel" },
            { text: "Open Settings", onPress: () => Linking.openSettings() }
          ]
        );
        is_toggling_ref.current = false;
        return;
      }

      const prompt_message = is_biometrics_enabled
        ? 'Confirm your identity to disable biometric authentication'
        : 'Confirm your identity to enable biometric authentication';

      const result = await LocalAuthentication.authenticateAsync({ promptMessage: prompt_message });

      if (result.success) {
        const new_value = !is_biometrics_enabled;
        await AsyncStorage.setItem(BIOMETRICS_ENABLED_KEY, new_value.toString());
        set_is_biometrics_enabled(new_value);

        if (new_value) {
          // Enabling biometrics for the first time: persist "Confirm
          // transaction" as explicitly on, rather than leaving it to the
          // implicit null-default inside is_tx_biometrics_enabled(). That
          // implicit default is what caused the stale-switch bug - relying
          // on it left room for the persisted state and the displayed
          // switch to disagree. An explicit write here means there's only
          // ever one source of truth on disk.
          const existing_tx_pref = await AsyncStorage.getItem(TX_BIOMETRIC_CONFIRM_KEY);
          if (existing_tx_pref === null) {
            await set_tx_biometrics_enabled(true);
          }
        }

        // Refresh the sub-toggle immediately so it never lags behind what
        // authenticate_transaction_action() will actually enforce, instead
        // of waiting for the next screen focus to catch up.
        const tx_biometrics = await is_tx_biometrics_enabled();
        set_is_tx_confirm_enabled(tx_biometrics);
      }
    } catch (error) {
      appNotice.show("Couldn’t update biometric settings. Try again.");
    } finally {
      is_toggling_ref.current = false;
    }
  };

  const handle_reset = () => {
    Alert.alert(
      "Reset App",
      "This removes wallets and their local Terminal records on the current network. Back up your recovery phrases and export any Terminal data you want to keep before continuing.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Reset",
          style: "destructive",
          onPress: async () => {
            try {
              await resetWallet();
              await AsyncStorage.multiRemove([
                DEFAULT_SCREEN_KEY,
                DEFAULT_WALLET_MODE_KEY,
                BIOMETRICS_ENABLED_KEY,
                TX_BIOMETRIC_CONFIRM_KEY,
                AUTO_LOCK_TIME_KEY,
                HIDE_WALLET_BALANCE_KEY,
                CUSTOM_NODE_URL_KEY,
                '@customElectrumNode',
                PUBLIC_FALLBACK_KEY,
                ALLOW_SELF_SIGNED_KEY,
                NETWORK_PREF_KEY,
                '@lastActiveTime'
              ]);

              set_custom_node_url('');
              setPublicFallback(false);
              set_allow_self_signed(false);
              set_connection_status('idle');
              set_default_wallet_mode('On-chain');
              resetActiveConnection();

              Alert.alert("App Reset", "Wallets on this network have been removed.");
            } catch (error) {
              Alert.alert("Error", "Could not complete the reset process.");
            }
          }
        }
      ]
    );
  };

  const handle_auto_lock_change = async (direction: 'next' | 'prev') => {
    const new_index = direction === 'next'
      ? (auto_lock_time_index + 1) % auto_lock_options.length
      : (auto_lock_time_index - 1 + auto_lock_options.length) % auto_lock_options.length;

    try {
      await AsyncStorage.multiSet([[AUTO_LOCK_TIME_KEY, auto_lock_options[new_index].toString()], ['@lastActiveTime', Date.now().toString()]]);
      set_auto_lock_time_index(new_index);
    } catch { appNotice.show('Couldn’t save the auto-lock interval. Try again.'); }
  };

  const toggle_hide_wallet_balance = async () => {
    const new_value = !hide_wallet_balance;
    try {
      await AsyncStorage.setItem(HIDE_WALLET_BALANCE_KEY, String(new_value));
      set_hide_wallet_balance(new_value);
    } catch { appNotice.show('Couldn’t save this setting. Try again.'); }
  };

  const toggle_tx_confirm = async () => {
    const new_value = !is_tx_confirm_enabled;
    try {
      await set_tx_biometrics_enabled(new_value);
      set_is_tx_confirm_enabled(await is_tx_biometrics_enabled());
    } catch { appNotice.show('Couldn’t save transaction confirmation settings.'); }
  };

  const toggle_default_wallet_mode = async () => {
    const new_mode = default_wallet_mode === 'On-chain' ? 'Lightning' : 'On-chain';
    try {
      await AsyncStorage.setItem(DEFAULT_WALLET_MODE_KEY, String(new_mode));
      set_default_wallet_mode(new_mode);
    } catch { appNotice.show('Couldn’t save this setting. Try again.'); }
  };

  const toggle_show_terminal = async () => {
    appNotice.dismiss();
    try {
      await setShowTerminal(!show_terminal);
    } catch {
      appNotice.show("Couldn’t save this setting. Try again.");
    }
  };

  const tapLimit = useRef(tap_to_pay_limit);
  const persistedLimit = useRef(tap_to_pay_limit);
  const limitWrites = useRef(Promise.resolve());
  const step_tap_to_pay_limit = useCallback((direction: 'next' | 'prev') => {
    const raw = Number(tapLimit.current) + (direction === 'next' ? TAP_TO_PAY_STEP : -TAP_TO_PAY_STEP);
    const next = String(Math.max(TAP_TO_PAY_MIN, Math.min(TAP_TO_PAY_MAX, raw)));
    if (tapLimit.current === next) return;
    tapLimit.current = next;
    set_tap_to_pay_limit(next);
    limitWrites.current = limitWrites.current.then(async () => {
      if (tapLimit.current !== next) return;
      try {
        await AsyncStorage.setItem(TAP_TO_PAY_LIMIT_KEY, next);
        persistedLimit.current = next;
      } catch {
        if (tapLimit.current !== next) return;
        tapLimit.current = persistedLimit.current;
        set_tap_to_pay_limit(persistedLimit.current);
        appNotice.show('Couldn’t save the tap-to-pay limit.');
      }
    });
  }, [appNotice.show]);

  const stop_tap_limit_hold = useCallback(() => {
    if (tap_step_timeout_ref.current) {
      clearTimeout(tap_step_timeout_ref.current);
      tap_step_timeout_ref.current = null;
    }
    if (tap_step_interval_ref.current) {
      clearInterval(tap_step_interval_ref.current);
      tap_step_interval_ref.current = null;
    }
    if (tap_step_speedup_ref.current) {
      clearTimeout(tap_step_speedup_ref.current);
      tap_step_speedup_ref.current = null;
    }
  }, []);

  const start_tap_limit_hold = useCallback((direction: 'next' | 'prev') => {
    stop_tap_limit_hold();

    // Immediate single step on press-down, matching a normal tap
    step_tap_to_pay_limit(direction);

    // After a short delay (so a quick tap doesn't double-step), start
    // repeating at a normal pace, then ramp up to a fast pace the longer
    // the chevron is held.
    tap_step_timeout_ref.current = setTimeout(() => {
      tap_step_interval_ref.current = setInterval(() => {
        step_tap_to_pay_limit(direction);
      }, HOLD_NORMAL_INTERVAL_MS);

      tap_step_speedup_ref.current = setTimeout(() => {
        if (tap_step_interval_ref.current) {
          clearInterval(tap_step_interval_ref.current);
          tap_step_interval_ref.current = setInterval(() => {
            step_tap_to_pay_limit(direction);
          }, HOLD_FAST_INTERVAL_MS);
        }
      }, HOLD_SPEED_UP_AFTER_MS);
    }, HOLD_ACCELERATE_DELAY_MS);
  }, [step_tap_to_pay_limit, stop_tap_limit_hold]);

  useEffect(() => {
    if (!is_focused) stop_tap_limit_hold();
  }, [is_focused, stop_tap_limit_hold]);

  const handle_network_change = async () => {
    const new_network = IS_TESTNET ? 'mainnet' : 'testnet';
    const new_network_name = IS_TESTNET ? 'Mainnet' : 'Testnet';

    Alert.alert(
      "Switch Network",
      `Switch to ${new_network_name}? The app will reload and your ${new_network_name} wallets will be loaded.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Switch",
          onPress: async () => {
            try {
              await AsyncStorage.setItem(NETWORK_PREF_KEY, new_network);
            } catch {
              appNotice.show('Couldn’t save the network choice. Try again.');
              return;
            }
            resetActiveConnection();

            setNetwork(new_network);
          }
        }
      ]
    );
  };

  const savingNode = useRef(false);
  const handle_save_node_url = async () => {
    if (savingNode.current) return;
    savingNode.current = true;
    try {
      await saveNode();
    } catch {
      set_connection_status('failed');
      appNotice.show('Couldn’t update node settings. Try again.');
    } finally { savingNode.current = false; }
  };

  const saveNode = async () => {
    appNotice.dismiss();
    const trimmed = custom_node_url.trim().replace(/^https?:\/\//, '');

    if (trimmed.length === 0) {
      await AsyncStorage.multiRemove([PUBLIC_FALLBACK_KEY, CUSTOM_NODE_URL_KEY, '@customElectrumNode', ALLOW_SELF_SIGNED_KEY]);
      setPublicFallback(false);
      set_connection_status('idle');
      set_is_editing_node(false);
      resetActiveConnection();
      triggerRefresh();
      set_active_host(getActiveHostName());
      appNotice.show("Custom node removed. Using the default providers.");
      return;
    }

    const parts = trimmed.split(':');
    if (parts.length < 2) {
      Alert.alert(
        "Invalid Format",
        "Please use the format: host:port:protocol\n\nExample:\n192.168.1.50:50002:tls"
      );
      return;
    }

    set_connection_status('testing');

    const is_connected = await test_custom_node_connection(trimmed, allow_self_signed);

    if (is_connected) {
      await AsyncStorage.multiSet([[PUBLIC_FALLBACK_KEY, String(publicFallback)], [CUSTOM_NODE_URL_KEY, trimmed], [ALLOW_SELF_SIGNED_KEY, String(allow_self_signed)]]);
      await AsyncStorage.removeItem('@customElectrumNode');


      resetActiveConnection();
      try {
        await getElectrumClient();
      } catch {
        set_active_host(null);
        set_connection_status('failed');
        appNotice.show("Node settings saved, but the connection failed. Try again.");
        return;
      }

      set_connection_status('connected');
      set_is_editing_node(false);
      Keyboard.dismiss();
      triggerRefresh();
      set_active_host(getActiveHostName());
      appNotice.show("Connected to your custom node.");
    } else {
      set_connection_status('failed');
      appNotice.show("Couldn’t connect to this node. Check its address and try again.");
    }
  };

  return (
    <View style={{ flex: 1 }}><KeyboardAvoidingView
      behavior={Platform.OS === "ios" ? "padding" : "height"}
      style={{ flex: 1, backgroundColor: theme.colors.background }}
    >
      <Animated.View
        pointerEvents="none"
        style={[
          styles.topGradient,
          { height: insets.top + 48, opacity: shadowOpacity }
        ]}
      >
        <LinearGradient
          colors={[
            theme.colors.background,
            theme.colors.background + 'CC',
            theme.colors.background + '66',
            theme.colors.background + '00',
          ]}
          locations={[0, 0.4, 0.7, 1]}
          style={StyleSheet.absoluteFill}
        />
      </Animated.View>

      <Animated.ScrollView
        style={styles.container}
        contentContainerStyle={styles.content_container}
        keyboardShouldPersistTaps="handled"
        bounces={false}
        onScroll={Animated.event(
          [{ nativeEvent: { contentOffset: { y: scrollY } } }],
          { useNativeDriver: true }
        )}
        scrollEventThrottle={16}
      >

        <View style={styles.section}>
          <Text style={styles.section_title}>App Settings</Text>

          <View style={styles.row_wrapper}>
            <View style={styles.row}>
              <Text style={styles.row_label}>Theme</Text>
              <TouchableOpacity onPress={toggleTheme}>
                <View style={styles.switcher}>
                  <Feather name="chevron-left" size={24} color={theme.colors.primary} />
                  <Text style={styles.switcher_text}>{isDark ? 'Dark' : 'Light'}</Text>
                  <Feather name="chevron-right" size={24} color={theme.colors.primary} />
                </View>
              </TouchableOpacity>
            </View>
          </View>

          <View style={styles.row_wrapper}>
            <View style={styles.row}>
              <Text style={styles.row_label}>Default Wallet Mode</Text>
              <TouchableOpacity onPress={toggle_default_wallet_mode}>
                <View style={styles.switcher}>
                  <Feather name="chevron-left" size={24} color={theme.colors.primary} />
                  <Text style={styles.switcher_text}>{default_wallet_mode}</Text>
                  <Feather name="chevron-right" size={24} color={theme.colors.primary} />
                </View>
              </TouchableOpacity>
            </View>
          </View>

          {activeWallet?.type !== 'watch-only' && <View style={styles.row_wrapper}>
            <View style={styles.row}>
              <Text style={styles.row_label}>Show terminal</Text>
              <TouchableOpacity testID="toggle-show-terminal" onPress={() => { void toggle_show_terminal(); }}>
                <View style={styles.switcher}>
                  <Feather name="chevron-left" size={24} color={theme.colors.primary} />
                  <Text style={styles.switcher_text}>{show_terminal ? 'On' : 'Off'}</Text>
                  <Feather name="chevron-right" size={24} color={theme.colors.primary} />
                </View>
              </TouchableOpacity>
            </View>
          </View>}

          <View style={styles.row_wrapper}>
            <View style={styles.row}>
              <Text style={styles.row_label}>Bitcoin Network</Text>
              <TouchableOpacity onPress={handle_network_change}>
                <View style={styles.switcher}>
                  <Feather name="chevron-left" size={24} color={theme.colors.primary} />
                  <Text style={[styles.switcher_text, { color: IS_TESTNET ? theme.colors.bitcoin : theme.colors.primary }]}>
                    {NETWORK_NAME}
                  </Text>
                  <Feather name="chevron-right" size={24} color={theme.colors.primary} />
                </View>
              </TouchableOpacity>
            </View>
          </View>
        </View>

        <View style={styles.section}>
          <Text style={styles.section_title}>Security & Network</Text>

          <View style={styles.col}>
            <TouchableOpacity
              style={styles.row_no_border}
              onPress={() => set_is_viewing_lightning_status(!is_viewing_lightning_status)}
            >
              <Text style={styles.row_label}>Lightning status</Text>
              <Feather
                name={is_viewing_lightning_status ? 'chevron-up' : 'chevron-down'}
                size={24}
                color={theme.colors.primary}
              />
            </TouchableOpacity>

            {is_viewing_lightning_status && (
              <View style={styles.lightning_details_container}>
                <Text style={styles.lightning_details_text}>
                  Status: {(() => {
                    if (!activeWallet) return 'No wallet';
                    if (activeWallet.type === 'watch-only') return 'Disabled';
                    if (isLightningInitialized) return 'Working';
                    if (lightningInitError) return 'Needs attention';
                    if (!lightningInitAttempted) return 'Not started';
                    return 'Not ready';
                  })()}
                </Text>
                <Text style={styles.lightning_details_text}>
                  Wallet: {activeWallet ? (activeWallet.type === 'watch-only' ? 'Watch-only' : 'Standard') : 'None'}
                </Text>
                <Text style={styles.lightning_details_text}>
                  Initialized: {isLightningInitialized ? 'Yes' : 'No'}
                </Text>
                <Text style={styles.lightning_details_text}>
                  Init attempted: {lightningInitAttempted ? 'Yes' : 'No'}
                </Text>
                {!!lightningInitError && (
                  <Text style={styles.lightning_details_text} numberOfLines={4}>
                    Error: {lightningInitError}
                  </Text>
                )}
              </View>
            )}
          </View>

          <View style={styles.row_wrapper}>
            <View style={styles.row}>
              <Text style={styles.row_label}>Tap-to-pay limit</Text>
              <View style={styles.switcher}>
                <TouchableOpacity
                  accessibilityRole="button" accessibilityLabel="Decrease tap-to-pay limit" onAccessibilityTap={() => step_tap_to_pay_limit('prev')}
                  onPressIn={() => start_tap_limit_hold('prev')}
                  onPressOut={stop_tap_limit_hold}
                  disabled={parseInt(tap_to_pay_limit, 10) <= TAP_TO_PAY_MIN}
                  hitSlop={{ top: 10, bottom: 10, left: 10, right: 4 }}
                >
                  <Feather
                    name="chevron-left"
                    size={24}
                    color={parseInt(tap_to_pay_limit, 10) <= TAP_TO_PAY_MIN ? theme.colors.border : theme.colors.primary}
                  />
                </TouchableOpacity>

                <Text style={styles.switcher_text}>
                  {(parseInt(tap_to_pay_limit, 10) || 0).toLocaleString()}
                </Text>

                <TouchableOpacity
                  accessibilityRole="button" accessibilityLabel="Increase tap-to-pay limit" onAccessibilityTap={() => step_tap_to_pay_limit('next')}
                  onPressIn={() => start_tap_limit_hold('next')}
                  onPressOut={stop_tap_limit_hold}
                  disabled={parseInt(tap_to_pay_limit, 10) >= TAP_TO_PAY_MAX}
                  hitSlop={{ top: 10, bottom: 10, left: 4, right: 10 }}
                >
                  <Feather
                    name="chevron-right"
                    size={24}
                    color={parseInt(tap_to_pay_limit, 10) >= TAP_TO_PAY_MAX ? theme.colors.border : theme.colors.primary}
                  />
                </TouchableOpacity>
              </View>
            </View>
          </View>

          <View style={styles.col}>
            <TouchableOpacity
              style={styles.row_no_border}
              onPress={() => set_is_editing_node(!is_editing_node)}
            >
              <View style={styles.row_header_group}>
                <Text style={styles.row_label}>Custom Node URL</Text>
                <View style={styles.status_row}>
                  {connection_status === 'testing' && (
                    <View style={styles.testing_container}>
                      <ActivityIndicator size="small" color={theme.colors.bitcoin} />
                      <Text style={styles.status_text}>Testing...</Text>
                    </View>
                  )}
                  {connection_status === 'connected' && <Text style={[styles.status_text, { color: theme.colors.bitcoin }]}>● Connected</Text>}
                  {connection_status === 'failed' && <Text style={[styles.status_text, { color: theme.colors.error }]}>● Failed</Text>}
                </View>
              </View>
              <Feather
                name={is_editing_node ? "chevron-up" : "chevron-down"}
                size={24}
                color={theme.colors.primary}
              />
            </TouchableOpacity>

            {is_editing_node && (
              <View style={styles.node_input_container}>

                <Text style={styles.helper_text}>
                  Connect to your own Electrum server or a public node.
                </Text>

                <StyledInput
                  containerStyle={styles.input_spacing}
                  value={custom_node_url}
                  onChangeText={(text) => {
                    set_custom_node_url(text);
                    if (connection_status === 'failed') set_connection_status('idle');
                  }}
                  placeholder="host:port:protocol"
                  placeholderTextColor={theme.colors.muted}
                  autoCapitalize="none"
                  autoComplete="off"
                  spellCheck={false}
                  textContentType="none"
                  autoCorrect={false}
                  keyboardAppearance={isDark ? 'dark' : 'light'}
                />

                <View style={styles.status_banner}>
                  <Text style={styles.banner_text}>Active node: {active_host || 'Disconnected'}</Text>
                </View>

                <TouchableOpacity
                  style={styles.checkbox_row}
                  onPress={() => {
                    if (allow_self_signed) { set_allow_self_signed(false); return; }
                    Alert.alert('Unverified node certificate', 'Only enable this for a custom node you trust on a secure network. An intercepted connection can expose address queries and falsify balances or history.', [
                      { text: 'Cancel', style: 'cancel' },
                      { text: 'Allow for my node', onPress: () => set_allow_self_signed(true) },
                    ]);
                  }}
                >
                  <Feather
                    name={allow_self_signed ? "check-square" : "square"}
                    size={20}
                    color={theme.colors.primary}
                  />
                  <Text style={styles.checkbox_label}>Allow self-signed certificates</Text>
                </TouchableOpacity>

                <TouchableOpacity accessibilityRole="checkbox" accessibilityState={{ checked: publicFallback }}
                  style={styles.checkbox_row} onPress={() => setPublicFallback(!publicFallback)}>
                  <Feather name={publicFallback ? 'check-square' : 'square'} size={20} color={theme.colors.primary} />
                  <Text style={styles.checkbox_label}>Use public nodes if my node is offline</Text>
                </TouchableOpacity>
                <Text style={styles.helper_text}>Public nodes can see the wallet address queries sent to them.</Text>
                <TouchableOpacity
                  style={[styles.save_button, connection_status === 'testing' && styles.disabled_button]}
                  onPress={handle_save_node_url}
                  disabled={connection_status === 'testing'}
                >
                  <Feather name="save" size={16} color={theme.colors.inversePrimary} />
                  <Text style={styles.save_button_text}>Save & apply</Text>
                </TouchableOpacity>
              </View>
            )}
          </View>

          <View style={styles.row_wrapper}>
            <View style={styles.row}>
              <Text style={styles.row_label}>Hide Wallet Balance</Text>
              <TouchableOpacity onPress={toggle_hide_wallet_balance}>
                <View style={styles.switcher}>
                  <Feather name="chevron-left" size={24} color={theme.colors.primary} />
                  <Text style={styles.switcher_text}>{hide_wallet_balance ? 'On' : 'Off'}</Text>
                  <Feather name="chevron-right" size={24} color={theme.colors.primary} />
                </View>
              </TouchableOpacity>
            </View>
          </View>

          <View style={styles.row_wrapper}>
            <View style={styles.row}>
              <Text style={styles.row_label}>Enable Biometrics</Text>
              <TouchableOpacity testID="toggle-biometrics" onPress={toggle_biometrics}>
                <View style={styles.switcher}>
                  <Feather name="chevron-left" size={24} color={theme.colors.primary} />
                  <Text style={styles.switcher_text}>{is_biometrics_enabled ? 'On' : 'Off'}</Text>
                  <Feather name="chevron-right" size={24} color={theme.colors.primary} />
                </View>
              </TouchableOpacity>
            </View>
          </View>

          {is_biometrics_enabled && (
            <View style={styles.row_wrapper}>
              <View style={styles.row}>
                <Text style={styles.row_label}>Confirm transaction</Text>
                <TouchableOpacity testID="toggle-tx-confirm" onPress={toggle_tx_confirm}>
                  <View style={styles.switcher}>
                    <Feather name="chevron-left" size={24} color={theme.colors.primary} />
                    <Text style={styles.switcher_text}>{is_tx_confirm_enabled ? 'On' : 'Off'}</Text>
                    <Feather name="chevron-right" size={24} color={theme.colors.primary} />
                  </View>
                </TouchableOpacity>
              </View>
            </View>
          )}

          {is_biometrics_enabled && (
            <View style={styles.row_wrapper}>
              <View style={styles.row}>
                <Text style={styles.row_label}>Auto Lock</Text>
                <View style={styles.switcher}>
                  <TouchableOpacity accessibilityRole="button" accessibilityLabel="Previous auto-lock interval" onPress={() => handle_auto_lock_change('prev')}>
                    <Feather name="chevron-left" size={24} color={theme.colors.primary} />
                  </TouchableOpacity>
                  <Text style={styles.switcher_text}>{get_auto_lock_label(auto_lock_options[auto_lock_time_index])}</Text>
                  <TouchableOpacity accessibilityRole="button" accessibilityLabel="Next auto-lock interval" onPress={() => handle_auto_lock_change('next')}>
                    <Feather name="chevron-right" size={24} color={theme.colors.primary} />
                  </TouchableOpacity>
                </View>
              </View>
            </View>
          )}
        </View>

        <View style={styles.section}>
          <Text style={styles.section_title}>About</Text>

          <View style={styles.row_wrapper}>
            <TouchableOpacity
              style={styles.row}
              onPress={() => Linking.openURL('https://github.com/TrustlessWallet/Trustless').catch(() => appNotice.show('Couldn’t open this link. Try again.'))}
            >
              <Text style={styles.row_label}>GitHub</Text>
              <Feather name="chevron-right" size={24} color={theme.colors.primary} />
            </TouchableOpacity>
          </View>

          <View style={styles.row_wrapper}>
            <TouchableOpacity
              style={styles.row}
              onPress={() => Linking.openURL('https://tally.so/r/Y5RyOz').catch(() => appNotice.show('Couldn’t open this link. Try again.'))}
            >
              <Text style={styles.row_label}>Contact us</Text>
              <Feather name="chevron-right" size={24} color={theme.colors.primary} />
            </TouchableOpacity>
          </View>

          <View style={styles.row_wrapper}>
            <TouchableOpacity
              style={styles.row}
              onPress={() => navigation.navigate('PrivacyPolicy')}
            >
              <Text style={styles.row_label}>Privacy Policy</Text>
              <Feather name="chevron-right" size={24} color={theme.colors.primary} />
            </TouchableOpacity>
          </View>

          <View style={styles.row_wrapper}>
            <TouchableOpacity
              style={styles.row}
              onPress={() => navigation.navigate('TermsConditions')}
            >
              <Text style={styles.row_label}>Terms & Conditions</Text>
              <Feather name="chevron-right" size={24} color={theme.colors.primary} />
            </TouchableOpacity>
          </View>

          <View style={styles.row_wrapper}>
            <TouchableOpacity
              style={styles.row}
              onPress={() => navigation.navigate('Support' as any)}
            >
              <Text style={styles.row_label}>Support Trustless</Text>
              <Feather name="heart" size={24} color={theme.colors.bitcoin} />
            </TouchableOpacity>
          </View>
        </View>

        <View style={styles.section}>
          <Text style={styles.section_title}>Danger Zone</Text>
          <View style={styles.row_wrapper}>
            <TouchableOpacity accessibilityRole="button" style={styles.row} onPress={handle_reset}>
              <Text style={styles.row_label}>Reset App</Text>
              <Feather name="chevron-right" size={24} color={theme.colors.primary} />
            </TouchableOpacity>
          </View>
        </View>

        <View style={styles.version_container}>
          <Text style={styles.version_text}>
            Version 4.0.1
          </Text>
          <Text style={styles.commit_text}>
            Commit: {build_info?.commitHash || 'Unknown'}
          </Text>
          <Text style={styles.commit_text}>
            Built: {build_info?.buildDate ? new Date(build_info.buildDate).toLocaleDateString() : 'Unknown'}
          </Text>
        </View>

      </Animated.ScrollView>
    </KeyboardAvoidingView>{appNotice.pill}</View>
  );
};

const get_styles = (theme: Theme) => StyleSheet.create({
  topGradient: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 100,
    backgroundColor: 'transparent',
  },
  container: {
    flex: 1,
    backgroundColor: theme.colors.background,
  },
  content_container: {
    padding: 24,
    flexGrow: 1,
    paddingVertical: 128,
  },
  section: {
    marginBottom: 32,
  },
  section_title: {
    fontSize: 16,
    fontWeight: '600',
    color: theme.colors.primary,
    marginBottom: 16,
  },
  row_wrapper: {
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 12,
  },
  row_no_border: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 12,
  },
  col: {
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  row_label: {
    fontSize: 16,
    color: theme.colors.muted,
  },
  switcher: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  switcher_text: {
    fontSize: 16,
    minWidth: 90,
    textAlign: 'center',
    color: theme.colors.primary,
  },
  node_input_container: {
    marginTop: 4,
    marginBottom: 16,
  },
  status_banner: {
    paddingVertical: 8,
    borderRadius: 6,
    marginBottom: 8,
  },
  banner_text: {
    fontSize: 12,
    color: theme.colors.muted,
    fontFamily: 'monospace',
  },
  helper_text: {
    fontSize: 12,
    color: theme.colors.muted,
    marginBottom: 8,
    fontFamily: 'monospace',
  },
  input_spacing: {
    marginBottom: 1,
  },
  checkbox_row: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 16,
    gap: 8,
  },
  checkbox_label: {
    fontSize: 14,
    color: theme.colors.primary,
  },
  save_button: {
    alignSelf: 'flex-start',
    backgroundColor: theme.colors.primary,
    borderRadius: 6,
    paddingVertical: 12,
    paddingHorizontal: 16,
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6,
  },
  disabled_button: {
    opacity: 0.5,
  },
  save_button_text: {
    color: theme.colors.inversePrimary,
    fontSize: 14,
    fontWeight: '600',
  },
  row_header_group: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8
  },
  status_row: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  testing_container: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  status_text: {
    fontSize: 12,
    fontWeight: '600',
    color: theme.colors.muted,
  },
  lightning_details_container: {
    marginTop: 4,
    marginBottom: 16,
  },
  lightning_details_text: {
    fontSize: 12,
    color: theme.colors.muted,
    fontFamily: 'monospace',
    marginBottom: 6,
  },
  version_container: {
    alignItems: 'center',
    marginTop: 16,
    opacity: 0.6,
  },
  version_text: {
    fontSize: 12,
    color: theme.colors.muted,
    marginBottom: 2,
  },
  commit_text: {
    fontSize: 12,
    color: theme.colors.muted,
    fontFamily: 'SpaceMono-Regular',
  }
});

export default SettingsScreen;
