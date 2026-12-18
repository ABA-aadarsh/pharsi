/**
 * Shared full-screen Restore preview modal (UX §5.9; backup spec §4.2).
 * Presentational only: receives prepared backup data, in-flight flags, errors,
 * and callbacks from `useRestoreFlow` so Settings, Onboarding, and Recovery
 * share the exact same summary, warning, backup-first, and destructive confirm.
 */
import { useEffect, useRef, type ComponentRef } from 'react';
import {
  AccessibilityInfo,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { X } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { en } from '@/copy/en';
import { formatRecordCount, formatVersionLabel, restoreDateRangeText } from '@/copy/format';
import type { IncidentNoticeView } from '@/copy/presenters';
import { localDateTimeLabel, formatLocalDateLabel } from '@/domain/dates';
import { useTheme, useTypography } from '@/design/theme';
import { layout, radii, spacing } from '@/design/tokens';
import { useIncidentSheet } from '@/providers/IncidentSheetProvider';
import type { PreparedRestore } from '@/services/restore-service';
import { Button } from '@/ui/Button';
import { ErrorNotice } from '@/ui/ErrorNotice';
import { MascotBadge } from '@/ui/MascotBadge';

export interface RestorePreviewModalProps {
  readonly prepared: PreparedRestore;
  readonly timeZone: string;
  readonly applying: boolean;
  readonly errorView: IncidentNoticeView | null;
  readonly backupFirstBusy: boolean;
  readonly backupFirstErrorView: IncidentNoticeView | null;
  readonly onClose: () => void;
  readonly onConfirm: () => void;
  readonly onBackupFirst?: () => void;
}

interface SummaryRowProps {
  readonly label: string;
  readonly value: string;
}

function SummaryRow({ label, value }: SummaryRowProps) {
  const theme = useTheme();
  const type = useTypography();
  return (
    <View style={styles.summaryRow}>
      <Text style={[type.bodySmall, styles.summaryLabel, { color: theme.colors.textSecondary }]}>
        {label}
      </Text>
      <Text style={[type.bodyStrong, styles.summaryValue, { color: theme.colors.textPrimary }]}>
        {value}
      </Text>
    </View>
  );
}

export function RestorePreviewModal({
  prepared,
  timeZone,
  applying,
  errorView,
  backupFirstBusy,
  backupFirstErrorView,
  onClose,
  onConfirm,
  onBackupFirst,
}: RestorePreviewModalProps) {
  const theme = useTheme();
  const type = useTypography();
  const insets = useSafeAreaInsets();
  const colors = theme.colors;
  const { openIncident } = useIncidentSheet();
  const preview = prepared.preview;
  const showBackupFirst = prepared.hasCurrentDataToBackUp && onBackupFirst !== undefined;
  const exportedLabel = localDateTimeLabel(new Date(preview.exportedAt), timeZone);
  const titleRef = useRef<ComponentRef<typeof Text>>(null);

  useEffect(() => {
    const node = titleRef.current;
    if (node === null) return;
    try {
      AccessibilityInfo.sendAccessibilityEvent(node, 'focus');
    } catch (_error) {
      return;
    }
  }, []);

  return (
    <Modal
      visible
      animationType="fade"
      statusBarTranslucent
      onRequestClose={() => {
        if (!applying) onClose();
      }}
    >
      <View style={[styles.root, { backgroundColor: colors.background }]}>
        <Pressable
          testID="restore-preview-scrim"
          style={[StyleSheet.absoluteFill, { backgroundColor: colors.background }]}
          onPress={applying ? undefined : onClose}
          accessible={false}
          importantForAccessibility="no"
          accessibilityElementsHidden
        />
        <View
          testID="restore-preview-screen"
          accessibilityViewIsModal
          style={[
            styles.container,
            {
              paddingTop: insets.top + spacing.sm,
              paddingBottom: insets.bottom + spacing.lg,
            },
          ]}
        >
          <View style={styles.header}>
            <Pressable
              testID="restore-preview-close"
              onPress={onClose}
              disabled={applying}
              accessibilityRole="button"
              accessibilityLabel={en.restore.closeA11y}
              accessibilityState={{ disabled: applying }}
              style={({ pressed }) => [
                styles.closeButton,
                pressed && !applying ? { backgroundColor: colors.surfaceMuted } : null,
              ]}
            >
              <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                <X size={24} strokeWidth={2} color={colors.textPrimary} />
              </View>
            </Pressable>
            <Text
              ref={titleRef}
              accessibilityRole="header"
              style={[type.h2, styles.title, { color: colors.textPrimary }]}
            >
              {en.restore.preview.title}
            </Text>
            <View style={styles.headerSpacer} />
          </View>

          <ScrollView
            contentContainerStyle={styles.content}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
          >
            <MascotBadge
              pose="backup"
              size={96}
              accessibilityLabel={en.a11y.mascot.backup}
              style={styles.mascot}
            />
            <View
              style={[
                styles.summaryCard,
                { backgroundColor: colors.surface, borderColor: colors.outline },
              ]}
            >
              <SummaryRow label={en.restore.preview.exported} value={exportedLabel} />
              <SummaryRow
                label={en.restore.preview.appVersion}
                value={formatVersionLabel(preview.appVersion, preview.buildNumber)}
              />
              <SummaryRow
                label={en.restore.preview.records}
                value={formatRecordCount(preview.entryCount)}
              />
              <SummaryRow
                label={en.restore.preview.dateRange}
                value={restoreDateRangeText(preview.dateRange)}
              />
              <SummaryRow
                label={en.restore.preview.categories}
                value={String(preview.categoryCount)}
              />
              <SummaryRow
                label={en.restore.preview.trackingStarted}
                value={formatLocalDateLabel(preview.trackingStartedOn)}
              />
            </View>

            <View
              style={[
                styles.warningBox,
                {
                  backgroundColor: colors.dangerContainer,
                  borderColor: colors.dangerBorder,
                },
              ]}
            >
              <Text style={[type.bodyStrong, { color: colors.onDangerContainer }]}>
                {en.restore.preview.warning}
              </Text>
            </View>

            {errorView !== null ? (
              <ErrorNotice
                view={errorView}
                onDetails={() => {
                  openIncident(errorView);
                }}
              />
            ) : null}

            {applying ? (
              <Text
                testID="restore-preview-progress"
                accessibilityLiveRegion="polite"
                style={[type.body, styles.progress, { color: colors.textSecondary }]}
              >
                {en.restore.applying}
              </Text>
            ) : null}
          </ScrollView>

          <View style={styles.footer}>
            {showBackupFirst ? (
              <>
                <Button
                  label={en.restore.preview.backupFirst}
                  variant="secondary"
                  fullWidth
                  loading={backupFirstBusy}
                  loadingLabel={en.backup.saving}
                  disabled={applying}
                  onPress={onBackupFirst}
                  testID="restore-preview-backup-first"
                />
                {backupFirstErrorView !== null ? (
                  <ErrorNotice
                    view={backupFirstErrorView}
                    onDetails={() => {
                      openIncident(backupFirstErrorView);
                    }}
                  />
                ) : null}
              </>
            ) : null}
            <Button
              label={en.restore.preview.confirm}
              variant="destructive"
              fullWidth
              loading={applying}
              loadingLabel={en.onboarding.restoring}
              disabled={applying}
              onPress={onConfirm}
              testID="restore-preview-confirm"
            />
            <Button
              label={en.common.cancel}
              variant="text"
              fullWidth
              disabled={applying}
              onPress={onClose}
              testID="restore-preview-cancel"
            />
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  container: {
    flex: 1,
    width: '100%',
    maxWidth: layout.contentMaxWidth,
    alignSelf: 'center',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.sm,
    minHeight: 56,
  },
  closeButton: {
    width: layout.minTouchTarget,
    height: layout.minTouchTarget,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerSpacer: {
    width: layout.minTouchTarget,
    height: layout.minTouchTarget,
  },
  title: {
    flex: 1,
    textAlign: 'center',
  },
  content: {
    paddingHorizontal: layout.screenHorizontalPadding,
    paddingBottom: spacing.lg,
    gap: spacing.lg,
  },
  mascot: {
    alignSelf: 'center',
  },
  summaryCard: {
    borderRadius: radii.card,
    borderWidth: 1,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    gap: spacing.xs,
  },
  summaryRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingVertical: spacing.xs,
  },
  summaryLabel: {
    flexShrink: 0,
  },
  summaryValue: {
    flexShrink: 1,
    textAlign: 'right',
  },
  warningBox: {
    borderRadius: radii.card,
    borderWidth: 1,
    padding: spacing.lg,
  },
  progress: {
    textAlign: 'center',
  },
  footer: {
    paddingHorizontal: layout.screenHorizontalPadding,
    paddingTop: spacing.sm,
    gap: spacing.sm,
  },
});
