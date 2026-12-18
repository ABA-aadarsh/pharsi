/**
 * Shared Add/Edit entry form (UX spec §5.3; FR-010 to FR-018, FR-024).
 *
 * Amount-first layout: kind control, amount display, scrollable details,
 * pinned Save button, and 3x4 keypad. Save/delete failures keep all input and
 * show an ErrorNotice; validation outcomes stay inline without an incident.
 */
import { useRef, useState } from 'react';
import {
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import DateTimePicker, {
  type DateTimePickerChangeEvent,
} from '@react-native-community/datetimepicker';
import { useRouter } from 'expo-router';
import { Calendar, NotebookPen } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQuery } from '@tanstack/react-query';
import { en } from '@/copy/en';
import type { IncidentNoticeView } from '@/copy/presenters';
import { createAsyncEventHandler, fireAndForget } from '@/core/event-action';
import { useTheme, useTypography } from '@/design/theme';
import { layout, spacing } from '@/design/tokens';
import {
  MIN_LOCAL_DATE,
  addDays,
  compareLocalDates,
  formatLocalDateLabel,
  localDateOf,
  parseLocalDate,
  type LocalDate,
} from '@/domain/dates';
import { isKind, MAX_NOTE_CODE_POINTS } from '@/domain/validation';
import {
  isAppFailure,
  isCancelled,
  isValidationError,
  type ValidationError,
} from '@/domain/errors';
import type { Category } from '@/domain/categories';
import type { EntryKind } from '@/domain/entries';
import {
  EMPTY_KEYPAD_STATE,
  amountFromState,
  keypadDisplay,
  keypadStateFromMinor,
  type KeypadState,
} from '@/domain/keypad';
import { NBSP } from '@/domain/money';
import { useBootstrap } from '@/providers/bootstrap-context';
import { useGlobalNotice } from '@/providers/GlobalNoticeProvider';
import { useIncidentSheet } from '@/providers/IncidentSheetProvider';
import {
  incidentViewFromFailure,
  incidentViewFromUnknown,
  invalidateAfterWrite,
  queryKeys,
  runServiceQuery,
} from '@/providers/query';
import { useToast } from '@/providers/ToastProvider';
import type { EntryView } from '@/services/entry-service';
import { Button } from '@/ui/Button';
import { CategoryIcon } from '@/ui/CategoryBadge';
import { Chip } from '@/ui/Chip';
import { ErrorNotice } from '@/ui/ErrorNotice';
import { Keypad } from '@/ui/Keypad';
import { ScreenHeader } from '@/ui/ScreenHeader';
import { SegmentedControl } from '@/ui/SegmentedControl';
import { SkeletonBlock } from '@/ui/Skeleton';
import { TextField } from '@/ui/TextField';
import { showConfirmDialog } from '@/ui/confirm';

export type EntryFormMode = 'add' | 'edit';
type DateMode = 'today' | 'yesterday' | 'custom';

export interface EntryFormProps {
  readonly mode: EntryFormMode;
  readonly initialKind: EntryKind;
  /** Required when mode is `edit`; omitted for new entries. */
  readonly entryView?: EntryView;
}

interface InitialDateState {
  readonly mode: DateMode;
  readonly customDate: LocalDate | null;
}

function initialDateState(
  entryView: EntryView | undefined,
  now: Date,
  timeZone: string,
): InitialDateState {
  if (entryView === undefined) return { mode: 'today', customDate: null };
  const today = localDateOf(now, timeZone);
  const yesterday = addDays(today, -1);
  const occurredOn = entryView.entry.occurredOn;
  if (occurredOn === today) return { mode: 'today', customDate: null };
  if (occurredOn === yesterday) return { mode: 'yesterday', customDate: null };
  return { mode: 'custom', customDate: occurredOn };
}

function localDateToPickerDate(date: LocalDate): Date {
  const parts = parseLocalDate(date);
  return new Date(parts.year, parts.month - 1, parts.day, 12, 0, 0, 0);
}

function resolveOccurredOn(
  mode: DateMode,
  customDate: LocalDate | null,
  now: Date,
  timeZone: string,
): LocalDate {
  const today = localDateOf(now, timeZone);
  if (mode === 'today') return today;
  if (mode === 'yesterday') return addDays(today, -1);
  return customDate ?? today;
}

const INLINE_VALIDATION_MESSAGES: Partial<Record<ValidationError['code'], string>> = {
  category_archived: en.add.chooseCategory,
  category_not_found: en.add.chooseCategory,
  kind_mismatch: en.add.chooseCategory,
};

function inlineValidationMessage(error: ValidationError): string | null {
  return INLINE_VALIDATION_MESSAGES[error.code] ?? null;
}

export function EntryForm({ mode, initialKind, entryView }: EntryFormProps) {
  const theme = useTheme();
  const type = useTypography();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { runtime, services, queryClient } = useBootstrap();
  const { showToast } = useToast();
  const { openIncident } = useIncidentSheet();
  const { showGlobalNotice } = useGlobalNotice();
  const colors = theme.colors;
  const initialEntry = mode === 'edit' ? entryView : undefined;
  const initialDate = initialDateState(initialEntry, runtime.clock.now(), runtime.clock.timeZone());

  const [kind, setKind] = useState<EntryKind>(() => initialEntry?.entry.kind ?? initialKind);
  const [keypadState, setKeypadState] = useState<KeypadState>(() =>
    initialEntry !== undefined
      ? keypadStateFromMinor(initialEntry.entry.amountMinor)
      : EMPTY_KEYPAD_STATE,
  );
  const [categoryId, setCategoryId] = useState<string | null>(
    () => initialEntry?.entry.categoryId ?? null,
  );
  const [note, setNote] = useState<string>(() => initialEntry?.entry.note ?? '');
  const [dateMode, setDateMode] = useState<DateMode>(initialDate.mode);
  const [customDate, setCustomDate] = useState<LocalDate | null>(initialDate.customDate);
  const [noteFocused, setNoteFocused] = useState(false);
  const [pickerVisible, setPickerVisible] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [errorView, setErrorView] = useState<IncidentNoticeView | null>(null);
  const [inlineMessage, setInlineMessage] = useState<string | null>(null);
  const busyRef = useRef(false);

  const source = mode === 'edit' ? 'edit' : 'add';
  const categoriesQuery = useQuery({
    queryKey: queryKeys.categories.recent(kind),
    queryFn: () =>
      runServiceQuery(() =>
        services.categories.listRecent(kind, { source, trigger: 'screen_load' }),
      ),
  });

  const parsedAmount = amountFromState(keypadState);
  const activeCategories = categoriesQuery.data ?? [];
  const initialCategory =
    mode === 'edit' && entryView !== undefined && entryView.category.id === categoryId
      ? entryView.category
      : null;
  const selectedCategory: Category | null =
    activeCategories.find((category) => category.id === categoryId) ?? initialCategory;
  const archivedCategory =
    selectedCategory !== null && selectedCategory.isArchived ? selectedCategory : null;
  const activeChips = activeCategories.filter((category) => category.id !== archivedCategory?.id);
  const isCategoryValid =
    selectedCategory !== null &&
    selectedCategory.kind === kind &&
    (!selectedCategory.isArchived ||
      (mode === 'edit' &&
        entryView !== undefined &&
        kind === entryView.entry.kind &&
        selectedCategory.id === entryView.entry.categoryId));
  const canSave = parsedAmount !== null && isCategoryValid;
  const showChooseCategory = parsedAmount !== null && !isCategoryValid;

  const title =
    mode === 'add'
      ? kind === 'income'
        ? en.add.title.newIncome
        : en.add.title.newExpense
      : kind === 'income'
        ? en.add.title.editIncome
        : en.add.title.editExpense;
  const saveLabel =
    mode === 'edit'
      ? en.add.saveChanges
      : kind === 'income'
        ? en.add.saveIncome
        : en.add.saveExpense;

  const displayText = keypadDisplay(keypadState);
  const amountMissing = parsedAmount === null;
  const displayNumber = displayText.slice(3);
  const now = runtime.clock.now();
  const timeZone = runtime.clock.timeZone();
  const todayLocal = localDateOf(now, timeZone);
  const selectedOccurredOn = resolveOccurredOn(dateMode, customDate, now, timeZone);
  const pickerValueDate = localDateToPickerDate(
    compareLocalDates(selectedOccurredOn, todayLocal) > 0 ? todayLocal : selectedOccurredOn,
  );
  const pickerMinimumDate = localDateToPickerDate(MIN_LOCAL_DATE);
  const pickerMaximumDate = localDateToPickerDate(todayLocal);
  const customChipLabel =
    dateMode === 'custom' && customDate !== null
      ? formatLocalDateLabel(customDate)
      : en.add.datePick;

  const handleUnexpected = (error: unknown): void => {
    setErrorView(incidentViewFromUnknown(error));
  };

  const showOperationError = (error: unknown): void => {
    if (isValidationError(error)) {
      setInlineMessage(inlineValidationMessage(error));
      return;
    }
    if (isCancelled(error)) return;
    if (isAppFailure(error)) {
      setErrorView(incidentViewFromFailure(error));
      return;
    }
    setErrorView(incidentViewFromUnknown(error));
  };

  const handleKindChange = (value: string): void => {
    if (!isKind(value) || value === kind) return;
    setKind(value);
    setInlineMessage(null);
    if (selectedCategory !== null && selectedCategory.kind !== value) {
      setCategoryId(null);
    }
  };

  const handleSelectCategory = (nextCategoryId: string): void => {
    setCategoryId(nextCategoryId);
    setInlineMessage(null);
  };

  const handleNoteChange = (text: string): void => {
    setNote(text);
  };

  const handleDateChange = (_event: DateTimePickerChangeEvent, selectedDate: Date): void => {
    setPickerVisible(false);
    const picked = localDateOf(selectedDate, runtime.clock.timeZone());
    if (compareLocalDates(picked, MIN_LOCAL_DATE) < 0) return;
    if (compareLocalDates(picked, localDateOf(runtime.clock.now(), runtime.clock.timeZone())) > 0) {
      return;
    }
    setDateMode('custom');
    setCustomDate(picked);
  };

  const handleDateDismiss = (): void => {
    setPickerVisible(false);
  };

  const retryCategoriesAsync = async (): Promise<void> => {
    await categoriesQuery.refetch();
  };
  const handleRetryCategories = createAsyncEventHandler(
    retryCategoriesAsync,
    (error: unknown): void => {
      showGlobalNotice(incidentViewFromUnknown(error));
    },
  );

  const saveAsync = async (): Promise<void> => {
    if (busyRef.current || saving || deleting) return;
    if (parsedAmount === null || selectedCategory === null || !isCategoryValid) return;
    busyRef.current = true;
    setSaving(true);
    setErrorView(null);
    setInlineMessage(null);
    try {
      const occurredOn = resolveOccurredOn(
        dateMode,
        customDate,
        runtime.clock.now(),
        runtime.clock.timeZone(),
      );
      const submittedNote = note.length === 0 ? null : note;
      if (mode === 'edit' && entryView !== undefined) {
        const result = await services.entries.updateEntry({
          id: entryView.entry.id,
          kind,
          amountMinor: parsedAmount,
          categoryId: selectedCategory.id,
          note: submittedNote,
          occurredOn,
          source: 'edit',
        });
        if (!result.ok) {
          showOperationError(result.error);
          return;
        }
        if (!result.value.changed) {
          router.back();
          return;
        }
        await invalidateAfterWrite(queryClient);
        showToast({ message: en.entry.changesSavedToast, mascot: true });
        router.back();
        return;
      }
      const result = await services.entries.createEntry({
        kind,
        amountMinor: parsedAmount,
        categoryId: selectedCategory.id,
        note: submittedNote,
        occurredOn,
        source: 'add',
      });
      if (!result.ok) {
        showOperationError(result.error);
        return;
      }
      await invalidateAfterWrite(queryClient);
      showToast({
        message: kind === 'income' ? en.entry.incomeSavedToast : en.entry.expenseSavedToast,
        mascot: true,
      });
      router.back();
    } catch (error: unknown) {
      showOperationError(error);
    } finally {
      busyRef.current = false;
      setSaving(false);
    }
  };

  const handleSavePress = (): void => {
    fireAndForget(saveAsync(), handleUnexpected);
  };

  const deleteAsync = async (): Promise<void> => {
    if (busyRef.current || deleting || mode !== 'edit' || entryView === undefined) return;
    busyRef.current = true;
    setDeleting(true);
    setErrorView(null);
    setInlineMessage(null);
    try {
      const result = await services.entries.deleteEntry(entryView.entry.id, {
        source: 'edit',
        trigger: 'mutation',
      });
      if (!result.ok) {
        showOperationError(result.error);
        return;
      }
      await invalidateAfterWrite(queryClient);
      showToast({ message: en.entry.deletedToast });
      router.back();
    } catch (error: unknown) {
      showOperationError(error);
    } finally {
      busyRef.current = false;
      setDeleting(false);
    }
  };

  const handleDeleteConfirm = (): void => {
    fireAndForget(deleteAsync(), handleUnexpected);
  };

  const handleDeletePress = (): void => {
    if (mode !== 'edit' || entryView === undefined || deleting) return;
    showConfirmDialog({
      title: en.entry.delete.title,
      message: en.entry.delete.body,
      confirmLabel: en.entry.delete.confirm,
      cancelLabel: en.common.cancel,
      destructive: true,
      onConfirm: handleDeleteConfirm,
    });
  };

  const categoryErrorView = categoriesQuery.isError
    ? incidentViewFromUnknown(categoriesQuery.error)
    : null;

  return (
    <View
      testID="add-screen"
      style={[
        styles.root,
        {
          backgroundColor: colors.background,
          paddingTop: insets.top,
          paddingBottom: insets.bottom,
        },
      ]}
    >
      <View style={styles.column}>
        <ScreenHeader
          mode="bar"
          title={title}
          onClose={() => {
            router.back();
          }}
          closeLabel={en.add.closeA11y}
          leadingTestID="add-close-button"
          {...(mode === 'edit'
            ? {
                trailing: (
                  <Button
                    label={en.add.delete}
                    variant="text"
                    disabled={deleting || saving}
                    onPress={handleDeletePress}
                    testID="add-delete-button"
                  />
                ),
              }
            : {})}
        />
        <KeyboardAvoidingView
          style={styles.flex}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        >
          <View style={styles.kindWrap}>
            <SegmentedControl
              value={kind}
              onChange={handleKindChange}
              options={[
                {
                  value: 'expense',
                  label: en.common.expense,
                  accessibilityLabel: en.add.kindExpenseA11y,
                  testID: 'entry-kind-expense',
                },
                {
                  value: 'income',
                  label: en.common.income,
                  accessibilityLabel: en.add.kindIncomeA11y,
                  testID: 'entry-kind-income',
                },
              ]}
            />
          </View>

          <View style={styles.amountArea}>
            <Text
              testID="add-amount-display"
              accessibilityLiveRegion="polite"
              style={[
                type.displayAmount,
                styles.amountText,
                { color: amountMissing ? colors.textTertiary : colors.textPrimary },
              ]}
            >
              <Text
                style={[
                  type.h2,
                  { color: amountMissing ? colors.textTertiary : colors.textSecondary },
                ]}
              >
                {en.common.currencyPrefix}
              </Text>
              {`${NBSP}${displayNumber}`}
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

            {categoryErrorView !== null ? (
              <ErrorNotice
                testID="entry-categories-error"
                view={categoryErrorView}
                onDetails={() => {
                  openIncident(categoryErrorView);
                }}
                onRetry={handleRetryCategories}
                retrying={categoriesQuery.isFetching}
              />
            ) : null}

            {categoriesQuery.isPending ? (
              <View testID="entry-categories-loading" style={styles.chipsRow}>
                <SkeletonBlock width={112} height={44} radius={999} />
                <SkeletonBlock width={96} height={44} radius={999} />
                <SkeletonBlock width={128} height={44} radius={999} />
              </View>
            ) : (
              <View style={styles.chipsRow}>
                {archivedCategory !== null ? (
                  <Chip
                    label={archivedCategory.name}
                    caption={en.add.archivedTag}
                    selected
                    onPress={() => {
                      handleSelectCategory(archivedCategory.id);
                    }}
                    icon={
                      <CategoryIcon
                        iconKey={archivedCategory.iconKey}
                        size={18}
                        color={colors.onPrimaryContainer}
                      />
                    }
                    testID={`category-chip-${archivedCategory.id}`}
                  />
                ) : null}
                {activeChips.map((category) => {
                  const selected = category.id === categoryId;
                  return (
                    <Chip
                      key={category.id}
                      label={category.name}
                      selected={selected}
                      onPress={() => {
                        handleSelectCategory(category.id);
                      }}
                      icon={
                        <CategoryIcon
                          iconKey={category.iconKey}
                          size={18}
                          color={selected ? colors.onPrimaryContainer : colors.textPrimary}
                        />
                      }
                      testID={`category-chip-${category.id}`}
                    />
                  );
                })}
              </View>
            )}

            {showChooseCategory ? (
              <Text style={[type.bodySmall, { color: colors.dangerText }]}>
                {en.add.chooseCategory}
              </Text>
            ) : null}
            {inlineMessage !== null ? (
              <Text
                testID="entry-inline-error"
                accessibilityLiveRegion="polite"
                style={[type.bodySmall, { color: colors.dangerText }]}
              >
                {inlineMessage}
              </Text>
            ) : null}

            <TextField
              testID="entry-note-input"
              value={note}
              onChangeText={handleNoteChange}
              placeholder={en.add.notePlaceholder}
              accessibilityLabel={en.add.noteA11y}
              maxLength={MAX_NOTE_CODE_POINTS}
              leadingIcon={<NotebookPen size={20} strokeWidth={2} color={colors.textSecondary} />}
              returnKeyType="done"
              onFocus={() => {
                setNoteFocused(true);
              }}
              onBlur={() => {
                setNoteFocused(false);
              }}
              onSubmitEditing={() => {
                Keyboard.dismiss();
              }}
            />

            <View style={styles.dateSection}>
              <Text style={[type.label, { color: colors.textSecondary }]}>{en.add.dateLabel}</Text>
              <View style={styles.chipsRow}>
                <Chip
                  label={en.add.dateToday}
                  selected={dateMode === 'today'}
                  onPress={() => {
                    setDateMode('today');
                  }}
                  testID="entry-date-today"
                />
                <Chip
                  label={en.add.dateYesterday}
                  selected={dateMode === 'yesterday'}
                  onPress={() => {
                    setDateMode('yesterday');
                  }}
                  testID="entry-date-yesterday"
                />
                <Chip
                  label={customChipLabel}
                  selected={dateMode === 'custom'}
                  onPress={() => {
                    setPickerVisible(true);
                  }}
                  {...(dateMode === 'custom' && customDate !== null
                    ? {}
                    : {
                        icon: (
                          <Calendar
                            size={18}
                            strokeWidth={2}
                            color={
                              dateMode === 'custom' ? colors.onPrimaryContainer : colors.textPrimary
                            }
                          />
                        ),
                      })}
                  testID="entry-date-pick"
                />
              </View>
            </View>
          </ScrollView>

          <View style={styles.footer}>
            <Button
              label={saveLabel}
              loadingLabel={en.common.saving}
              loading={saving}
              disabled={!canSave}
              fullWidth
              onPress={handleSavePress}
              testID="entry-save-button"
            />
            {!noteFocused ? (
              <Keypad state={keypadState} onChange={setKeypadState} disabled={saving || deleting} />
            ) : null}
          </View>
        </KeyboardAvoidingView>
      </View>

      {pickerVisible ? (
        <DateTimePicker
          testID="entry-date-picker"
          value={pickerValueDate}
          mode="date"
          display="default"
          minimumDate={pickerMinimumDate}
          maximumDate={pickerMaximumDate}
          onValueChange={handleDateChange}
          onDismiss={handleDateDismiss}
        />
      ) : null}
    </View>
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
  flex: {
    flex: 1,
  },
  kindWrap: {
    paddingHorizontal: layout.screenHorizontalPadding,
    paddingTop: spacing.sm,
  },
  amountArea: {
    minHeight: 96,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: layout.screenHorizontalPadding,
    paddingVertical: spacing.sm,
  },
  amountText: {
    textAlign: 'center',
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: layout.screenHorizontalPadding,
    paddingTop: spacing.sm,
    paddingBottom: spacing.lg,
    gap: spacing.lg,
    flexGrow: 1,
  },
  chipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  dateSection: {
    gap: spacing.xs,
  },
  footer: {
    paddingHorizontal: layout.screenHorizontalPadding,
    paddingTop: spacing.sm,
    gap: spacing.sm,
  },
});
