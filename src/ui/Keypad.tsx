import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { Delete } from 'lucide-react-native';
import { en } from '@/copy/en';
import { useTheme, useTypography } from '@/design/theme';
import { radii, spacing } from '@/design/tokens';
import { pressBackspace, pressDecimal, pressDigit, type KeypadState } from '@/domain/keypad';

export interface KeypadProps {
  readonly state: KeypadState;
  readonly onChange: (next: KeypadState) => void;
  readonly disabled?: boolean;
  readonly testID?: string;
  readonly style?: StyleProp<ViewStyle>;
}

type KeyDefinition =
  | {
      readonly id: string;
      readonly kind: 'digit';
      readonly digit: string;
      readonly label: string;
      readonly accessibilityLabel: string;
    }
  | {
      readonly id: 'decimal';
      readonly kind: 'decimal';
      readonly label: string;
      readonly accessibilityLabel: string;
    }
  | {
      readonly id: 'backspace';
      readonly kind: 'backspace';
      readonly accessibilityLabel: string;
    };

const KEY_ROWS: readonly (readonly KeyDefinition[])[] = [
  [
    { id: '1', kind: 'digit', digit: '1', label: '1', accessibilityLabel: '1' },
    { id: '2', kind: 'digit', digit: '2', label: '2', accessibilityLabel: '2' },
    { id: '3', kind: 'digit', digit: '3', label: '3', accessibilityLabel: '3' },
  ],
  [
    { id: '4', kind: 'digit', digit: '4', label: '4', accessibilityLabel: '4' },
    { id: '5', kind: 'digit', digit: '5', label: '5', accessibilityLabel: '5' },
    { id: '6', kind: 'digit', digit: '6', label: '6', accessibilityLabel: '6' },
  ],
  [
    { id: '7', kind: 'digit', digit: '7', label: '7', accessibilityLabel: '7' },
    { id: '8', kind: 'digit', digit: '8', label: '8', accessibilityLabel: '8' },
    { id: '9', kind: 'digit', digit: '9', label: '9', accessibilityLabel: '9' },
  ],
  [
    {
      id: 'decimal',
      kind: 'decimal',
      label: '.',
      accessibilityLabel: en.add.decimalA11y,
    },
    { id: '0', kind: 'digit', digit: '0', label: '0', accessibilityLabel: '0' },
    { id: 'backspace', kind: 'backspace', accessibilityLabel: en.add.backspaceA11y },
  ],
];

function nextStateFor(key: KeyDefinition, state: KeypadState): KeypadState {
  if (key.kind === 'digit') return pressDigit(state, key.digit);
  if (key.kind === 'decimal') return pressDecimal(state);
  return pressBackspace(state);
}

/** Shared 3x4 amount keypad used by Add/Edit and the budget editor. */
export function Keypad({ state, onChange, disabled = false, testID, style }: KeypadProps) {
  const theme = useTheme();
  const type = useTypography();
  const colors = theme.colors;
  return (
    <View testID={testID} style={[styles.root, style]}>
      {KEY_ROWS.map((row, rowIndex) => (
        <View key={`row-${String(rowIndex)}`} style={styles.row}>
          {row.map((key) => (
            <Pressable
              key={key.id}
              testID={`keypad-key-${key.id}`}
              onPress={() => {
                if (disabled) return;
                const next = nextStateFor(key, state);
                if (next.raw !== state.raw) onChange(next);
              }}
              disabled={disabled}
              accessibilityRole="button"
              accessibilityLabel={key.accessibilityLabel}
              accessibilityState={{ disabled }}
              style={({ pressed }) => [
                styles.key,
                {
                  backgroundColor: pressed && !disabled ? colors.surfaceStrong : colors.surface,
                  borderColor: colors.outline,
                  opacity: disabled ? 0.5 : 1,
                },
              ]}
            >
              {key.kind === 'backspace' ? (
                <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                  <Delete size={24} strokeWidth={2} color={colors.textPrimary} />
                </View>
              ) : (
                <Text style={[type.h2, { color: colors.textPrimary }]}>{key.label}</Text>
              )}
            </Pressable>
          ))}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    gap: spacing.sm,
  },
  row: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  key: {
    flex: 1,
    minHeight: 56,
    borderRadius: radii.input,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing.sm,
  },
});
