/**
 * Global failure notice overlay (P5 baseline of the global ErrorSnackbar).
 * Shows one floating ErrorNotice with Details opening the Incident sheet.
 * P11 adds proactive-failure throttling and log-write notification wiring.
 */
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { IncidentNoticeView } from '@/copy/presenters';
import { spacing } from '@/design/tokens';
import { ErrorNotice } from '@/ui/ErrorNotice';
import { useIncidentSheet } from './IncidentSheetProvider';

export interface GlobalNoticeContextValue {
  readonly notice: IncidentNoticeView | null;
  readonly showGlobalNotice: (notice: IncidentNoticeView) => void;
  readonly clearGlobalNotice: () => void;
}

const GlobalNoticeContext = createContext<GlobalNoticeContextValue | null>(null);

export interface GlobalNoticeProviderProps {
  readonly children: ReactNode;
  readonly initialNotice?: IncidentNoticeView | null;
}

export function GlobalNoticeProvider({
  children,
  initialNotice = null,
}: GlobalNoticeProviderProps) {
  const [notice, setNotice] = useState<IncidentNoticeView | null>(initialNotice);
  const insets = useSafeAreaInsets();
  const { openIncident } = useIncidentSheet();

  const showGlobalNotice = useCallback((next: IncidentNoticeView): void => {
    setNotice(next);
  }, []);
  const clearGlobalNotice = useCallback((): void => {
    setNotice(null);
  }, []);

  const value = useMemo<GlobalNoticeContextValue>(
    () => ({ notice, showGlobalNotice, clearGlobalNotice }),
    [notice, showGlobalNotice, clearGlobalNotice],
  );

  return (
    <GlobalNoticeContext.Provider value={value}>
      {children}
      {notice !== null ? (
        <View
          pointerEvents="box-none"
          style={[styles.overlay, { paddingTop: insets.top + spacing.sm }]}
        >
          <ErrorNotice
            testID="global-error-notice"
            view={notice}
            onDetails={() => {
              openIncident(notice);
            }}
            style={styles.notice}
          />
        </View>
      ) : null}
    </GlobalNoticeContext.Provider>
  );
}

export function useGlobalNotice(): GlobalNoticeContextValue {
  const value = useContext(GlobalNoticeContext);
  if (value === null) {
    throw new Error('useGlobalNotice must be used within GlobalNoticeProvider');
  }
  return value;
}

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    paddingHorizontal: spacing.xl,
    alignItems: 'center',
  },
  notice: {
    width: '100%',
    maxWidth: 560,
  },
});
