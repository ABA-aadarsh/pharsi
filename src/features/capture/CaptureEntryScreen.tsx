/**
 * Capture review modal screen (capture spec §4.2, architecture §6.4).
 *
 * Takes a pending capture candidate once on mount, then renders either the
 * prefilled capture EntryForm, a missing/expired empty state, or a failed-read
 * ErrorState with retry and Details. Closing or Android hardware back discards
 * the candidate silently and replaces to Today.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { BackHandler, StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { en } from '@/copy/en';
import type { IncidentNoticeView } from '@/copy/presenters';
import { fireAndForget } from '@/core/event-action';
import type { CaptureCandidateView } from '@/domain/capture';
import { useTheme } from '@/design/theme';
import { layout, radii, spacing } from '@/design/tokens';
import { useBootstrap } from '@/providers/bootstrap-context';
import { useIncidentSheet } from '@/providers/IncidentSheetProvider';
import { Button } from '@/ui/Button';
import { EmptyState } from '@/ui/EmptyState';
import { ErrorState } from '@/ui/ErrorState';
import { ScreenHeader } from '@/ui/ScreenHeader';
import { SkeletonBlock } from '@/ui/Skeleton';
import { EntryForm } from '@/features/add-entry';
import { noticeFromCaptureError } from './notice';

export interface CaptureEntryScreenProps {
  readonly captureId: string | null;
}

type CaptureReadState =
  | { readonly status: 'loading' }
  | { readonly status: 'failed'; readonly view: IncidentNoticeView }
  | { readonly status: 'missing' }
  | { readonly status: 'ready'; readonly candidate: CaptureCandidateView };

interface CaptureShellProps {
  readonly testID?: string;
  readonly onClose: () => void;
  readonly children: ReactNode;
}

function CaptureShell({ testID = 'capture-entry-screen', onClose, children }: CaptureShellProps) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View
      testID={testID}
      style={[
        styles.root,
        {
          backgroundColor: theme.colors.background,
          paddingTop: insets.top,
          paddingBottom: insets.bottom,
        },
      ]}
    >
      <View style={styles.column}>
        <ScreenHeader
          mode="bar"
          title={en.capture.reviewTitle}
          onClose={onClose}
          closeLabel={en.add.closeA11y}
          leadingTestID="capture-close-button"
        />
        {children}
      </View>
    </View>
  );
}

function CaptureLoading() {
  return (
    <View testID="capture-entry-loading" style={styles.loading}>
      <SkeletonBlock height={48} radius={radii.input} />
      <SkeletonBlock height={96} width="70%" radius={radii.card} style={styles.centered} />
      <View style={styles.chipRow}>
        <SkeletonBlock width={112} height={44} radius={999} />
        <SkeletonBlock width={96} height={44} radius={999} />
        <SkeletonBlock width={128} height={44} radius={999} />
      </View>
      <SkeletonBlock height={56} radius={radii.input} />
      <SkeletonBlock width={180} height={44} radius={999} />
      <View style={styles.footerSkeleton}>
        <SkeletonBlock height={56} radius={radii.button} />
        <SkeletonBlock height={248} radius={radii.input} />
      </View>
    </View>
  );
}

export function CaptureEntryScreen({ captureId }: CaptureEntryScreenProps) {
  const router = useRouter();
  const { services } = useBootstrap();
  const { openIncident } = useIncidentSheet();
  const normalizedId = captureId !== null && captureId.trim().length > 0 ? captureId : null;
  const [state, setState] = useState<CaptureReadState>(() =>
    normalizedId === null ? { status: 'missing' } : { status: 'loading' },
  );
  const [retrying, setRetrying] = useState(false);
  const requestedRef = useRef(false);
  const busyRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const goToToday = useCallback((): void => {
    router.replace('/today');
  }, [router]);

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      goToToday();
      return true;
    });
    return () => {
      subscription.remove();
    };
  }, [goToToday]);

  const loadCapture = useCallback(
    async (id: string, trigger: 'screen_load' | 'user_retry'): Promise<void> => {
      if (busyRef.current) return;
      busyRef.current = true;
      if (trigger === 'user_retry') setRetrying(true);
      try {
        const result = await services.capture.takeCapture(id, { source: 'capture', trigger });
        if (!mountedRef.current) return;
        if (!result.ok) {
          setState({ status: 'failed', view: noticeFromCaptureError(result.error) });
          return;
        }
        setState(
          result.value === null
            ? { status: 'missing' }
            : { status: 'ready', candidate: result.value },
        );
      } catch (error: unknown) {
        if (!mountedRef.current) return;
        setState({ status: 'failed', view: noticeFromCaptureError(error) });
      } finally {
        busyRef.current = false;
        if (mountedRef.current) setRetrying(false);
      }
    },
    [services],
  );

  useEffect(() => {
    if (normalizedId === null) return;
    if (requestedRef.current) return;
    requestedRef.current = true;
    fireAndForget(loadCapture(normalizedId, 'screen_load'), (error: unknown) => {
      if (!mountedRef.current) return;
      setState({ status: 'failed', view: noticeFromCaptureError(error) });
    });
  }, [normalizedId, loadCapture]);

  const handleRetry = useCallback((): void => {
    if (normalizedId === null) return;
    fireAndForget(loadCapture(normalizedId, 'user_retry'), (error: unknown) => {
      if (!mountedRef.current) return;
      setState({ status: 'failed', view: noticeFromCaptureError(error) });
    });
  }, [loadCapture, normalizedId]);

  if (state.status === 'ready') {
    const { candidate } = state;
    return (
      <EntryForm
        key={candidate.id}
        mode="capture"
        captureDraft={{
          amountMinor: candidate.amountMinor,
          kind: candidate.kind,
          occurredOn: candidate.occurredOn,
          sourceAppLabel: candidate.sourceAppLabel,
        }}
        onSaved={goToToday}
      />
    );
  }

  if (state.status === 'missing') {
    return (
      <CaptureShell testID="capture-missing" onClose={goToToday}>
        <View style={styles.missingWrap}>
          <EmptyState
            pose="peek"
            mascotSize={112}
            mascotAccessibilityLabel={en.a11y.mascot.peek}
            title={en.capture.missingTitle}
            body={en.capture.missingBody}
          >
            <Button
              label={en.capture.missingButton}
              variant="primary"
              fullWidth
              onPress={goToToday}
              testID="capture-missing-today-button"
            />
          </EmptyState>
        </View>
      </CaptureShell>
    );
  }

  if (state.status === 'failed') {
    const errorView = state.view;
    return (
      <CaptureShell onClose={goToToday}>
        <ErrorState
          view={errorView}
          onRetry={handleRetry}
          onDetails={() => {
            openIncident(errorView);
          }}
          retrying={retrying}
          style={styles.errorState}
        />
      </CaptureShell>
    );
  }

  return (
    <CaptureShell onClose={goToToday}>
      <CaptureLoading />
    </CaptureShell>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  column: {
    flex: 1,
    width: '100%',
    maxWidth: layout.contentMaxWidth,
    alignSelf: 'center',
  },
  loading: {
    flex: 1,
    paddingHorizontal: layout.screenHorizontalPadding,
    paddingTop: spacing.sm,
    gap: spacing.lg,
  },
  centered: {
    alignSelf: 'center',
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  footerSkeleton: {
    gap: spacing.sm,
  },
  errorState: {
    paddingHorizontal: 0,
  },
  missingWrap: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: layout.screenHorizontalPadding,
  },
});
