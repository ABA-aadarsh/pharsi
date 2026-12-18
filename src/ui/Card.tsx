import type { ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { useTheme } from '@/design/theme';
import { elevation, radii, spacing } from '@/design/tokens';

export type CardVariant = 'standard' | 'hero' | 'muted' | 'warning' | 'danger';

export interface CardProps {
  readonly children: ReactNode;
  readonly variant?: CardVariant;
  readonly compact?: boolean;
  readonly testID?: string;
  readonly style?: StyleProp<ViewStyle>;
}

/** Rounded surface card; hero cards add the light-mode-only soft shadow. */
export function Card({
  children,
  variant = 'standard',
  compact = false,
  testID,
  style,
}: CardProps) {
  const theme = useTheme();
  const colors = theme.colors;
  const background =
    variant === 'muted'
      ? colors.surfaceMuted
      : variant === 'warning'
        ? colors.warningContainer
        : variant === 'danger'
          ? colors.dangerContainer
          : colors.surface;
  const borderColor =
    variant === 'danger'
      ? colors.dangerBorder
      : variant === 'muted' || variant === 'warning'
        ? 'transparent'
        : colors.outline;
  const radius = variant === 'hero' ? radii.heroCard : radii.card;
  const isHero = variant === 'hero';
  const shadowStyle: ViewStyle =
    isHero && !theme.isDark
      ? {
          shadowColor: elevation.heroShadowColor,
          shadowOpacity: elevation.heroShadowOpacity,
          shadowRadius: elevation.heroShadowRadius,
          shadowOffset: { width: 0, height: elevation.heroShadowOffsetY },
          elevation: elevation.heroShadowElevation,
        }
      : {};

  return (
    <View
      testID={testID}
      style={[
        styles.base,
        {
          backgroundColor: background,
          borderRadius: radius,
          borderColor,
          borderWidth: variant === 'muted' || variant === 'warning' ? 0 : 1,
          padding: compact ? spacing.lg : spacing.xl,
        },
        shadowStyle,
        style,
      ]}
    >
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  base: {
    overflow: 'hidden',
  },
});
