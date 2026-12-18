import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { useTheme, useTypography } from '@/design/theme';
import { radii, spacing } from '@/design/tokens';

export interface SegmentedOption {
  readonly value: string;
  readonly label: string;
  readonly accessibilityLabel?: string;
  readonly testID?: string;
}

export interface SegmentedControlProps {
  readonly options: readonly SegmentedOption[];
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly accessibilityLabel?: string;
  readonly testID?: string;
  readonly style?: StyleProp<ViewStyle>;
}

/** Two or three equal options, 48 dp container, selected pill on `surface`. */
export function SegmentedControl({
  options,
  value,
  onChange,
  accessibilityLabel,
  testID,
  style,
}: SegmentedControlProps) {
  const theme = useTheme();
  const type = useTypography();
  const colors = theme.colors;
  return (
    <View
      testID={testID}
      accessibilityLabel={accessibilityLabel}
      style={[styles.container, { backgroundColor: colors.surfaceMuted }, style]}
    >
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <Pressable
            key={option.value}
            testID={option.testID}
            onPress={() => {
              onChange(option.value);
            }}
            accessibilityRole="tab"
            accessibilityLabel={option.accessibilityLabel ?? option.label}
            accessibilityState={{ selected }}
            hitSlop={2}
            style={[
              styles.option,
              selected
                ? {
                    backgroundColor: colors.surface,
                    borderColor: colors.outline,
                  }
                : null,
            ]}
          >
            <Text
              style={[
                type.label,
                styles.label,
                { color: selected ? colors.primaryText : colors.textSecondary },
              ]}
            >
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    minHeight: 48,
    borderRadius: radii.input,
    padding: 2,
    gap: 2,
  },
  option: {
    flex: 1,
    minHeight: 44,
    borderRadius: radii.input - 4,
    borderWidth: 1,
    borderColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.sm,
  },
  label: {
    textAlign: 'center',
    flexShrink: 1,
  },
});
