import { useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';

// Start each focus interval masked, even if a previous read allowed display.
export function useBalanceVisibility(focused: boolean) {
  const [hidden, setHidden] = useState(true);
  useEffect(() => {
    let current = true;
    if (!focused) {
      setHidden(true);
      return;
    }
    void AsyncStorage.getItem('@hideWalletBalance').then(value => {
      if (current) setHidden(value !== null && value !== 'false');
    }).catch(() => { if (current) setHidden(true); });
    return () => { current = false; };
  }, [focused]);
  return !focused || hidden;
}
