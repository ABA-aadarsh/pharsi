import { useEffect, useRef, type ComponentRef, type ReactNode } from 'react';
import {
  AccessibilityInfo,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme, useTypography } from '@/design/theme';
import { radii, spacing } from '@/design/tokens';

export interface SheetProps {
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly title: string;
  readonly children: ReactNode;
  readonly footer?: ReactNode;
  readonly testID?: string;
  readonly titleTestID?: string;
  readonly dismissOnScrimPress?: boolean;
  readonly maxHeightRatio?: number;
}

/** Bottom sheet shell with scrim, drag handle, 28 dp top radius and scroll body. */
export function Sheet({
  visible,
  onClose,
  title,
  children,
  footer,
  testID,
  titleTestID,
  dismissOnScrimPress = true,
  maxHeightRatio = 0.85,
}: SheetProps) {
  const theme = useTheme();
  const type = useTypography();
  const insets = useSafeAreaInsets();
  const titleRef = useRef<ComponentRef<typeof Text>>(null);
  const colors = theme.colors;

  useEffect(() => {
    if (!visible) return;
    const node = titleRef.current;
    if (node === null) return;
    try {
      AccessibilityInfo.sendAccessibilityEvent(node, 'focus');
    } catch (_error) {
      return;
    }
  }, [visible]);

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
      statusBarTranslucent
    >
      <View style={styles.root}>
        <Pressable
          style={[StyleSheet.absoluteFill, { backgroundColor: colors.scrim }]}
          onPress={dismissOnScrimPress ? onClose : undefined}
          accessible={false}
          importantForAccessibility="no"
          accessibilityElementsHidden
        />
        <View
          testID={testID}
          accessibilityViewIsModal
          style={[
            styles.sheet,
            {
              backgroundColor: colors.surfaceRaised,
              borderColor: colors.outline,
              paddingBottom: insets.bottom + spacing.lg,
              maxHeight: `${String(Math.round(maxHeightRatio * 100))}%`,
            },
          ]}
        >
          <View
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            style={[styles.handle, { backgroundColor: colors.outlineStrong }]}
          />
          <View style={styles.header}>
            <Text
              ref={titleRef}
              testID={titleTestID}
              accessibilityRole="header"
              style={[type.h2, { color: colors.textPrimary }]}
            >
              {title}
            </Text>
          </View>
          <ScrollView
            style={styles.scroll}
            contentContainerStyle={styles.body}
            keyboardShouldPersistTaps="handled"
          >
            {children}
          </ScrollView>
          {footer !== undefined ? <View style={styles.footer}>{footer}</View> : null}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  sheet: {
    borderTopLeftRadius: radii.sheet,
    borderTopRightRadius: radii.sheet,
    borderTopWidth: 1,
    paddingTop: spacing.sm,
    width: '100%',
    maxWidth: 560,
    alignSelf: 'center',
  },
  handle: {
    width: 36,
    height: 4,
    borderRadius: radii.pill,
    alignSelf: 'center',
    marginBottom: spacing.sm,
  },
  header: {
    paddingHorizontal: spacing.xl,
    paddingBottom: spacing.sm,
  },
  scroll: {
    flexShrink: 1,
  },
  body: {
    paddingHorizontal: spacing.xl,
    paddingBottom: spacing.lg,
    gap: spacing.md,
  },
  footer: {
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.sm,
    gap: spacing.sm,
  },
});
