import React, { createContext, useContext, useState, useLayoutEffect, useCallback, useRef, ReactNode } from 'react';
import { Appearance, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { LIGHT_THEME, DARK_THEME, Theme } from '../constants/theme';

type ThemeContextType = {
  theme: Theme;
  isDark: boolean;
  toggleTheme: () => void;
};

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);
const THEME_STORAGE_KEY = '@app_theme_preference';

interface ThemeProviderProps {
  children: ReactNode;
  initialIsDark: boolean;
}

export const ThemeProvider: React.FC<ThemeProviderProps> = ({ children, initialIsDark }) => {
  const [isDark, setIsDark] = useState<boolean>(initialIsDark);

  useLayoutEffect(() => {
    if (Platform.OS === 'ios') Appearance.setColorScheme(isDark ? 'dark' : 'light');
  }, [isDark]);

  const current = useRef(initialIsDark);
  const writes = useRef(Promise.resolve());
  const toggleTheme = useCallback(() => {
    const next = !current.current;
    current.current = next;
    setIsDark(next);
    writes.current = writes.current
      .then(() => AsyncStorage.setItem(THEME_STORAGE_KEY, next ? 'dark' : 'light'))
      .catch(() => { console.warn('Could not save theme preference.'); });
  }, []);

  const theme = isDark ? DARK_THEME : LIGHT_THEME;

  return (
    <ThemeContext.Provider value={{ theme, isDark, toggleTheme }}>
      {children}
    </ThemeContext.Provider>
  );
};

export const useTheme = () => {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error('useTheme must be used within a ThemeProvider');
  }
  return context;
};