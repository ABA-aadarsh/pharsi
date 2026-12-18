import { useState, type ReactNode } from 'react';
import {
  StyleSheet,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { useTheme, useTypography } from '@/design/theme';
import { radii, spacing } from '@/design/tokens';

export interface TextFieldProps extends Omit<TextInputProps, 'style'> {
  readonly label?: string;
  readonly helperText?: string;
  readonly errorText?: string;
  readonly leadingIcon?: ReactNode;
  readonly containerStyle?: StyleProp<ViewStyle>;
  readonly inputStyle?: StyleProp<TextStyle>;
}

/** Shared text input style: surface fill, 16 radius, 56 min height, focus border. */
export function TextField({
  label,
  helperText,
  errorText,
  leadingIcon,
  containerStyle,
  inputStyle,
  accessibilityLabel,
  onFocus,
  onBlur,
  editable = true,
  ...inputProps
}: TextFieldProps) {
  const theme = useTheme();
  const type = useTypography();
  const colors = theme.colors;
  const [focused, setFocused] = useState(false);
  const borderColor =
    errorText !== undefined ? colors.dangerText : focused ? colors.primary : colors.outlineStrong;
  return (
    <View style={[styles.container, containerStyle]}>
      {label !== undefined ? (
        <Text style={[type.label, { color: colors.textSecondary }]}>{label}</Text>
      ) : null}
      <View
        style={[
          styles.inputWrap,
          {
            backgroundColor: colors.surface,
            borderColor,
            opacity: editable ? 1 : 0.6,
          },
        ]}
      >
        {leadingIcon !== undefined ? (
          <View
            style={styles.leading}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          >
            {leadingIcon}
          </View>
        ) : null}
        <TextInput
          {...inputProps}
          editable={editable}
          accessibilityLabel={accessibilityLabel ?? label}
          placeholderTextColor={colors.textTertiary}
          onFocus={(event) => {
            setFocused(true);
            onFocus?.(event);
          }}
          onBlur={(event) => {
            setFocused(false);
            onBlur?.(event);
          }}
          style={[type.body, styles.input, { color: colors.textPrimary }, inputStyle]}
        />
      </View>
      {errorText !== undefined ? (
        <Text
          accessibilityLiveRegion="polite"
          style={[type.bodySmall, { color: colors.dangerText }]}
        >
          {errorText}
        </Text>
      ) : helperText !== undefined ? (
        <Text style={[type.bodySmall, { color: colors.textSecondary }]}>{helperText}</Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: spacing.xs,
  },
  inputWrap: {
    minHeight: 56,
    borderRadius: radii.input,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
  },
  leading: {
    marginRight: spacing.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  input: {
    flex: 1,
    paddingVertical: 0,
    margin: 0,
  },
});
