/**
 * Loading overlay shown while a picked backup file is read and validated.
 */
import { ActivityIndicator, Modal, StyleSheet, View } from 'react-native';
import { useTheme } from '@/design/theme';

export interface RestoreLoadingOverlayProps {
  readonly visible: boolean;
}

function ignoreRequestClose(): void {
  return undefined;
}

export function RestoreLoadingOverlay({ visible }: RestoreLoadingOverlayProps) {
  const theme = useTheme();
  if (!visible) return null;
  return (
    <Modal
      visible
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={ignoreRequestClose}
    >
      <View
        testID="restore-loading-overlay"
        accessibilityViewIsModal
        style={[styles.overlay, { backgroundColor: theme.colors.background }]}
      >
        <ActivityIndicator size="large" color={theme.colors.primary} />
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    opacity: 0.92,
  },
});
