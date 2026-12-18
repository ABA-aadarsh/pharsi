import { View, type StyleProp, type ViewStyle } from 'react-native';
import { useTheme } from '@/design/theme';
import { radii } from '@/design/tokens';

export interface ProgressBarProps {
  /** Fraction in 0..1; values outside are clamped. */
  readonly progress: number;
  readonly tone?: 'primary' | 'danger';
  /** Text exposed as accessibilityValue.text, e.g. `Rs 250 of Rs 1,000`. */
  readonly accessibilityValueText: string;
  readonly accessibilityLabel?: string;
  readonly testID?: string;
  readonly style?: StyleProp<ViewStyle>;
}

/** 10 dp rounded progress bar with progressbar role and value text. */
export function ProgressBar({
  progress,
  tone = 'primary',
  accessibilityValueText,
  accessibilityLabel,
  testID,
  style,
}: ProgressBarProps) {
  const theme = useTheme();
  const safeProgress = Number.isFinite(progress) ? Math.min(1, Math.max(0, progress)) : 0;
  const now = Math.round(safeProgress * 100);
  const fillColor = tone === 'danger' ? theme.colors.dangerFill : theme.colors.primary;
  return (
    <View
      testID={testID}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={accessibilityLabel}
      accessibilityValue={{ min: 0, max: 100, now, text: accessibilityValueText }}
      style={[
        {
          height: 10,
          borderRadius: radii.pill,
          backgroundColor: theme.colors.surfaceStrong,
          overflow: 'hidden',
        },
        style,
      ]}
    >
      <View
        testID={testID !== undefined ? `${testID}-fill` : 'progress-fill'}
        style={{
          width: `${String(safeProgress * 100)}%`,
          height: '100%',
          borderRadius: radii.pill,
          backgroundColor: fillColor,
        }}
      />
    </View>
  );
}
