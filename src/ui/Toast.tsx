import { useEffect, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Image,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { useTheme, useTypography } from '@/design/theme';
import { radii, spacing } from '@/design/tokens';
import { MASCOT_SOURCES } from './mascot';

export const TOAST_FADE_DURATION_MS = 150;
export const TOAST_MASCOT_SIZE = 36;

export interface ToastProps {
  readonly message: string;
  readonly showMascot?: boolean;
  readonly bottomOffset?: number;
  readonly testID?: string;
  readonly style?: StyleProp<ViewStyle>;
}

/**
 * Success-only toast visual: inverse surface pill, optional 36 dp saved
 * mascot, polite live region, 150 ms opacity fade unless reduce-motion is on.
 */
export function Toast({
  message,
  showMascot = false,
  bottomOffset = 24,
  testID = 'toast',
  style,
}: ToastProps) {
  const theme = useTheme();
  const type = useTypography();
  const colors = theme.colors;
  const [reduceMotion, setReduceMotion] = useState(false);
  const [opacity] = useState(() => new Animated.Value(1));

  useEffect(() => {
    let active = true;
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', (enabled) => {
      if (active) setReduceMotion(enabled);
    });
    AccessibilityInfo.isReduceMotionEnabled()
      .then((enabled) => {
        if (active) setReduceMotion(enabled);
      })
      .catch(() => undefined);
    return () => {
      active = false;
      subscription.remove();
    };
  }, []);

  useEffect(() => {
    if (reduceMotion) {
      opacity.setValue(1);
      return undefined;
    }
    opacity.setValue(0);
    const animation = Animated.timing(opacity, {
      toValue: 1,
      duration: TOAST_FADE_DURATION_MS,
      useNativeDriver: true,
    });
    animation.start();
    return () => {
      animation.stop();
    };
  }, [opacity, reduceMotion]);

  return (
    <View pointerEvents="box-none" style={[styles.positioner, { bottom: bottomOffset }, style]}>
      <Animated.View testID="toast-frame" style={[styles.frame, { opacity }]}>
        <View
          testID={testID}
          accessible
          accessibilityLiveRegion="polite"
          style={[
            styles.toast,
            {
              backgroundColor: colors.inverseSurface,
            },
          ]}
        >
          {showMascot ? (
            <View
              testID="toast-mascot"
              style={[styles.mascotBackdrop, { backgroundColor: colors.mascotBackdrop }]}
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
            >
              <Image
                testID="toast-mascot-image"
                source={MASCOT_SOURCES.saved}
                style={styles.mascot}
                resizeMode="contain"
                accessible={false}
                importantForAccessibility="no"
              />
            </View>
          ) : null}
          <Text style={[type.body, styles.message, { color: colors.onInverseSurface }]}>
            {message}
          </Text>
        </View>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  positioner: {
    position: 'absolute',
    left: spacing.xl,
    right: spacing.xl,
    alignItems: 'center',
  },
  frame: {
    width: '100%',
    maxWidth: 520,
  },
  toast: {
    minHeight: 48,
    borderRadius: radii.card,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.lg,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    width: '100%',
  },
  mascotBackdrop: {
    width: TOAST_MASCOT_SIZE,
    height: TOAST_MASCOT_SIZE,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  mascot: {
    width: TOAST_MASCOT_SIZE,
    height: TOAST_MASCOT_SIZE,
  },
  message: {
    flexShrink: 1,
    flexGrow: 1,
  },
});
