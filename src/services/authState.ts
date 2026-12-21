import * as keychain from 'react-native-keychain';
import * as LocalAuthentication from 'expo-local-authentication';
import AsyncStorage from '@react-native-async-storage/async-storage';

let is_biometric_prompt_shown = false;
let biometric_prompt_generation = 0;
const scoped_biometric_prompts = new Set<symbol>();

export const TX_BIOMETRIC_CONFIRM_KEY = '@require_biometric_tx_confirm';
export const BIOMETRICS_ENABLED_KEY = '@biometricsEnabled';

export const authenticate_session = async (): Promise<boolean> => {
  try {
    const credentials = await keychain.getGenericPassword({
      authenticationPrompt: { title: 'Authenticate to unlock wallet' },
    });

    if (credentials) {
      return true;
    }

    const fallback_auth = await LocalAuthentication.authenticateAsync({
      promptMessage: 'Authenticate to upgrade session security',
      cancelLabel: 'Cancel',
      fallbackLabel: 'Use Passcode',
    });

    if (fallback_auth.success) {
      await keychain.setGenericPassword('wallet_session', 'encrypted_token_placeholder', {
        accessControl: keychain.ACCESS_CONTROL.BIOMETRY_ANY_OR_DEVICE_PASSCODE,
      });
      return true;
    }
    return false;
  } catch (error) {
    return false;
  }
};

export const set_biometric_prompt_shown = (value: boolean) => {
  ++biometric_prompt_generation;
  is_biometric_prompt_shown = value;
};

export const get_biometric_prompt_shown = () => {
  return is_biometric_prompt_shown || scoped_biometric_prompts.size > 0;
};

// A prompt owns its privacy exception. Its completion cannot clear a guard
// belonging to another authentication operation.
export const begin_biometric_prompt = (): (() => void) => {
  const prompt = Symbol('biometric prompt');
  scoped_biometric_prompts.add(prompt);
  return () => scoped_biometric_prompts.delete(prompt);
};

export const is_tx_biometrics_enabled = async (): Promise<boolean> => {
  const isBiometricAvailable = await LocalAuthentication.hasHardwareAsync();
  const isEnrolled = await LocalAuthentication.isEnrolledAsync();

  if (!isBiometricAvailable || !isEnrolled) return false;

  // The master "Enable Biometrics" toggle in Settings gates ALL biometric
  // prompts, including the tap-to-pay / transaction confirm ones below.
  // Without this check, a null TX_BIOMETRIC_CONFIRM_KEY (its normal state
  // whenever the master toggle has never been turned on, since the sub-
  // setting UI is only reachable once it is) defaulted to `true`, causing
  // Face ID/Touch ID to fire even though Settings showed biometrics Off.
  const isMasterBiometricsEnabled = await AsyncStorage.getItem(BIOMETRICS_ENABLED_KEY);
  if (isMasterBiometricsEnabled !== 'true') return false;

  const pref = await AsyncStorage.getItem(TX_BIOMETRIC_CONFIRM_KEY);
  return pref === null ? true : pref === 'true';
};

export const set_tx_biometrics_enabled = async (enabled: boolean): Promise<void> => {
  await AsyncStorage.setItem(TX_BIOMETRIC_CONFIRM_KEY, enabled ? 'true' : 'false');
};

// Call only after successful device authentication. Keep an existing transaction preference.
export async function enableBiometrics() {
  if (await AsyncStorage.getItem(TX_BIOMETRIC_CONFIRM_KEY) === null) {
    await set_tx_biometrics_enabled(true);
  }
  await AsyncStorage.setItem(BIOMETRICS_ENABLED_KEY, 'true');
}

export const authenticate_transaction_action = async (
  promptMessage: string = 'Confirm transaction'
): Promise<boolean> => {
  const isRequired = await is_tx_biometrics_enabled();
  if (!isRequired) return true;

  set_biometric_prompt_shown(true);

  try {
    const result = await LocalAuthentication.authenticateAsync({
      promptMessage,
      cancelLabel: 'Cancel',
      fallbackLabel: 'Use Passcode',
      disableDeviceFallback: false,
    });
    return result.success;
  } catch (error) {
    console.error('Transaction biometric auth failed:', error);
    return false;
  }
};

// A refund always needs fresh local authorization, independently of the
// optional biometric preferences used for ordinary transactions.
export const authenticate_terminal_refund = async (): Promise<boolean> => {
  set_biometric_prompt_shown(true);
  const generation = biometric_prompt_generation;
  try {
    const result = await LocalAuthentication.authenticateAsync({
      promptMessage: 'Authorize refund',
      cancelLabel: 'Cancel',
      fallbackLabel: 'Use Passcode',
      disableDeviceFallback: false,
    });
    return result.success === true;
  } catch {
    return false;
  } finally {
    // The system prompt may return before the app's active event. Keep the
    // privacy guard through that transition, but clear it even if the OS
    // never sent an inactive/active pair (for example, unavailable auth).
    setTimeout(() => {
      if (generation === biometric_prompt_generation) set_biometric_prompt_shown(false);
    }, 1500);
  }
};

// Cashier access is an owner action, independent of optional biometric settings.
export const authenticate_terminal_cashier = async (promptMessage: string): Promise<boolean> => {
  set_biometric_prompt_shown(true);
  const generation = biometric_prompt_generation;
  try {
    const result = await LocalAuthentication.authenticateAsync({
      promptMessage,
      cancelLabel: 'Cancel',
      fallbackLabel: 'Use Passcode',
      disableDeviceFallback: false,
    });
    if (result.success) return true;
    if (result.error === 'user_cancel' || result.error === 'app_cancel' || result.error === 'system_cancel') return false;
    throw new Error(`Cashier authentication failed (${result.error}).`);
  } finally {
    setTimeout(() => {
      if (generation === biometric_prompt_generation) set_biometric_prompt_shown(false);
    }, 1500);
  }
};
