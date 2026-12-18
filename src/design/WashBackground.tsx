import type { ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useTheme } from './theme';

export interface WashBackgroundProps {
  readonly children: ReactNode;
  readonly style?: StyleProp<ViewStyle>;
  readonly testID?: string;
}

/**
 * Vertical top wash from `primaryWash` to `background` used by Today and
 * Onboarding (UX §4.3). The gradient sits behind the content and extends
 * behind the status bar for edge-to-edge layouts.
 */
export function WashBackground({ children, style, testID }: WashBackgroundProps) {
  const theme = useTheme();
  return (
    <View
      testID={testID}
      style={[styles.root, { backgroundColor: theme.colors.background }, style]}
    >
      <LinearGradient
        colors={[theme.colors.primaryWash, theme.colors.background]}
        start={{ x: 0.5, y: 0 }}
        end={{ x: 0.5, y: 1 }}
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
      />
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
});
