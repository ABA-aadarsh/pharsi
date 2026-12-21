import {
  CATEGORY_PALETTE,
  colorsByTheme,
  darkColors,
  lightColors,
  type CategoryColourKey,
  typography,
  type ColorTokens,
  type ThemeName,
} from '@/design/tokens';

function luminance(hex: string): number {
  const value = parseInt(hex.slice(1), 16);
  const components = [
    ((value >> 16) & 0xff) / 255,
    ((value >> 8) & 0xff) / 255,
    (value & 0xff) / 255,
  ];
  const linear = components.map((c) =>
    c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4),
  );
  return (
    0.2126 * (linear[0] as number) + 0.7152 * (linear[1] as number) + 0.0722 * (linear[2] as number)
  );
}

function contrast(foreground: string, background: string): number {
  const a = luminance(foreground);
  const b = luminance(background);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

const TEXT_PAIRS: readonly (readonly [keyof ColorTokens, keyof ColorTokens])[] = [
  ['textPrimary', 'background'],
  ['textPrimary', 'surface'],
  ['textPrimary', 'surfaceRaised'],
  ['textPrimary', 'surfaceMuted'],
  ['textPrimary', 'surfaceStrong'],
  ['textPrimary', 'primaryWash'],
  ['textSecondary', 'background'],
  ['textSecondary', 'surface'],
  ['textSecondary', 'surfaceMuted'],
  ['textTertiary', 'background'],
  ['textTertiary', 'surface'],
  ['primaryText', 'background'],
  ['primaryText', 'surface'],
  ['primaryText', 'primaryWash'],
  ['primaryText', 'surfaceMuted'],
  ['onPrimary', 'primary'],
  ['onPrimary', 'primaryPressed'],
  ['onPrimaryContainer', 'primaryContainer'],
  ['onInverseSurface', 'inverseSurface'],
  ['successText', 'background'],
  ['successText', 'surface'],
  ['successText', 'surfaceMuted'],
  ['onSuccessContainer', 'successContainer'],
  ['warningText', 'background'],
  ['warningText', 'surface'],
  ['onWarningContainer', 'warningContainer'],
  ['dangerText', 'background'],
  ['dangerText', 'surface'],
  ['dangerText', 'surfaceMuted'],
  ['onDangerContainer', 'dangerContainer'],
  ['onDangerFill', 'dangerFill'],
];

describe('design tokens and WCAG contrast', () => {
  it('keeps exact light and dark palette values from UX §4.1', () => {
    expect(lightColors.background).toBe('#F5F8FD');
    expect(lightColors.primary).toBe('#2B63F0');
    expect(lightColors.dangerContainer).toBe('#FDE5E5');
    expect(lightColors.mascotBackdrop).toBe('#EAF1FF');
    expect(darkColors.background).toBe('#0B1220');
    expect(darkColors.primary).toBe('#9DBBFF');
    expect(darkColors.dangerContainer).toBe('#4A1D1B');
    expect(darkColors.mascotBackdrop).toBe('#1A2947');
  });

  it('meets 4.5:1 for every text/background pair used by components in both themes', () => {
    const themes: readonly ThemeName[] = ['light', 'dark'];
    for (const themeName of themes) {
      const colors = colorsByTheme[themeName];
      for (const [foreground, background] of TEXT_PAIRS) {
        const ratio = contrast(colors[foreground], colors[background]);
        expect(Number.isFinite(ratio)).toBe(true);
        expect(ratio).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('meets 4.5:1 for all 12 category palette pairs in both themes', () => {
    const keys = Object.keys(CATEGORY_PALETTE) as CategoryColourKey[];
    expect(keys).toHaveLength(12);
    for (const key of keys) {
      for (const themeName of ['light', 'dark'] as const) {
        const pair = CATEGORY_PALETTE[key][themeName];
        expect(contrast(pair.foreground, pair.container)).toBeGreaterThanOrEqual(4.5);
      }
      expect(CATEGORY_PALETTE[key].label.length).toBeGreaterThan(0);
    }
  });

  it('keeps display amount pairs above the 3:1 large text threshold', () => {
    for (const colors of [lightColors, darkColors]) {
      expect(contrast(colors.textPrimary, colors.background)).toBeGreaterThanOrEqual(3);
      expect(contrast(colors.textPrimary, colors.surface)).toBeGreaterThanOrEqual(3);
      expect(contrast(colors.dangerText, colors.background)).toBeGreaterThanOrEqual(3);
    }
  });

  it('exposes the typography scale from UX §4.2', () => {
    expect(typography.displayAmount).toMatchObject({
      fontSize: 40,
      lineHeight: 56,
      fontWeight: '800',
    });
    expect(typography.h1).toMatchObject({ fontSize: 28, lineHeight: 37, fontWeight: '800' });
    expect(typography.h2).toMatchObject({ fontSize: 21, lineHeight: 28, fontWeight: '700' });
    expect(typography.h3).toMatchObject({ fontSize: 17, lineHeight: 24, fontWeight: '700' });
    expect(typography.body).toMatchObject({ fontSize: 16, lineHeight: 24, fontWeight: '400' });
    expect(typography.bodyStrong).toMatchObject({
      fontSize: 16,
      lineHeight: 24,
      fontWeight: '600',
    });
    expect(typography.bodySmall).toMatchObject({ fontSize: 14, lineHeight: 21, fontWeight: '400' });
    expect(typography.label).toMatchObject({ fontSize: 14, lineHeight: 20, fontWeight: '600' });
    expect(typography.button).toMatchObject({ fontSize: 16, lineHeight: 22, fontWeight: '700' });
    expect(typography.caption).toMatchObject({ fontSize: 12, lineHeight: 17, fontWeight: '500' });
    expect(typography.sectionLabel).toMatchObject({
      fontSize: 12,
      lineHeight: 16,
      letterSpacing: 0.6,
    });
    expect(typography.amount).toMatchObject({ fontSize: 16, lineHeight: 22, fontWeight: '700' });
    expect(typography.amountSmall).toMatchObject({
      fontSize: 14,
      lineHeight: 20,
      fontWeight: '600',
    });
  });

  it('gives every Manrope typography token a line box at least 1.3 times its font size', () => {
    for (const [name, token] of Object.entries(typography)) {
      if (!token.fontFamily.startsWith('Manrope')) continue;
      expect({
        name,
        enough: token.lineHeight >= Math.ceil(token.fontSize * 1.3),
      }).toEqual({ name, enough: true });
    }
  });
});
