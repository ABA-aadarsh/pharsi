import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react';
import { useColorScheme, type TextStyle } from 'react-native';
import {
  ThemeProvider as NavigationThemeProvider,
  type Theme as NavigationTheme,
} from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { NavigationBar } from 'expo-navigation-bar';
import * as SystemUI from 'expo-system-ui';
import {
  colorsByTheme,
  typography,
  type ColorTokens,
  type ThemeName,
  type ThemePreference,
  type TypographyToken,
  type TypographyVariant,
} from './tokens';

export interface PharsiTheme {
  readonly name: ThemeName;
  readonly isDark: boolean;
  readonly colors: ColorTokens;
  readonly navigation: NavigationTheme;
}

export type TypographyStyles = Readonly<Record<TypographyVariant, TextStyle>>;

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

const NAVIGATION_FONTS: NavigationTheme['fonts'] = {
  regular: { fontFamily: 'System', fontWeight: '400' },
  medium: { fontFamily: 'System', fontWeight: '500' },
  bold: { fontFamily: 'System', fontWeight: '700' },
  heavy: { fontFamily: 'System', fontWeight: '800' },
};

const BASE_NAVIGATION_COLORS: Readonly<Record<ThemeName, NavigationTheme['colors']>> = {
  light: {
    primary: 'rgb(0, 122, 255)',
    background: 'rgb(242, 242, 242)',
    card: 'rgb(255, 255, 255)',
    text: 'rgb(28, 28, 30)',
    border: 'rgb(216, 216, 216)',
    notification: 'rgb(255, 59, 48)',
  },
  dark: {
    primary: 'rgb(10, 132, 255)',
    background: 'rgb(1, 1, 1)',
    card: 'rgb(18, 18, 18)',
    text: 'rgb(229, 229, 231)',
    border: 'rgb(39, 39, 41)',
    notification: 'rgb(255, 69, 58)',
  },
};

/** Build the React Navigation theme that matches a Pharsi palette. */
export function createNavigationTheme(name: ThemeName, colors: ColorTokens): NavigationTheme {
  const baseColors = BASE_NAVIGATION_COLORS[name];
  return {
    dark: name === 'dark',
    fonts: NAVIGATION_FONTS,
    colors: {
      ...baseColors,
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

function toTextStyle(token: TypographyToken, includeFontFamily: boolean): TextStyle {
  return {
    ...(includeFontFamily ? { fontFamily: token.fontFamily } : {}),
    fontWeight: token.fontWeight,
    fontSize: token.fontSize,
    lineHeight: token.lineHeight,
    ...(token.letterSpacing !== undefined ? { letterSpacing: token.letterSpacing } : {}),
    ...(token.textTransform !== undefined ? { textTransform: token.textTransform } : {}),
  };
}

function buildTypographyStyles(fontsLoaded: boolean): TypographyStyles {
  const variants = Object.keys(typography) as TypographyVariant[];
  const styles: Partial<Record<TypographyVariant, TextStyle>> = {};
  for (const variant of variants) {
    styles[variant] = toTextStyle(typography[variant], fontsLoaded);
  }
  return Object.freeze(styles as Record<TypographyVariant, TextStyle>);
}

/** Typography styles using bundled Manrope. */
export const loadedTypography: TypographyStyles = buildTypographyStyles(true);
/** System sans-serif fallback used when bundled fonts fail to load. */
export const fallbackTypography: TypographyStyles = buildTypographyStyles(false);

/** Status bar icon style: dark icons on light theme, light icons on dark theme. */
export function resolveStatusBarStyle(name: ThemeName): 'light' | 'dark' {
  return name === 'dark' ? 'light' : 'dark';
}

/**
 * Navigation bar style token: `light` draws a light bar with dark buttons,
 * `dark` draws a dark bar with light buttons (expo-navigation-bar contract).
 */
export function resolveNavigationBarStyle(name: ThemeName): 'light' | 'dark' {
  return name === 'dark' ? 'dark' : 'light';
}

/** Best-effort root/system UI background sync. Never rejects or blocks UI. */
export async function applySystemUiBackground(color: string): Promise<boolean> {
  try {
    await SystemUI.setBackgroundColorAsync(color);
    return true;
  } catch (_error) {
    return false;
  }
}

export function ThemeSystemBars({ theme }: { readonly theme: PharsiTheme }) {
  useEffect(() => {
    applySystemUiBackground(theme.colors.background).catch(() => undefined);
  }, [theme.colors.background]);
  return (
    <>
      <StatusBar style={resolveStatusBarStyle(theme.name)} />
      <NavigationBar style={resolveNavigationBarStyle(theme.name)} />
    </>
  );
}

interface ThemeContextValue {
  readonly preference: ThemePreference;
  readonly theme: PharsiTheme;
  readonly fontsLoaded: boolean;
  readonly typography: TypographyStyles;
}

const ThemeContext = createContext<ThemeContextValue>({
  preference: 'system',
  theme: lightTheme,
  fontsLoaded: true,
  typography: loadedTypography,
});

export interface ThemeProviderProps {
  readonly preference?: ThemePreference;
  readonly fontsLoaded?: boolean;
  readonly children: ReactNode;
}

export function ThemeProvider({
  preference = 'system',
  fontsLoaded = true,
  children,
}: ThemeProviderProps) {
  const systemScheme = useColorScheme();
  const themeName = resolveThemeName(preference, systemScheme);
  const theme = themeName === 'dark' ? darkTheme : lightTheme;
  const typographyStyles = fontsLoaded ? loadedTypography : fallbackTypography;
  const value = useMemo<ThemeContextValue>(
    () => ({ preference, theme, fontsLoaded, typography: typographyStyles }),
    [preference, theme, fontsLoaded, typographyStyles],
  );
  return (
    <ThemeContext.Provider value={value}>
      <NavigationThemeProvider value={theme.navigation}>
        <ThemeSystemBars theme={theme} />
        {children}
      </NavigationThemeProvider>
    </ThemeContext.Provider>
  );
}

export function useTheme(): PharsiTheme {
  return useContext(ThemeContext).theme;
}

export function useThemePreference(): ThemePreference {
  return useContext(ThemeContext).preference;
}

export function useTypography(): TypographyStyles {
  return useContext(ThemeContext).typography;
}
