/**
 * Pharsi design tokens (UX/UI spec §4).
 *
 * These values are the single source of truth for colours, typography,
 * spacing, shape, and category colours. Components must read from the theme
 * rather than hard-coding literal values.
 */

export type ThemeName = 'light' | 'dark';
export type ThemePreference = ThemeName | 'system';

export interface ColorTokens {
  readonly background: string;
  readonly surface: string;
  readonly surfaceRaised: string;
  readonly surfaceMuted: string;
  readonly surfaceStrong: string;
  readonly outline: string;
  readonly outlineStrong: string;
  readonly textPrimary: string;
  readonly textSecondary: string;
  readonly textTertiary: string;
  readonly inverseSurface: string;
  readonly onInverseSurface: string;
  readonly primary: string;
  readonly onPrimary: string;
  readonly primaryPressed: string;
  readonly primaryText: string;
  readonly primaryContainer: string;
  readonly onPrimaryContainer: string;
  readonly primaryWash: string;
  readonly successText: string;
  readonly successContainer: string;
  readonly onSuccessContainer: string;
  readonly warningText: string;
  readonly warningContainer: string;
  readonly onWarningContainer: string;
  readonly dangerFill: string;
  readonly onDangerFill: string;
  readonly dangerText: string;
  readonly dangerContainer: string;
  readonly onDangerContainer: string;
  readonly dangerBorder: string;
  readonly scrim: string;
  readonly skeleton: string;
  readonly mascotBackdrop: string;
  readonly mascotBackdropOutline: string;
  readonly divider: string;
}

export const lightColors: ColorTokens = {
  background: '#F5F8FD',
  surface: '#FFFFFF',
  surfaceRaised: '#FFFFFF',
  surfaceMuted: '#EDF2FA',
  surfaceStrong: '#E3EAF5',
  outline: '#D5DDEA',
  outlineStrong: '#B9C5D8',
  textPrimary: '#111827',
  textSecondary: '#4B5563',
  textTertiary: '#5F6B7E',
  inverseSurface: '#172033',
  onInverseSurface: '#FFFFFF',
  primary: '#2B63F0',
  onPrimary: '#FFFFFF',
  primaryPressed: '#2457DB',
  primaryText: '#1D4ED8',
  primaryContainer: '#E7EEFF',
  onPrimaryContainer: '#173B96',
  primaryWash: '#EEF4FF',
  successText: '#1B7A3E',
  successContainer: '#E4F5E8',
  onSuccessContainer: '#145C2E',
  warningText: '#8A4B00',
  warningContainer: '#FFF1D6',
  onWarningContainer: '#8A4B00',
  dangerFill: '#B3261E',
  onDangerFill: '#FFFFFF',
  dangerText: '#B3261E',
  dangerContainer: '#FDE5E5',
  onDangerContainer: '#8C1D18',
  dangerBorder: '#F2B8B5',
  scrim: 'rgba(8, 15, 30, 0.45)',
  skeleton: '#E6ECF5',
  mascotBackdrop: '#EAF1FF',
  mascotBackdropOutline: '#D5E2FF',
  divider: '#E6ECF5',
};

export const darkColors: ColorTokens = {
  background: '#0B1220',
  surface: '#121B2E',
  surfaceRaised: '#17233A',
  surfaceMuted: '#1B2740',
  surfaceStrong: '#243451',
  outline: '#2A3854',
  outlineStrong: '#3A4C6E',
  textPrimary: '#F4F7FC',
  textSecondary: '#B6C2D6',
  textTertiary: '#93A1B8',
  inverseSurface: '#EAF1FF',
  onInverseSurface: '#0B1220',
  primary: '#9DBBFF',
  onPrimary: '#0A1E45',
  primaryPressed: '#B7CEFF',
  primaryText: '#9DBBFF',
  primaryContainer: '#1C3566',
  onPrimaryContainer: '#DCE8FF',
  primaryWash: '#12213D',
  successText: '#8FE0A8',
  successContainer: '#143C25',
  onSuccessContainer: '#8FE0A8',
  warningText: '#F3C877',
  warningContainer: '#3D2E12',
  onWarningContainer: '#F3C877',
  dangerFill: '#FF9E97',
  onDangerFill: '#3A0D0A',
  dangerText: '#FF9E97',
  dangerContainer: '#4A1D1B',
  onDangerContainer: '#FFC2BD',
  dangerBorder: '#6E2B27',
  scrim: 'rgba(0, 0, 0, 0.65)',
  skeleton: '#1F2D48',
  mascotBackdrop: '#1A2947',
  mascotBackdropOutline: '#2C416C',
  divider: '#1E2B44',
};

export const colorsByTheme: Readonly<Record<ThemeName, ColorTokens>> = {
  light: lightColors,
  dark: darkColors,
};

export interface CategoryColourPair {
  readonly container: string;
  readonly foreground: string;
}

export type CategoryColourKey =
  | 'blue'
  | 'sky'
  | 'teal'
  | 'green'
  | 'lime'
  | 'yellow'
  | 'orange'
  | 'red'
  | 'pink'
  | 'purple'
  | 'brown'
  | 'slate';

export interface CategoryColourTokens {
  readonly light: CategoryColourPair;
  readonly dark: CategoryColourPair;
  readonly label: string;
}

export const CATEGORY_PALETTE: Readonly<Record<CategoryColourKey, CategoryColourTokens>> = {
  blue: {
    light: { container: '#E7EEFF', foreground: '#1F4FD8' },
    dark: { container: '#1B2F5C', foreground: '#A9C2FF' },
    label: 'Blue',
  },
  sky: {
    light: { container: '#E3F3FF', foreground: '#0B6BA8' },
    dark: { container: '#12344A', foreground: '#8FD3FF' },
    label: 'Sky',
  },
  teal: {
    light: { container: '#E0F5F1', foreground: '#0B6F63' },
    dark: { container: '#0F3B37', foreground: '#7DDCCB' },
    label: 'Teal',
  },
  green: {
    light: { container: '#E4F5E8', foreground: '#1B7A3E' },
    dark: { container: '#143C25', foreground: '#8FE0A8' },
    label: 'Green',
  },
  lime: {
    light: { container: '#EEF6D8', foreground: '#4E6B10' },
    dark: { container: '#2C3B12', foreground: '#C8E37E' },
    label: 'Lime',
  },
  yellow: {
    light: { container: '#FBF1CF', foreground: '#7A5A00' },
    dark: { container: '#42350C', foreground: '#F3D36B' },
    label: 'Yellow',
  },
  orange: {
    light: { container: '#FFEBDD', foreground: '#A34A0A' },
    dark: { container: '#4A2A13', foreground: '#FFB27D' },
    label: 'Orange',
  },
  red: {
    light: { container: '#FDE5E5', foreground: '#B3261E' },
    dark: { container: '#4A1D1B', foreground: '#FF9E97' },
    label: 'Red',
  },
  pink: {
    light: { container: '#FCE5F0', foreground: '#A12A63' },
    dark: { container: '#461A30', foreground: '#FFA7CD' },
    label: 'Pink',
  },
  purple: {
    light: { container: '#F0E7FF', foreground: '#6B36B8' },
    dark: { container: '#322152', foreground: '#CDB2FF' },
    label: 'Purple',
  },
  brown: {
    light: { container: '#F3E8DF', foreground: '#7A4A21' },
    dark: { container: '#3A2A1D', foreground: '#DDB893' },
    label: 'Brown',
  },
  slate: {
    light: { container: '#E8EDF4', foreground: '#475569' },
    dark: { container: '#263247', foreground: '#B8C4D9' },
    label: 'Slate',
  },
};

/** Manrope font family keys registered with expo-font / useFonts. */
export const FONT_FAMILIES = {
  regular: 'Manrope_400Regular',
  medium: 'Manrope_500Medium',
  semibold: 'Manrope_600SemiBold',
  bold: 'Manrope_700Bold',
  extrabold: 'Manrope_800ExtraBold',
} as const;

export type FontFamilyKey = keyof typeof FONT_FAMILIES;

export interface TypographyToken {
  readonly fontFamily: string;
  readonly fontWeight: '400' | '500' | '600' | '700' | '800';
  readonly fontSize: number;
  readonly lineHeight: number;
  readonly letterSpacing?: number;
  readonly textTransform?: 'uppercase';
}

export const typography = {
  displayAmount: {
    fontFamily: FONT_FAMILIES.extrabold,
    fontWeight: '800',
    fontSize: 40,
    lineHeight: 56,
  },
  h1: {
    fontFamily: FONT_FAMILIES.extrabold,
    fontWeight: '800',
    fontSize: 28,
    lineHeight: 37,
  },
  h2: {
    fontFamily: FONT_FAMILIES.bold,
    fontWeight: '700',
    fontSize: 21,
    lineHeight: 28,
  },
  h3: {
    fontFamily: FONT_FAMILIES.bold,
    fontWeight: '700',
    fontSize: 17,
    lineHeight: 24,
  },
  body: {
    fontFamily: FONT_FAMILIES.regular,
    fontWeight: '400',
    fontSize: 16,
    lineHeight: 24,
  },
  bodyStrong: {
    fontFamily: FONT_FAMILIES.semibold,
    fontWeight: '600',
    fontSize: 16,
    lineHeight: 24,
  },
  bodySmall: {
    fontFamily: FONT_FAMILIES.regular,
    fontWeight: '400',
    fontSize: 14,
    lineHeight: 21,
  },
  label: {
    fontFamily: FONT_FAMILIES.semibold,
    fontWeight: '600',
    fontSize: 14,
    lineHeight: 20,
  },
  button: {
    fontFamily: FONT_FAMILIES.bold,
    fontWeight: '700',
    fontSize: 16,
    lineHeight: 22,
  },
  caption: {
    fontFamily: FONT_FAMILIES.medium,
    fontWeight: '500',
    fontSize: 12,
    lineHeight: 17,
  },
  sectionLabel: {
    fontFamily: FONT_FAMILIES.bold,
    fontWeight: '700',
    fontSize: 12,
    lineHeight: 16,
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },
  amount: {
    fontFamily: FONT_FAMILIES.bold,
    fontWeight: '700',
    fontSize: 16,
    lineHeight: 22,
  },
  amountSmall: {
    fontFamily: FONT_FAMILIES.semibold,
    fontWeight: '600',
    fontSize: 14,
    lineHeight: 20,
  },
} as const satisfies Readonly<Record<string, TypographyToken>>;

export type TypographyVariant = keyof typeof typography;

export const spacing = {
  none: 0,
  xxs: 2,
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
  xxxl: 32,
  huge: 40,
  giant: 48,
} as const;

export const radii = {
  badge: 12,
  input: 16,
  card: 20,
  heroCard: 24,
  sheet: 28,
  button: 18,
  pill: 999,
} as const;

export const layout = {
  screenHorizontalPadding: 20,
  sectionGap: 24,
  contentMaxWidth: 560,
  minTouchTarget: 48,
  primaryButtonMinHeight: 56,
  secondaryButtonMinHeight: 52,
  smallTonalButtonMinHeight: 48,
} as const;

/** Light-mode hero card shadow (UX §4.3). Dark mode uses borders only. */
export const elevation = {
  heroShadowColor: '#17325E',
  heroShadowOpacity: 0.08,
  heroShadowRadius: 16,
  heroShadowOffsetY: 6,
  heroShadowElevation: 2,
} as const;
