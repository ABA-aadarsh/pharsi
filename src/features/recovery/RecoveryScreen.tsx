/**
 * Recovery screen for fatal startup/database failures (UX §5.11, FR-096).
 * P5 baseline: recovery copy, incident card with Details, and a real Try again
 * that reruns database initialization/migrations. P10 adds Restore from backup
 * and P11 adds Export diagnostics; no dead buttons are shown before then.
 */
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { en } from '@/copy/en';
import { buildIncidentNoticeView } from '@/copy/presenters';
import { useTheme, useTypography } from '@/design/theme';
import { layout, spacing } from '@/design/tokens';
import type { AppFailure } from '@/domain/errors';
import { useIncidentSheet } from '@/providers/IncidentSheetProvider';
import { Button } from '@/ui/Button';
import { ErrorNotice } from '@/ui/ErrorNotice';
import { MascotBadge } from '@/ui/MascotBadge';

export interface RecoveryScreenProps {
  readonly failure: AppFailure;
  readonly onTryAgain: () => void;
  readonly retrying?: boolean;
}

export function RecoveryScreen({ failure, onTryAgain, retrying = false }: RecoveryScreenProps) {
  const theme = useTheme();
  const type = useTypography();
  const insets = useSafeAreaInsets();
  const { openIncident } = useIncidentSheet();
  const view = buildIncidentNoticeView({
    code: failure.code,
    incidentId: failure.incidentId,
    summary: failure.summary,
  });
  return (
    <View
      testID="recovery-screen"
      style={[styles.root, { backgroundColor: theme.colors.background }]}
    >
      <ScrollView
        contentContainerStyle={[
          styles.content,
          {
            paddingTop: insets.top + spacing.xxl,
            paddingBottom: insets.bottom + spacing.xxl,
          },
        ]}
      >
        <MascotBadge pose="oops" size={144} accessibilityLabel={en.a11y.mascot.oops} />
        <Text
          accessibilityRole="header"
          style={[type.h1, styles.center, { color: theme.colors.textPrimary }]}
        >
          {en.recovery.title}
        </Text>
        <Text style={[type.body, styles.center, { color: theme.colors.textSecondary }]}>
          {en.recovery.body}
        </Text>
        <ErrorNotice
          view={view}
          omitTitle
          omitBody
          onDetails={() => {
            openIncident(view);
          }}
          style={styles.notice}
        />
        <Button
          label={en.recovery.tryAgain}
          variant="primary"
          fullWidth
          loading={retrying}
          loadingLabel={en.recovery.tryAgain}
          onPress={onTryAgain}
          testID="recovery-try-again-button"
        />
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  content: {
    flexGrow: 1,
    alignItems: 'center',
    paddingHorizontal: layout.screenHorizontalPadding,
    gap: spacing.lg,
    width: '100%',
    maxWidth: layout.contentMaxWidth,
    alignSelf: 'center',
  },
  center: {
    textAlign: 'center',
  },
  notice: {
    alignSelf: 'stretch',
  },
});
