import { Text, type StyleProp, type TextStyle } from 'react-native';
import { useTheme, useTypography } from '@/design/theme';

export interface SectionLabelProps {
  readonly label: string;
  readonly style?: StyleProp<TextStyle>;
  readonly testID?: string;
}

/** Uppercase section eyebrow (sectionLabel typography). */
export function SectionLabel({ label, style, testID }: SectionLabelProps) {
  const theme = useTheme();
  const type = useTypography();
  return (
    <Text
      testID={testID}
      accessibilityRole="header"
      style={[type.sectionLabel, { color: theme.colors.textTertiary }, style]}
    >
      {label}
    </Text>
  );
}
