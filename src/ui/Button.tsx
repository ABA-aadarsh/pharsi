import type { ReactNode } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { useTheme, useTypography } from '@/design/theme';
import { layout, radii, spacing } from '@/design/tokens';

export type ButtonVariant = 'primary' | 'secondary' | 'tonal' | 'text' | 'destructive';

export interface ButtonProps {
  readonly label: string;
  /** Synchronous press callback; async work is started through a shared event action. */
  readonly onPress: () => void;
  readonly variant?: ButtonVariant;
  readonly disabled?: boolean;
  readonly loading?: boolean;
  /** In-progress label announced and shown while loading. */
  readonly loadingLabel?: string;
  readonly testID?: string;
  readonly accessibilityLabel?: string;
  readonly accessibilityHint?: string;
  readonly fullWidth?: boolean;
  /** Theme token colour override for text/tonal labels (for example on a danger card). */
  readonly labelColor?: string;
  readonly icon?: ReactNode;
  readonly style?: StyleProp<ViewStyle>;
  readonly textStyle?: StyleProp<TextStyle>;
}

interface VariantPalette {
  readonly backgroundColor: string | null;
  readonly pressedBackgroundColor: string;
  readonly foreground: string;
  readonly borderColor: string | null;
  readonly minHeight: number;
  readonly radius: number;
}

function paletteFor(
  variant: ButtonVariant,
  colors: ReturnType<typeof useTheme>['colors'],
): VariantPalette {
  switch (variant) {
    case 'primary':
      return {
        backgroundColor: colors.primary,
        pressedBackgroundColor: colors.primaryPressed,
        foreground: colors.onPrimary,
        borderColor: null,
        minHeight: layout.primaryButtonMinHeight,
        radius: radii.button,
      };
    case 'secondary':
      return {
        backgroundColor: colors.surface,
        pressedBackgroundColor: colors.surfaceStrong,
        foreground: colors.textPrimary,
        borderColor: colors.outlineStrong,
        minHeight: layout.secondaryButtonMinHeight,
        radius: radii.button,
      };
    case 'tonal':
      return {
        backgroundColor: colors.primaryContainer,
        pressedBackgroundColor: colors.surfaceStrong,
        foreground: colors.onPrimaryContainer,
        borderColor: null,
        minHeight: layout.smallTonalButtonMinHeight,
        radius: radii.input,
      };
    case 'text':
      return {
        backgroundColor: null,
        pressedBackgroundColor: colors.surfaceMuted,
        foreground: colors.primaryText,
        borderColor: null,
        minHeight: layout.minTouchTarget,
        radius: radii.input,
      };
    case 'destructive':
      return {
        backgroundColor: colors.dangerFill,
        pressedBackgroundColor: colors.dangerFill,
        foreground: colors.onDangerFill,
        borderColor: null,
        minHeight: layout.primaryButtonMinHeight,
        radius: radii.button,
      };
  }
}

/** Shared accessible button with five visual variants, loading and disabled states. */
export function Button({
  label,
  onPress,
  variant = 'primary',
  disabled = false,
  loading = false,
  loadingLabel,
  testID,
  accessibilityLabel,
  accessibilityHint,
  fullWidth = false,
  labelColor,
  icon,
  style,
  textStyle,
}: ButtonProps) {
  const theme = useTheme();
  const type = useTypography();
  const palette = paletteFor(variant, theme.colors);
  const isDisabled = disabled || loading;
  const displayLabel = loading && loadingLabel !== undefined ? loadingLabel : label;
  const foreground = labelColor ?? palette.foreground;
  const labelTypography = variant === 'tonal' || variant === 'text' ? type.label : type.button;
  const spinnerColor = labelColor ?? palette.foreground;

  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      disabled={isDisabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? displayLabel}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: isDisabled, busy: loading }}
      style={({ pressed }) => [
        styles.base,
        {
          minHeight: palette.minHeight,
          borderRadius: palette.radius,
          backgroundColor:
            pressed && !isDisabled
              ? palette.pressedBackgroundColor
              : (palette.backgroundColor ?? 'transparent'),
          borderWidth: palette.borderColor !== null ? 1 : 0,
          borderColor: palette.borderColor ?? 'transparent',
          opacity: isDisabled ? 0.5 : 1,
          ...(pressed && variant === 'destructive' ? { opacity: 0.85 } : {}),
        },
        fullWidth ? styles.fullWidth : styles.autoWidth,
        variant === 'text' ? styles.textPadding : styles.defaultPadding,
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator size="small" color={spinnerColor} />
      ) : icon !== undefined ? (
        <View
          style={styles.iconWrap}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          {icon}
        </View>
      ) : null}
      <Text style={[labelTypography, styles.label, { color: foreground }, textStyle]}>
        {displayLabel}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  autoWidth: {
    alignSelf: 'flex-start',
  },
  fullWidth: {
    alignSelf: 'stretch',
  },
  defaultPadding: {
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.md,
  },
  textPadding: {
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.sm,
  },
  label: {
    textAlign: 'center',
    flexShrink: 1,
  },
  iconWrap: {
    alignItems: 'center',
    justifyContent: 'center',
  },
});
