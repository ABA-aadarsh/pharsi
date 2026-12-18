import { render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';
import {
  darkTheme,
  lightTheme,
  resolveThemeName,
  ThemeProvider,
  useTheme,
  useTypography,
} from '@/design/theme';
import { darkColors, lightColors } from '@/design/tokens';

function ThemeProbe() {
  const theme = useTheme();
  const type = useTypography();
  return (
    <Text testID="theme-probe" style={type.body}>
      {theme.name}
    </Text>
  );
}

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

  it('renders a themed probe in light and dark themes with Manrope typography', async () => {
    const lightRender = await render(
      <ThemeProvider preference="light">
        <ThemeProbe />
      </ThemeProvider>,
    );
    expect(screen.getByTestId('theme-probe').props.children).toBe('light');
    expect(screen.getByTestId('theme-probe')).toHaveStyle({ fontFamily: 'Manrope_400Regular' });
    await lightRender.unmount();

    await render(
      <ThemeProvider preference="dark">
        <ThemeProbe />
      </ThemeProvider>,
    );
    expect(screen.getByTestId('theme-probe').props.children).toBe('dark');
  });

  it('falls back to the system font without Manrope families when fonts failed', async () => {
    await render(
      <ThemeProvider preference="light" fontsLoaded={false}>
        <ThemeProbe />
      </ThemeProvider>,
    );
    const probe = screen.getByTestId('theme-probe');
    expect(probe.props.children).toBe('light');
    expect(probe.props.style).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ fontFamily: 'Manrope_400Regular' })]),
    );
  });
});
