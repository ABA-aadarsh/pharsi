/**
 * Toast provider (UX §3.1): one toast at a time, new toast replaces current,
 * 2800 ms auto-dismiss, polite live region, optional 36 dp saved mascot.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Toast } from '@/ui/Toast';

export const TOAST_DURATION_MS = 2800;

export interface ToastInput {
  readonly message: string;
  readonly mascot?: boolean;
}

interface ToastState {
  readonly id: number;
  readonly message: string;
  readonly mascot: boolean;
}

export interface ToastContextValue {
  readonly toast: ToastState | null;
  readonly showToast: (input: ToastInput) => void;
  readonly hideToast: () => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export interface ToastProviderProps {
  readonly children: ReactNode;
  /** Controlled one-shot toast; each new id replaces and shows the current toast. */
  readonly externalToast?: ToastSignal | null;
}

export interface ToastSignal {
  readonly id: number;
  readonly input: ToastInput;
}

export function ToastProvider({ children, externalToast = null }: ToastProviderProps) {
  const insets = useSafeAreaInsets();
  const [toast, setToast] = useState<ToastState | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sequenceRef = useRef(0);

  const clearTimer = useCallback((): void => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => clearTimer, [clearTimer]);

  const hideToast = useCallback((): void => {
    clearTimer();
    setToast(null);
  }, [clearTimer]);

  const showToast = useCallback(
    (input: ToastInput): void => {
      clearTimer();
      sequenceRef.current += 1;
      const next: ToastState = {
        id: sequenceRef.current,
        message: input.message,
        mascot: input.mascot === true,
      };
      setToast(next);
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        setToast((current) => (current !== null && current.id === next.id ? null : current));
      }, TOAST_DURATION_MS);
    },
    [clearTimer],
  );

  useEffect(() => {
    if (externalToast === null) return;
    showToast(externalToast.input);
  }, [externalToast, showToast]);

  const value = useMemo<ToastContextValue>(
    () => ({ toast, showToast, hideToast }),
    [toast, showToast, hideToast],
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      {toast !== null ? (
        <Toast
          key={toast.id}
          message={toast.message}
          showMascot={toast.mascot}
          bottomOffset={insets.bottom + 76}
        />
      ) : null}
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const value = useContext(ToastContext);
  if (value === null) {
    throw new Error('useToast must be used within ToastProvider');
  }
  return value;
}
