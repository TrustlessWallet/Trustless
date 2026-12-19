import { useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';

// A sheet can leave the previous screen visible. Preserve its confirmed
// preference while covered and refresh on return. Start masked on mount.
export function useBalanceVisibility(focused: boolean) {
  const [hidden, setHidden] = useState(true);
  useEffect(() => {
    if (!focused) return;
    let current = true;
    void AsyncStorage.getItem('@hideWalletBalance').then(value => {
      if (current) setHidden(value !== null && value !== 'false');
    }).catch(() => { if (current) setHidden(true); });
    return () => { current = false; };
  }, [focused]);
  return hidden;
}
