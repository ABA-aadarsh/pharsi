import { Alert } from 'react-native';
import { en } from '@/copy/en';

export interface ConfirmDialogOptions {
  readonly title: string;
  readonly message?: string;
  readonly confirmLabel: string;
  readonly cancelLabel?: string;
  readonly destructive?: boolean;
  readonly onConfirm: () => void;
  readonly onCancel?: () => void;
}

/**
 * Android native confirmation dialog (UX §3.5). Cancel is always available and
 * is the default dismissal; confirm/cancel callbacks are synchronous.
 */
export function showConfirmDialog(options: ConfirmDialogOptions): void {
  Alert.alert(
    options.title,
    options.message,
    [
      {
        text: options.cancelLabel ?? en.common.cancel,
        style: 'cancel',
        ...(options.onCancel !== undefined ? { onPress: options.onCancel } : {}),
      },
      {
        text: options.confirmLabel,
        style: options.destructive === true ? 'destructive' : 'default',
        onPress: options.onConfirm,
      },
    ],
    { cancelable: true },
  );
}
