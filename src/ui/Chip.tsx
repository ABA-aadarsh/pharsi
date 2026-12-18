import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { useTheme, useTypography } from '@/design/theme';
import { radii, spacing } from '@/design/tokens';

export interface ChipProps {
  readonly label: string;
  readonly selected?: boolean;
  readonly onPress: () => void;
  readonly icon?: ReactNode;
  readonly caption?: string;
  readonly disabled?: boolean;
  readonly testID?: string;
  readonly accessibilityLabel?: string;
  readonly style?: StyleProp<ViewStyle>;
}

/** Pill chip with selected/unselected token pairs, 44 dp visual height + hitSlop. */
export function Chip({
  label,
  selected = false,
  onPress,
  icon,
  caption,
  disabled = false,
  testID,
  accessibilityLabel,
  style,
}: ChipProps) {
  const theme = useTheme();
  const type = useTypography();
  const colors = theme.colors;
  const foreground = selected ? colors.onPrimaryContainer : colors.textPrimary;
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ selected, disabled }}
      hitSlop={2}
      style={({ pressed }) => [
        styles.base,
        {
          backgroundColor: selected ? colors.primaryContainer : colors.surface,
          borderColor: selected ? colors.primary : colors.outline,
          borderWidth: selected ? 1.5 : 1,
          opacity: disabled ? 0.5 : 1,
          ...(pressed && !disabled
            ? { backgroundColor: selected ? colors.primaryContainer : colors.surfaceStrong }
            : {}),
        },
        style,
      ]}
    >
      {icon !== undefined ? (
        <View
          style={styles.icon}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          {icon}
        </View>
      ) : null}
      <Text style={[type.label, styles.label, { color: foreground }]}>{label}</Text>
      {caption !== undefined ? (
        <Text style={[type.caption, { color: foreground }]}>{caption}</Text>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    minHeight: 44,
    minWidth: 48,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    flexShrink: 1,
  },
  icon: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: {
    flexShrink: 1,
  },
});
