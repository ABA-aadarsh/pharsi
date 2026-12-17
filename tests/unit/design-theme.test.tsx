import { render, screen } from '@testing-library/react-native';
import RootGatePlaceholder from '../../app/index';
import { en } from '@/copy/en';
import { darkTheme, lightTheme, resolveThemeName, ThemeProvider } from '@/design/theme';
import { darkColors, lightColors } from '@/design/tokens';

describe('theme and root gate foundation', () => {
  it('resolves system preference to the OS scheme and defaults unknown to light', () => {
    expect(resolveThemeName('system', 'dark')).toBe('dark');
    expect(resolveThemeName('system', 'light')).toBe('light');
    expect(resolveThemeName('system', null)).toBe('light');
    expect(resolveThemeName('system', undefined)).toBe('light');
    expect(resolveThemeName('light', 'dark')).toBe('light');
    expect(resolveThemeName('dark', 'light')).toBe('dark');
  });

  it('exposes the spec light and dark palettes through the theme and navigation theme', () => {
    expect(lightColors.background).toBe('#F5F8FD');
    expect(darkColors.background).toBe('#0B1220');
    expect(lightTheme.colors).toBe(lightColors);
    expect(darkTheme.colors).toBe(darkColors);
    expect(lightTheme.navigation.dark).toBe(false);
    expect(darkTheme.navigation.dark).toBe(true);
    expect(lightTheme.navigation.colors.background).toBe(lightColors.background);
    expect(darkTheme.navigation.colors.card).toBe(darkColors.surface);
    expect(darkTheme.navigation.colors.text).toBe(darkColors.textPrimary);
  });

  it('renders the placeholder gate in light and dark themes', async () => {
    const lightRender = await render(
      <ThemeProvider preference="light">
        <RootGatePlaceholder />
      </ThemeProvider>,
    );
    expect(screen.getByText(en.common.appName)).toBeTruthy();
    expect(screen.getByTestId('root-gate')).toBeTruthy();
    await lightRender.unmount();

    await render(
      <ThemeProvider preference="dark">
        <RootGatePlaceholder />
      </ThemeProvider>,
    );
    expect(screen.getByText(en.today.empty.title)).toBeTruthy();
    expect(screen.getByTestId('root-gate')).toBeTruthy();
  });
});
