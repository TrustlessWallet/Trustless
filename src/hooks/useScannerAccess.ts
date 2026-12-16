import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Linking } from 'react-native';
import { useCameraPermissions } from 'expo-camera';

export function useScannerAccess() {
  const [permission, request, refresh] = useCameraPermissions();
  const prompted = useRef(false);
  const pending = useRef(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const blocked = permission?.canAskAgain === false && !permission.granted;

  const ask = useCallback(async () => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      if (blocked) await Linking.openSettings();
      else await request();
    } catch {
      setError(blocked ? 'Open Settings and allow camera access for Trustless.' : 'Couldn’t request camera access. Try again.');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }, [blocked, request]);

  useEffect(() => {
    if (!permission || prompted.current) return;
    prompted.current = true;
    if (permission.status === 'undetermined' && !blocked) void ask();
  }, [permission, blocked, ask]);

  useEffect(() => {
    const listener = AppState.addEventListener('change', state => {
      if (state === 'active' && !pending.current && refresh) {
        void refresh().catch(() => setError('Couldn’t check camera access. Try again.'));
      }
    });
    return () => listener.remove();
  }, [refresh]);

  return { permission, ask, busy, error, action: blocked ? 'Open settings' : 'Allow camera access' };
}
