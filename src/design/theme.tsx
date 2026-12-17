import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { useColorScheme } from 'react-native';
import {
  DarkTheme,
  DefaultTheme,
  ThemeProvider as NavigationThemeProvider,
  type Theme as NavigationTheme,
} from 'expo-router';
import { colorsByTheme, type ColorTokens, type ThemeName, type ThemePreference } from './tokens';

export interface PharsiTheme {
  readonly name: ThemeName;
  readonly isDark: boolean;
  readonly colors: ColorTokens;
  readonly navigation: NavigationTheme;
}

/** Resolve the effective theme name from the stored preference and the OS scheme. */
export function resolveThemeName(
  preference: ThemePreference,
  systemScheme: string | null | undefined,
): ThemeName {
  if (preference === 'system') {
    return systemScheme === 'dark' ? 'dark' : 'light';
  }
  return preference;
}

/** Build the React Navigation theme that matches a Pharsi palette. */
export function createNavigationTheme(name: ThemeName, colors: ColorTokens): NavigationTheme {
  const base = name === 'dark' ? DarkTheme : DefaultTheme;
  return {
    ...base,
    dark: name === 'dark',
    colors: {
      ...base.colors,
      primary: colors.primaryText,
      background: colors.background,
      card: colors.surface,
      text: colors.textPrimary,
      border: colors.outline,
      notification: colors.dangerText,
    },
  };
}

export const lightTheme: PharsiTheme = {
  name: 'light',
  isDark: false,
  colors: colorsByTheme.light,
  navigation: createNavigationTheme('light', colorsByTheme.light),
};

export const darkTheme: PharsiTheme = {
  name: 'dark',
  isDark: true,
  colors: colorsByTheme.dark,
  navigation: createNavigationTheme('dark', colorsByTheme.dark),
};

interface ThemeContextValue {
  readonly preference: ThemePreference;
  readonly theme: PharsiTheme;
}

const ThemeContext = createContext<ThemeContextValue>({
  preference: 'system',
  theme: lightTheme,
});

export interface ThemeProviderProps {
  readonly preference?: ThemePreference;
  readonly children: ReactNode;
}

export function ThemeProvider({ preference = 'system', children }: ThemeProviderProps) {
  const systemScheme = useColorScheme();
  const themeName = resolveThemeName(preference, systemScheme);
  const theme = themeName === 'dark' ? darkTheme : lightTheme;
  const value = useMemo<ThemeContextValue>(() => ({ preference, theme }), [preference, theme]);
  return (
    <ThemeContext.Provider value={value}>
      <NavigationThemeProvider value={theme.navigation}>{children}</NavigationThemeProvider>
    </ThemeContext.Provider>
  );
}

export function useTheme(): PharsiTheme {
  return useContext(ThemeContext).theme;
}
