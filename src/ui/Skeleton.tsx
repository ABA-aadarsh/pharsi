import { View, type DimensionValue, type StyleProp, type ViewStyle } from 'react-native';
import { useTheme } from '@/design/theme';
import { radii } from '@/design/tokens';

export interface SkeletonBlockProps {
  readonly width?: DimensionValue;
  readonly height: number;
  readonly radius?: number;
  readonly style?: StyleProp<ViewStyle>;
  readonly testID?: string;
}

/** Static loading block using the `skeleton` token; hidden from accessibility. */
export function SkeletonBlock({
  width = '100%',
  height,
  radius = radii.badge,
  style,
  testID,
}: SkeletonBlockProps) {
  const theme = useTheme();
  return (
    <View
      testID={testID}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[
        {
          width,
          height,
          borderRadius: radius,
          backgroundColor: theme.colors.skeleton,
        },
        style,
      ]}
    />
  );
}
