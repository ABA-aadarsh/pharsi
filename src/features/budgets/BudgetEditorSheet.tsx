/**
 * Budget editor modal sheet (UX spec §5.6.3): keypad amount entry, live
 * suitability advice and suggestion, past-month rows, category-sum warning,
 * save/remove with confirmation, failure notice, and success toasts.
 */
import { useEffect, useRef, useState, type ComponentRef } from 'react';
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
import { useQuery } from '@tanstack/react-query';
import { en } from '@/copy/en';
import {
  budgetCategoryTitle,
  budgetEditorCategorySumWarningText,
  budgetNoSpendingBody,
  budgetRoomyBody,
  budgetTightBody,
  budgetTypicalText,
  budgetUsualBody,
  budgetUseTypicalA11yLabel,
  budgetUseTypicalText,
} from '@/copy/format';
import type { IncidentNoticeView } from '@/copy/presenters';
import { createAsyncEventHandler, fireAndForget } from '@/core/event-action';
import { useTheme, useTypography } from '@/design/theme';
import { layout, radii, spacing } from '@/design/tokens';
import type { BudgetAdvice, BudgetTarget } from '@/domain/budgets';
import type { Category } from '@/domain/categories';
import { isCancelled, isValidationError } from '@/domain/errors';
import {
  EMPTY_KEYPAD_STATE,
  amountFromState,
  keypadDisplay,
  keypadStateFromMinor,
  type KeypadState,
} from '@/domain/keypad';
import { NBSP, formatMoney, formatPlainRupees } from '@/domain/money';
import { useBootstrap } from '@/providers/bootstrap-context';
import { useGlobalNotice } from '@/providers/GlobalNoticeProvider';
import { useIncidentSheet } from '@/providers/IncidentSheetProvider';
import {
  incidentViewFromUnknown,
  invalidateAfterWrite,
  queryKeys,
  runServiceQuery,
} from '@/providers/query';
import { useToast } from '@/providers/ToastProvider';
import {
  evaluateBudgetAdvice,
  evaluateCategorySumWarning,
  type BudgetEditorView,
} from '@/services/budget-service';
import { Button } from '@/ui/Button';
import { Card } from '@/ui/Card';
import { ErrorNotice } from '@/ui/ErrorNotice';
import { Keypad } from '@/ui/Keypad';
import { MascotBadge } from '@/ui/MascotBadge';
import { SkeletonBlock } from '@/ui/Skeleton';
import { showConfirmDialog } from '@/ui/confirm';
import { BudgetMonthRowView } from './BudgetMonthRowView';
import { BudgetWarningBanner } from './BudgetWarningBanner';

export interface BudgetEditorSheetProps {
  readonly target: BudgetTarget;
  readonly category: Category | null;
  readonly onClose: () => void;
}

type AdviceLabelStatus = 'no_spending' | 'usual' | 'tight' | 'roomy';

interface AdviceLabelCardModel {
  readonly status: AdviceLabelStatus;
  readonly title: string;
  readonly body: string;
}

function labelCardFor(advice: BudgetAdvice, overall: boolean): AdviceLabelCardModel | null {
  const medianText =
    advice.medianRoundedRupees !== null ? formatPlainRupees(advice.medianRoundedRupees) : '';
  switch (advice.status) {
    case 'no_spending':
      return {
        status: 'no_spending',
        title: en.budget.eval.noSpendingTitle,
        body: budgetNoSpendingBody(overall, advice.months.length),
      };
    case 'usual':
      return {
        status: 'usual',
        title: en.budget.eval.usualTitle,
        body: budgetUsualBody(medianText),
      };
    case 'tight':
      return advice.tightPercent === null
        ? null
        : {
            status: 'tight',
            title: en.budget.eval.tightTitle,
            body: budgetTightBody(advice.tightPercent, medianText),
          };
    case 'roomy':
      return advice.cushionRupees === null
        ? null
        : {
            status: 'roomy',
            title: en.budget.eval.roomyTitle,
            body: budgetRoomyBody(formatPlainRupees(advice.cushionRupees), medianText),
          };
    case 'insufficient':
    case 'awaiting_amount':
      return null;
  }
}

interface AdvicePalette {
  readonly backgroundColor: string;
  readonly titleColor: string;
  readonly bodyColor: string;
}

function advicePalette(
  status: AdviceLabelStatus,
  colors: ReturnType<typeof useTheme>['colors'],
): AdvicePalette {
  switch (status) {
    case 'no_spending':
      return {
        backgroundColor: colors.surfaceMuted,
        titleColor: colors.textPrimary,
        bodyColor: colors.textSecondary,
      };
    case 'usual':
      return {
        backgroundColor: colors.primaryContainer,
        titleColor: colors.onPrimaryContainer,
        bodyColor: colors.onPrimaryContainer,
      };
    case 'tight':
      return {
        backgroundColor: colors.warningContainer,
        titleColor: colors.onWarningContainer,
        bodyColor: colors.onWarningContainer,
      };
    case 'roomy':
      return {
        backgroundColor: colors.successContainer,
        titleColor: colors.onSuccessContainer,
        bodyColor: colors.onSuccessContainer,
      };
  }
}

function AdviceLabelCard({ model }: { readonly model: AdviceLabelCardModel }) {
  const theme = useTheme();
  const type = useTypography();
  const palette = advicePalette(model.status, theme.colors);
  return (
    <View
      testID={`budget-advice-card-${model.status}`}
      style={[styles.adviceCard, { backgroundColor: palette.backgroundColor }]}
    >
      <MascotBadge pose="thinking" size={56} />
      <View style={styles.adviceText}>
        <Text style={[type.h3, { color: palette.titleColor }]}>{model.title}</Text>
        <Text style={[type.body, { color: palette.bodyColor }]}>{model.body}</Text>
      </View>
    </View>
  );
}

interface BudgetEditorFormProps {
  readonly view: BudgetEditorView;
  readonly onClose: () => void;
  readonly onBusyChange: (busy: boolean) => void;
}

function BudgetEditorForm({ view, onClose, onBusyChange }: BudgetEditorFormProps) {
  const theme = useTheme();
  const type = useTypography();
  const colors = theme.colors;
  const { services, queryClient } = useBootstrap();
  const { showToast } = useToast();
  const { openIncident } = useIncidentSheet();

  const [keypadState, setKeypadState] = useState<KeypadState>(() =>
    view.currentAmountMinor !== null
      ? keypadStateFromMinor(view.currentAmountMinor)
      : EMPTY_KEYPAD_STATE,
  );
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [errorView, setErrorView] = useState<IncidentNoticeView | null>(null);
  const busyRef = useRef(false);

  const busy = saving || removing;
  const proposed = amountFromState(keypadState);
  const advice = evaluateBudgetAdvice(view.advice, proposed);
  const categorySumOver =
    view.target.scope === 'overall'
      ? evaluateCategorySumWarning(view.categorySumMinor, proposed)
      : null;
  const medianRounded =
    advice.median !== null && advice.median.numerator > 0 ? advice.medianRoundedRupees : null;
  const labelCard =
    proposed !== null ? labelCardFor(advice, view.target.scope === 'overall') : null;

  const displayText = keypadDisplay(keypadState);
  const displayNumber = displayText.slice(3);
  const amountMissing = proposed === null;

  const handleUnexpected = (error: unknown): void => {
    busyRef.current = false;
    setSaving(false);
    setRemoving(false);
    onBusyChange(false);
    setErrorView(incidentViewFromUnknown(error));
  };

  const handleSavePress = (): void => {
    if (busyRef.current || busy || proposed === null) return;
    fireAndForget(
      (async (): Promise<void> => {
        busyRef.current = true;
        setSaving(true);
        onBusyChange(true);
        setErrorView(null);
        let closed = false;
        try {
          const result = await services.budgets.setBudget({
            target: view.target,
            amountMinor: proposed,
            source: 'budgets',
          });
          if (!result.ok) {
            if (!isValidationError(result.error) && !isCancelled(result.error)) {
              setErrorView(incidentViewFromUnknown(result.error));
            }
            return;
          }
          await invalidateAfterWrite(queryClient);
          showToast({ message: en.budgets.savedToast, mascot: true });
          closed = true;
          onClose();
        } catch (error: unknown) {
          setErrorView(incidentViewFromUnknown(error));
        } finally {
          busyRef.current = false;
          if (!closed) {
            setSaving(false);
            setRemoving(false);
            onBusyChange(false);
          }
        }
      })(),
      handleUnexpected,
    );
  };

  const handleRemovePress = (): void => {
    if (busyRef.current || busy || view.currentAmountMinor === null) return;
    const runRemove = (): void => {
      fireAndForget(
        (async (): Promise<void> => {
          busyRef.current = true;
          setRemoving(true);
          onBusyChange(true);
          setErrorView(null);
          let closed = false;
          try {
            const result = await services.budgets.removeBudget({
              target: view.target,
              source: 'budgets',
            });
            if (!result.ok) {
              if (!isValidationError(result.error) && !isCancelled(result.error)) {
                setErrorView(incidentViewFromUnknown(result.error));
              }
              return;
            }
            await invalidateAfterWrite(queryClient);
            showToast({ message: en.budgets.removedToast });
            closed = true;
            onClose();
          } catch (error: unknown) {
            setErrorView(incidentViewFromUnknown(error));
          } finally {
            busyRef.current = false;
            if (!closed) {
              setSaving(false);
              setRemoving(false);
              onBusyChange(false);
            }
          }
        })(),
        handleUnexpected,
      );
    };
    showConfirmDialog({
      title: en.budget.remove.title,
      message: en.budget.remove.body,
      confirmLabel: en.budget.remove.confirm,
      cancelLabel: en.common.cancel,
      destructive: true,
      onConfirm: runRemove,
    });
  };

  const handleKeypadChange = (next: KeypadState): void => {
    if (busyRef.current) return;
    setKeypadState(next);
  };

  const handleUseTypical = (): void => {
    if (busyRef.current) return;
    const suggestion = advice.suggestedAmountMinor;
    if (suggestion === null) return;
    setKeypadState(keypadStateFromMinor(suggestion));
  };

  const warningText =
    categorySumOver !== null && view.categorySumMinor !== null
      ? budgetEditorCategorySumWarningText(
          formatMoney(view.categorySumMinor),
          formatMoney(categorySumOver),
        )
      : null;

  return (
    <View style={styles.formRoot}>
      <View style={styles.amountArea}>
        <Text
          testID="budget-amount-display"
          accessibilityLabel={en.budget.amountA11y}
          accessibilityLiveRegion="polite"
          style={[
            type.displayAmount,
            styles.amountText,
            { color: amountMissing ? colors.textTertiary : colors.textPrimary },
          ]}
        >
          <Text
            style={[type.h2, { color: amountMissing ? colors.textTertiary : colors.textSecondary }]}
          >
            {en.common.currencyPrefix}
          </Text>
          {`${NBSP}${displayNumber}`}
        </Text>
        <Text style={[type.caption, styles.recurringNote, { color: colors.textSecondary }]}>
          {en.budget.editor.recurringNote}
        </Text>
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {errorView !== null ? (
          <ErrorNotice
            view={errorView}
            onDetails={() => {
              openIncident(errorView);
            }}
          />
        ) : null}

        {advice.status === 'insufficient' ? (
          <Card testID="budget-advice-insufficient" style={styles.insufficientCard}>
            <MascotBadge pose="thinking" size={72} />
            <Text style={[type.h3, { color: colors.textPrimary }]}>
              {en.budget.eval.insufficientTitle}
            </Text>
            <Text style={[type.body, { color: colors.textSecondary }]}>
              {en.budget.eval.insufficientBody}
            </Text>
          </Card>
        ) : (
          <>
            <Text
              testID="budget-eval-caption"
              style={[type.caption, { color: colors.textSecondary }]}
            >
              {advice.early ? en.budget.eval.earlyCaption : en.budget.eval.fullCaption}
            </Text>

            {medianRounded !== null ? (
              <View style={styles.typicalBlock}>
                <Text style={[type.body, { color: colors.textPrimary }]}>
                  {budgetTypicalText(formatPlainRupees(medianRounded))}
                </Text>
                {advice.suggestedAmountMinor !== null ? (
                  <Button
                    label={budgetUseTypicalText(formatMoney(advice.suggestedAmountMinor))}
                    accessibilityLabel={budgetUseTypicalA11yLabel(
                      formatMoney(advice.suggestedAmountMinor),
                    )}
                    variant="tonal"
                    disabled={busy}
                    onPress={handleUseTypical}
                    testID="budget-use-typical-button"
                    style={styles.useTypicalButton}
                  />
                ) : null}
              </View>
            ) : null}

            {proposed === null && medianRounded !== null ? (
              <Text
                testID="budget-eval-enter-amount"
                style={[type.body, { color: colors.textSecondary }]}
              >
                {en.budget.eval.enterAmount}
              </Text>
            ) : null}

            {labelCard !== null ? <AdviceLabelCard model={labelCard} /> : null}

            {advice.months.length > 0 ? (
              <View style={styles.monthList}>
                {advice.months.map((row) => (
                  <BudgetMonthRowView
                    key={row.monthKey}
                    row={row}
                    label={row.labelShort}
                    compact
                    testID={`budget-editor-month-${String(row.monthKey)}`}
                  />
                ))}
              </View>
            ) : null}
          </>
        )}
        {warningText !== null ? (
          <BudgetWarningBanner testID="budget-editor-category-sum-warning" text={warningText} />
        ) : null}
      </ScrollView>

      <View style={styles.footer}>
        {view.currentAmountMinor !== null ? (
          <Button
            label={en.budget.editor.remove}
            variant="text"
            labelColor={colors.dangerText}
            loading={removing}
            loadingLabel={en.common.saving}
            disabled={saving || removing}
            onPress={handleRemovePress}
            testID="budget-editor-remove"
          />
        ) : null}
        <Button
          label={en.budget.editor.save}
          variant="primary"
          fullWidth
          loading={saving}
          loadingLabel={en.common.saving}
          disabled={proposed === null || saving || removing}
          onPress={handleSavePress}
          testID="budget-editor-save"
        />
        <Keypad state={keypadState} onChange={handleKeypadChange} disabled={busy} />
      </View>
    </View>
  );
}

export function BudgetEditorSheet({ target, category, onClose }: BudgetEditorSheetProps) {
  const theme = useTheme();
  const type = useTypography();
  const insets = useSafeAreaInsets();
  const colors = theme.colors;
  const { services } = useBootstrap();
  const { openIncident } = useIncidentSheet();
  const { showGlobalNotice } = useGlobalNotice();
  const titleRef = useRef<ComponentRef<typeof Text>>(null);
  const [busy, setBusy] = useState(false);

  const editorQuery = useQuery({
    queryKey: queryKeys.budgets.editor(target.scope === 'overall' ? 'overall' : target.categoryId),
    queryFn: () =>
      runServiceQuery(() =>
        services.budgets.getBudgetEditorView({
          target,
          source: 'budgets',
          trigger: 'screen_load',
        }),
      ),
  });

  useEffect(() => {
    const node = titleRef.current;
    if (node === null) return;
    try {
      AccessibilityInfo.sendAccessibilityEvent(node, 'focus');
    } catch (_error) {
      return;
    }
  }, []);

  const handleRequestClose = (): void => {
    if (!busy) onClose();
  };

  const retryAsync = async (): Promise<void> => {
    await editorQuery.refetch();
  };
  const handleRetry = createAsyncEventHandler(retryAsync, (error: unknown): void => {
    showGlobalNotice(incidentViewFromUnknown(error));
  });

  const view = editorQuery.data;
  const loadErrorView = editorQuery.isError ? incidentViewFromUnknown(editorQuery.error) : null;
  const categoryName = view?.category?.name ?? category?.name ?? '';
  const title =
    target.scope === 'overall' ? en.budget.overallTitle : budgetCategoryTitle(categoryName);

  return (
    <Modal
      visible
      transparent
      animationType="fade"
      onRequestClose={handleRequestClose}
      statusBarTranslucent
    >
      <View style={styles.modalRoot}>
        <Pressable
          testID="budget-editor-scrim"
          style={[StyleSheet.absoluteFill, { backgroundColor: colors.scrim }]}
          onPress={busy ? undefined : onClose}
          accessible={false}
          importantForAccessibility="no"
          accessibilityElementsHidden
        />
        <View
          testID="budget-editor-sheet"
          accessibilityViewIsModal
          style={[
            styles.sheet,
            {
              backgroundColor: colors.surfaceRaised,
              borderColor: colors.outline,
              paddingBottom: insets.bottom + spacing.lg,
            },
          ]}
        >
          <View
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            style={[styles.handle, { backgroundColor: colors.outlineStrong }]}
          />
          <View style={styles.header}>
            <View style={styles.headerSpacer} />
            <Text
              ref={titleRef}
              testID="budget-editor-title"
              accessibilityRole="header"
              style={[type.h2, styles.title, { color: colors.textPrimary }]}
            >
              {title}
            </Text>
            <Pressable
              testID="budget-editor-close"
              onPress={onClose}
              disabled={busy}
              accessibilityRole="button"
              accessibilityLabel={en.a11y.close}
              accessibilityState={{ disabled: busy }}
              hitSlop={4}
              style={({ pressed }) => [
                styles.closeButton,
                pressed && !busy ? { backgroundColor: colors.surfaceMuted } : null,
                busy ? styles.closeDisabled : null,
              ]}
            >
              <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                <X size={24} strokeWidth={2} color={colors.textPrimary} />
              </View>
            </Pressable>
          </View>

          {loadErrorView !== null ? (
            <View style={styles.errorWrap}>
              <ErrorNotice
                view={loadErrorView}
                onRetry={handleRetry}
                retrying={editorQuery.isFetching}
                onDetails={() => {
                  openIncident(loadErrorView);
                }}
              />
            </View>
          ) : editorQuery.isPending || view === undefined ? (
            <View testID="budget-editor-loading" style={styles.loadingWrap}>
              <SkeletonBlock height={64} radius={radii.card} />
              <SkeletonBlock height={128} radius={radii.card} />
              <SkeletonBlock height={72} radius={radii.card} />
            </View>
          ) : (
            <BudgetEditorForm
              key={target.scope === 'overall' ? 'overall' : target.categoryId}
              view={view}
              onClose={onClose}
              onBusyChange={setBusy}
            />
          )}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  modalRoot: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  sheet: {
    borderTopLeftRadius: radii.sheet,
    borderTopRightRadius: radii.sheet,
    borderTopWidth: 1,
    paddingTop: spacing.sm,
    width: '100%',
    maxWidth: 560,
    alignSelf: 'center',
    minHeight: '92%',
    maxHeight: '96%',
  },
  handle: {
    width: 36,
    height: 4,
    borderRadius: radii.pill,
    alignSelf: 'center',
    marginBottom: spacing.sm,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.sm,
    gap: spacing.sm,
  },
  headerSpacer: {
    width: layout.minTouchTarget,
    height: layout.minTouchTarget,
  },
  title: {
    flex: 1,
    textAlign: 'center',
  },
  closeButton: {
    width: layout.minTouchTarget,
    height: layout.minTouchTarget,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeDisabled: {
    opacity: 0.5,
  },
  errorWrap: {
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.md,
  },
  loadingWrap: {
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.lg,
    gap: spacing.md,
  },
  formRoot: {
    flex: 1,
    minHeight: 0,
  },
  amountArea: {
    alignItems: 'center',
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.sm,
    paddingBottom: spacing.xs,
    gap: spacing.xs,
  },
  amountText: {
    textAlign: 'center',
  },
  recurringNote: {
    textAlign: 'center',
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.md,
    paddingBottom: spacing.lg,
    gap: spacing.md,
  },
  insufficientCard: {
    alignItems: 'center',
    gap: spacing.sm,
  },
  typicalBlock: {
    gap: spacing.sm,
    alignItems: 'flex-start',
  },
  useTypicalButton: {
    alignSelf: 'flex-start',
  },
  adviceCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.md,
    borderRadius: radii.card,
    padding: spacing.lg,
  },
  adviceText: {
    flex: 1,
    minWidth: 0,
    gap: spacing.xs,
  },
  monthList: {
    gap: spacing.sm,
  },
  footer: {
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.sm,
    gap: spacing.sm,
  },
});
