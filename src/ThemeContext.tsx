import React, {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
} from 'react';
import { useColorScheme } from 'react-native';

import { themes, type Theme, type ThemeMode } from './theme';

type ThemeContextValue = {
  theme: Theme;
  mode: ThemeMode;
  toggleTheme: () => void;
};

const ThemeContext = createContext<ThemeContextValue | null>(null);

/**
 * Light/dark theme source.
 *
 * The initial scheme follows the OS preference; the header toggle then
 * overrides it for the rest of the session.
 */
export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const systemScheme = useColorScheme();
  const [override, setOverride] = useState<ThemeMode | null>(null);

  const systemMode: ThemeMode = systemScheme === 'light' ? 'light' : 'dark';
  const mode = override ?? systemMode;

  const toggleTheme = useCallback(() => {
    setOverride(current => ((current ?? systemMode) === 'dark' ? 'light' : 'dark'));
  }, [systemMode]);

  const value = useMemo(
    () => ({ theme: themes[mode], mode, toggleTheme }),
    [mode, toggleTheme],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error('useTheme must be used inside <ThemeProvider>');
  }
  return context;
}
