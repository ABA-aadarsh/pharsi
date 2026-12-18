import type { ReactNode } from 'react';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { useTheme, useTypography } from '@/design/theme';
import { spacing } from '@/design/tokens';
import { MascotBadge } from './MascotBadge';
import type { MascotPose } from './mascot';

export interface EmptyStateProps {
  readonly pose: MascotPose;
  readonly mascotSize: number;
  readonly mascotAccessibilityLabel?: string;
  readonly title: string;
  readonly body: string;
  readonly children?: ReactNode;
  readonly testID?: string;
  readonly style?: StyleProp<ViewStyle>;
}

/** Centred mascot empty state with title, body, and optional action buttons. */
export function EmptyState({
  pose,
  mascotSize,
  mascotAccessibilityLabel,
  title,
  body,
  children,
  testID,
  style,
}: EmptyStateProps) {
  const theme = useTheme();
  const type = useTypography();
  return (
    <View testID={testID} style={[styles.root, style]}>
      <MascotBadge
        pose={pose}
        size={mascotSize}
        {...(mascotAccessibilityLabel !== undefined
          ? { accessibilityLabel: mascotAccessibilityLabel }
          : {})}
      />
      <Text
        accessibilityRole="header"
        style={[type.h3, styles.title, { color: theme.colors.textPrimary }]}
      >
        {title}
      </Text>
      <Text style={[type.body, styles.body, { color: theme.colors.textSecondary }]}>{body}</Text>
      {children !== undefined ? <View style={styles.actions}>{children}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    alignItems: 'center',
    paddingVertical: spacing.xxl,
    paddingHorizontal: spacing.sm,
    gap: spacing.sm,
  },
  title: {
    textAlign: 'center',
    marginTop: spacing.sm,
  },
  body: {
    textAlign: 'center',
  },
  actions: {
    alignSelf: 'stretch',
    marginTop: spacing.lg,
    gap: spacing.md,
  },
});
