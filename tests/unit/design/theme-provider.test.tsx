import * as mockReact from 'react';
import * as mockReactNative from 'react-native';
import { render, screen, waitFor } from '@testing-library/react-native';
import { Text } from 'react-native';
import * as SystemUI from 'expo-system-ui';
import {
  ThemeProvider,
  applySystemUiBackground,
  fallbackTypography,
  loadedTypography,
  resolveNavigationBarStyle,
  resolveStatusBarStyle,
  useTheme,
} from '@/design/theme';
import { colorsByTheme } from '@/design/tokens';

jest.mock('expo-system-ui', () => ({
  setBackgroundColorAsync: jest.fn(() => Promise.resolve(undefined)),
}));

jest.mock('expo-status-bar', () => ({
  StatusBar: (props: { readonly style?: string }) =>
    mockReact.createElement(
      mockReactNative.Text,
      { testID: 'status-bar-style' },
      props.style ?? '',
    ),
}));

jest.mock('expo-navigation-bar', () => ({
  NavigationBar: (props: { readonly style?: string }) =>
    mockReact.createElement(mockReactNative.Text, { testID: 'nav-bar-style' }, props.style ?? ''),
}));

function PreferenceProbe() {
  const theme = useTheme();
  return <Text testID="pref-probe">{theme.name}</Text>;
}

describe('ThemeProvider persisted preference and system bars', () => {
  const setBackgroundMock = jest.mocked(SystemUI.setBackgroundColorAsync);

  beforeEach(() => {
    setBackgroundMock.mockClear();
  });

  it('resolves status bar and navigation bar styles per theme', () => {
    expect(resolveStatusBarStyle('light')).toBe('dark');
    expect(resolveStatusBarStyle('dark')).toBe('light');
    expect(resolveNavigationBarStyle('light')).toBe('light');
    expect(resolveNavigationBarStyle('dark')).toBe('dark');
  });

  it('applies the system bar background for the active theme and updates on rerender', async () => {
    const view = await render(
      <ThemeProvider preference="light">
        <PreferenceProbe />
      </ThemeProvider>,
    );
    expect(screen.getByTestId('pref-probe').props.children).toBe('light');
    await waitFor(() => {
      expect(setBackgroundMock).toHaveBeenCalledWith(colorsByTheme.light.background);
    });

    await view.rerender(
      <ThemeProvider preference="dark">
        <PreferenceProbe />
      </ThemeProvider>,
    );
    expect(screen.getByTestId('pref-probe').props.children).toBe('dark');
    await waitFor(() => {
      expect(setBackgroundMock).toHaveBeenCalledWith(colorsByTheme.dark.background);
    });
  });

  it('renders status bar icon and navigation bar styles matching the active theme', async () => {
    const view = await render(
      <ThemeProvider preference="light">
        <PreferenceProbe />
      </ThemeProvider>,
    );
    expect(screen.getByTestId('status-bar-style').props.children).toBe('dark');
    expect(screen.getByTestId('nav-bar-style').props.children).toBe('light');
    await view.rerender(
      <ThemeProvider preference="dark">
        <PreferenceProbe />
      </ThemeProvider>,
    );
    expect(screen.getByTestId('status-bar-style').props.children).toBe('light');
    expect(screen.getByTestId('nav-bar-style').props.children).toBe('dark');
  });

  it('resolves system preference through the OS color scheme', async () => {
    await render(
      <ThemeProvider preference="system">
        <PreferenceProbe />
      </ThemeProvider>,
    );
    expect(['light', 'dark']).toContain(screen.getByTestId('pref-probe').props.children);
  });

  it('returns a boolean from applySystemUiBackground and never throws', async () => {
    setBackgroundMock.mockResolvedValueOnce(undefined);
    await expect(applySystemUiBackground('#123456')).resolves.toBe(true);
    setBackgroundMock.mockRejectedValueOnce(new Error('no native module'));
    await expect(applySystemUiBackground('#123456')).resolves.toBe(false);
  });

  it('uses Manrope styles when loaded and strips font families on fallback', () => {
    expect(loadedTypography.body.fontFamily).toBe('Manrope_400Regular');
    expect(loadedTypography.h1.fontFamily).toBe('Manrope_800ExtraBold');
    expect(fallbackTypography.body.fontFamily).toBeUndefined();
    expect(fallbackTypography.h1.fontFamily).toBeUndefined();
    expect(fallbackTypography.h1.fontWeight).toBe('800');
    expect(fallbackTypography.sectionLabel.letterSpacing).toBe(0.6);
  });
});
