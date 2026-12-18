import { Image, View, type StyleProp, type ViewStyle } from 'react-native';
import { useTheme } from '@/design/theme';
import { MASCOT_SOURCES, type MascotPose } from './mascot';

export interface MascotBadgeProps {
  readonly pose: MascotPose;
  readonly size: number;
  /**
   * Accessibility label for mascot illustrations that carry the message
   * (copy deck §11). Omit for decorative placements.
   */
  readonly accessibilityLabel?: string;
  readonly testID?: string;
  readonly style?: StyleProp<ViewStyle>;
}

/**
 * Rounded squircle mascot badge: circle/squircle radius 36% of size, filled
 * with `mascotBackdrop`, 1 dp `mascotBackdropOutline`, PNG at 88% `contain`.
 * No shadow or animation. Hidden from screen readers unless labelled.
 */
export function MascotBadge({ pose, size, accessibilityLabel, testID, style }: MascotBadgeProps) {
  const theme = useTheme();
  const imageSize = size * 0.88;
  const decorative = accessibilityLabel === undefined;
  return (
    <View
      testID={testID}
      accessible={!decorative}
      {...(decorative ? {} : { accessibilityRole: 'image' as const, accessibilityLabel })}
      accessibilityElementsHidden={decorative}
      importantForAccessibility={decorative ? 'no-hide-descendants' : 'yes'}
      style={[
        {
          width: size,
          height: size,
          borderRadius: Math.round(size * 0.36),
          backgroundColor: theme.colors.mascotBackdrop,
          borderWidth: 1,
          borderColor: theme.colors.mascotBackdropOutline,
          alignItems: 'center',
          justifyContent: 'center',
        },
        style,
      ]}
    >
      <Image
        testID={testID !== undefined ? `${testID}-image` : 'mascot-image'}
        source={MASCOT_SOURCES[pose]}
        style={{ width: imageSize, height: imageSize }}
        resizeMode="contain"
        accessible={false}
        accessibilityElementsHidden
        importantForAccessibility="no"
      />
    </View>
  );
}
