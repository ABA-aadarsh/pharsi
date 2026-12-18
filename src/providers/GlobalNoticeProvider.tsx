/**
 * Global failure notice overlay (UX §3.2, §5.11; diagnostics spec §7).
 *
 * Shows one floating ErrorNotice with Details opening the Incident sheet.
 * Proactive background failures are throttled per incident code to at most one
 * visible notice per 10 minutes per session; every failure still logs its own
 * incident in the service/logger boundary. User-initiated failures pass
 * `{ throttled: false }` (the default) and are never throttled.
 */
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { IncidentNoticeView } from '@/copy/presenters';
import { spacing } from '@/design/tokens';
import { ErrorNotice } from '@/ui/ErrorNotice';
import { useIncidentSheet } from './IncidentSheetProvider';

export const PROACTIVE_NOTICE_THROTTLE_MS = 10 * 60_000;

export interface ShowGlobalNoticeOptions {
  /** True for proactive background failures (startup/foreground/restore/log health). */
  readonly throttled?: boolean;
}

export interface GlobalNoticeContextValue {
  readonly notice: IncidentNoticeView | null;
  /** Returns true when the notice was displayed (false when throttled). */
  readonly showGlobalNotice: (
    notice: IncidentNoticeView,
    options?: ShowGlobalNoticeOptions,
  ) => boolean;
  readonly clearGlobalNotice: () => void;
}

const GlobalNoticeContext = createContext<GlobalNoticeContextValue | null>(null);

export interface GlobalNoticeProviderProps {
  readonly children: ReactNode;
  readonly initialNotice?: IncidentNoticeView | null;
  /** Injectable clock source for deterministic throttle tests. */
  readonly now?: () => number;
}

function defaultNow(): number {
  return Date.now();
}

export function GlobalNoticeProvider({
  children,
  initialNotice = null,
  now = defaultNow,
}: GlobalNoticeProviderProps) {
  const [notice, setNotice] = useState<IncidentNoticeView | null>(initialNotice);
  const insets = useSafeAreaInsets();
  const { openIncident } = useIncidentSheet();
  const [throttleMap] = useState<Map<string, number>>(() => {
    const seeded = new Map<string, number>();
    if (initialNotice !== null) seeded.set(initialNotice.code, now());
    return seeded;
  });

  const showGlobalNotice = useCallback(
    (next: IncidentNoticeView, options?: ShowGlobalNoticeOptions): boolean => {
      const current = now();
      if (options?.throttled === true) {
        const lastShown = throttleMap.get(next.code);
        if (lastShown !== undefined && current - lastShown < PROACTIVE_NOTICE_THROTTLE_MS) {
          return false;
        }
        throttleMap.set(next.code, current);
      }
      setNotice(next);
      return true;
    },
    [now, throttleMap],
  );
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
