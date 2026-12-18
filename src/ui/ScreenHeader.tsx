import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { ArrowLeft, X } from 'lucide-react-native';
import { en } from '@/copy/en';
import { useTheme, useTypography } from '@/design/theme';
import { layout } from '@/design/tokens';

export interface ScreenHeaderProps {
  readonly title: string;
  readonly subtitle?: string;
  /** Large screen title (h1) or pushed/modal bar title (h2). */
  readonly mode?: 'large' | 'bar';
  readonly onBack?: () => void;
  readonly onClose?: () => void;
  readonly backLabel?: string;
  readonly closeLabel?: string;
  readonly leadingTestID?: string;
  readonly trailing?: ReactNode;
  readonly testID?: string;
  readonly titleTestID?: string;
  readonly style?: StyleProp<ViewStyle>;
}

interface LeadingIconButtonProps {
  readonly kind: 'back' | 'close';
  readonly label: string;
  readonly onPress: () => void;
  readonly testID?: string;
}

function LeadingIconButton({ kind, label, onPress, testID }: LeadingIconButtonProps) {
  const theme = useTheme();
  const Icon = kind === 'back' ? ArrowLeft : X;
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={4}
      style={({ pressed }) => [
        styles.iconButton,
        pressed ? { backgroundColor: theme.colors.surfaceMuted } : null,
      ]}
    >
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Icon size={24} strokeWidth={2} color={theme.colors.textPrimary} />
      </View>
    </Pressable>
  );
}

/** Screen title header for tab screens and custom pushed/modal bars. */
export function ScreenHeader({
  title,
  subtitle,
  mode = 'large',
  onBack,
  onClose,
  backLabel,
  closeLabel,
  leadingTestID,
  trailing,
  testID,
  titleTestID,
  style,
}: ScreenHeaderProps) {
  const theme = useTheme();
  const type = useTypography();

  if (mode === 'bar') {
    const leadingKind = onBack !== undefined ? 'back' : onClose !== undefined ? 'close' : null;
    const leadingPress = onBack ?? onClose;
    const leadingLabel =
      leadingKind === 'back' ? (backLabel ?? en.a11y.back) : (closeLabel ?? en.a11y.close);
    const hasLeading = leadingKind !== null && leadingPress !== undefined;
    return (
      <View testID={testID} style={[styles.bar, style]}>
        {hasLeading ? (
          <LeadingIconButton
            kind={leadingKind}
            label={leadingLabel}
            onPress={leadingPress}
            {...(leadingTestID !== undefined ? { testID: leadingTestID } : {})}
          />
        ) : (
          <View style={styles.barSpacer} />
        )}
        <View style={styles.barTitleWrap}>
          <Text
            testID={titleTestID}
            accessibilityRole="header"
            style={[type.h2, styles.barTitle, { color: theme.colors.textPrimary }]}
          >
            {title}
          </Text>
        </View>
        <View style={styles.barTrailing}>{trailing ?? <View style={styles.barSpacer} />}</View>
      </View>
    );
  }

  return (
    <View testID={testID} style={[styles.large, style]}>
      <Text
        testID={titleTestID}
        accessibilityRole="header"
        style={[type.h1, { color: theme.colors.textPrimary }]}
      >
        {title}
      </Text>
      {subtitle !== undefined ? (
        <Text style={[type.caption, styles.subtitle, { color: theme.colors.textSecondary }]}>
          {subtitle}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  large: {
    paddingTop: 8,
  },
  subtitle: {
    marginTop: 4,
  },
  bar: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
  },
  barTitleWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  barTitle: {
    textAlign: 'center',
  },
  barTrailing: {
    minWidth: layout.minTouchTarget,
    minHeight: layout.minTouchTarget,
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  barSpacer: {
    width: layout.minTouchTarget,
    height: layout.minTouchTarget,
  },
  iconButton: {
    width: layout.minTouchTarget,
    height: layout.minTouchTarget,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
