/**
 * Category editor screen (UX spec §5.8; FR-020 to FR-024).
 *
 * Creates or edits a category with a live preview, name validation, fixed
 * icon and colour pickers, and archive / restore / delete actions with the
 * exact confirmations, toasts, and failure handling.
 */
import { useRef, useState, type ReactNode } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { Check } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQuery } from '@tanstack/react-query';
import { en } from '@/copy/en';
import {
  categoryArchiveTitle,
  categoryDeleteTitle,
  categoryIconLabel,
  categoryLastActiveHelper,
} from '@/copy/format';
import type { IncidentNoticeView } from '@/copy/presenters';
import { createAsyncEventHandler, fireAndForget } from '@/core/event-action';
import { useTheme, useTypography } from '@/design/theme';
import { CATEGORY_PALETTE, layout, radii, spacing } from '@/design/tokens';
import {
  COLOR_KEYS,
  ICON_KEYS,
  validateCategoryName,
  type Category,
  type CategoryKind,
  type ColorKey,
  type IconKey,
} from '@/domain/categories';
import { isValidationError } from '@/domain/errors';
import { MAX_CATEGORY_NAME_CODE_POINTS, normalizeText } from '@/domain/validation';
import { useBootstrap } from '@/providers/bootstrap-context';
import { useGlobalNotice } from '@/providers/GlobalNoticeProvider';
import { useIncidentSheet } from '@/providers/IncidentSheetProvider';
import {
  incidentViewFromUnknown,
  invalidateAfterWrite,
  queryKeys,
  unwrapServiceResult,
} from '@/providers/query';
import { useToast } from '@/providers/ToastProvider';
import type { ServiceResult } from '@/services/results';
import { Button } from '@/ui/Button';
import { CategoryBadge, CategoryIcon } from '@/ui/CategoryBadge';
import { ErrorNotice } from '@/ui/ErrorNotice';
import { ErrorState } from '@/ui/ErrorState';
import { ScreenHeader } from '@/ui/ScreenHeader';
import { SectionLabel } from '@/ui/SectionLabel';
import { SkeletonBlock } from '@/ui/Skeleton';
import { TextField } from '@/ui/TextField';
import { showConfirmDialog } from '@/ui/confirm';
import {
  mapCategoryServiceError,
  nameValidationMessage,
  type CategoryErrorOutcome,
} from './error-mapping';

export interface CategoryEditScreenProps {
  /** Present when editing an existing category (`id` query). */
  readonly categoryId?: string;
  /** Initial kind for a new category (`kind` query); defaults to Expense. */
  readonly initialKind?: CategoryKind;
}

const DEFAULT_ICON_KEY: IconKey = 'utensils';
const DEFAULT_COLOR_KEY: ColorKey = 'blue';

type BusyAction = 'save' | 'archive' | 'restore' | 'delete' | null;

interface CategoryEditLoad {
  readonly category: Category;
  readonly canDelete: boolean;
  readonly activeSameKindCount: number;
}

function categoryEditQueryKey(categoryId: string) {
  return [...queryKeys.categories.all, 'edit', categoryId] as const;
}

function localNameError(name: string): string | null {
  const validation = validateCategoryName(name);
  if (validation.ok) return null;
  return nameValidationMessage(validation.error) ?? en.incident.unknownTitle;
}

function EditorShell({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  return (
    <View
      testID="category-edit-screen"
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
          title={title}
          onBack={() => {
            router.back();
          }}
          leadingTestID="category-edit-back-button"
        />
        {children}
      </View>
    </View>
  );
}

function EditorLoading() {
  return (
    <View testID="category-edit-loading" style={styles.loading}>
      <SkeletonBlock height={88} radius={radii.card} />
      <SkeletonBlock height={84} radius={radii.input} />
      <SkeletonBlock height={40} width="30%" />
      <SkeletonBlock height={256} radius={radii.input} />
      <SkeletonBlock height={40} width="30%" />
      <SkeletonBlock height={92} radius={radii.input} />
      <SkeletonBlock height={56} radius={radii.button} />
    </View>
  );
}

function EditorNotFound() {
  const theme = useTheme();
  const type = useTypography();
  const router = useRouter();
  return (
    <View testID="category-edit-not-found" style={styles.centeredBlock}>
      <Text style={[type.body, styles.centeredText, { color: theme.colors.textPrimary }]}>
        {en.edit.notFound}
      </Text>
      <Button
        label={en.common.back}
        variant="tonal"
        onPress={() => {
          router.back();
        }}
        testID="category-edit-not-found-back"
      />
    </View>
  );
}

interface IconPickerProps {
  readonly selected: IconKey;
  readonly onSelect: (iconKey: IconKey) => void;
  readonly disabled: boolean;
}

function IconPicker({ selected, onSelect, disabled }: IconPickerProps) {
  const theme = useTheme();
  const colors = theme.colors;
  return (
    <View testID="category-icon-picker" style={styles.iconGrid}>
      {ICON_KEYS.map((iconKey) => {
        const isSelected = iconKey === selected;
        return (
          <View key={iconKey} style={styles.iconCell}>
            <Pressable
              testID={`category-icon-${iconKey}`}
              onPress={() => {
                onSelect(iconKey);
              }}
              disabled={disabled}
              accessibilityRole="button"
              accessibilityLabel={categoryIconLabel(iconKey)}
              accessibilityState={{ selected: isSelected, disabled }}
              style={[
                styles.iconButton,
                {
                  backgroundColor: isSelected ? colors.primaryContainer : colors.surface,
                  borderColor: isSelected ? colors.primary : colors.outline,
                  borderWidth: isSelected ? 1.5 : 1,
                },
              ]}
            >
              <CategoryIcon
                iconKey={iconKey}
                size={22}
                color={isSelected ? colors.onPrimaryContainer : colors.textPrimary}
              />
            </Pressable>
          </View>
        );
      })}
    </View>
  );
}

interface ColourPickerProps {
  readonly selected: ColorKey;
  readonly onSelect: (colorKey: ColorKey) => void;
  readonly disabled: boolean;
}

function ColourPicker({ selected, onSelect, disabled }: ColourPickerProps) {
  const theme = useTheme();
  const colors = theme.colors;
  return (
    <View testID="category-colour-picker" style={styles.colourRow}>
      {COLOR_KEYS.map((colorKey) => {
        const isSelected = colorKey === selected;
        const palette = CATEGORY_PALETTE[colorKey];
        const pair = palette[theme.name];
        return (
          <Pressable
            key={colorKey}
            testID={`category-colour-${colorKey}`}
            onPress={() => {
              onSelect(colorKey);
            }}
            disabled={disabled}
            accessibilityRole="button"
            accessibilityLabel={palette.label}
            accessibilityState={{ selected: isSelected, disabled }}
            style={styles.colourHit}
          >
            <View
              testID={`category-colour-swatch-${colorKey}`}
              style={[
                styles.swatch,
                {
                  backgroundColor: pair.container,
                  borderColor: isSelected ? colors.primary : pair.foreground,
                  borderWidth: isSelected ? 2 : 1,
                },
              ]}
            >
              {isSelected ? <Check size={20} strokeWidth={2} color={pair.foreground} /> : null}
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

interface CategoryEditorFormProps {
  readonly mode: 'new' | 'edit';
  readonly kind: CategoryKind;
  readonly category: Category | null;
  readonly initialCanDelete: boolean;
  readonly initialActiveSameKindCount: number;
}

function CategoryEditorForm({
  mode,
  kind,
  category,
  initialCanDelete,
  initialActiveSameKindCount,
}: CategoryEditorFormProps) {
  const theme = useTheme();
  const type = useTypography();
  const colors = theme.colors;
  const router = useRouter();
  const { services, queryClient } = useBootstrap();
  const { showToast } = useToast();
  const { openIncident } = useIncidentSheet();

  const [name, setName] = useState<string>(() => category?.name ?? '');
  const [iconKey, setIconKey] = useState<IconKey>(() => category?.iconKey ?? DEFAULT_ICON_KEY);
  const [colorKey, setColorKey] = useState<ColorKey>(() => category?.colorKey ?? DEFAULT_COLOR_KEY);
  const [storedCategory, setStoredCategory] = useState<Category | null>(() => category);
  const [canDelete, setCanDelete] = useState<boolean>(() => category !== null && initialCanDelete);
  const [activeSameKindCount, setActiveSameKindCount] = useState<number>(() =>
    category !== null ? initialActiveSameKindCount : 0,
  );
  const [blurred, setBlurred] = useState(false);
  const [saveAttempted, setSaveAttempted] = useState(false);
  const [serverNameError, setServerNameError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<BusyAction>(null);
  const [errorView, setErrorView] = useState<IncidentNoticeView | null>(null);
  const busyRef = useRef(false);

  const storedKind: CategoryKind = storedCategory?.kind ?? kind;
  const previewName = normalizeText(name);
  const previewDisplay =
    previewName.length > 0 ? previewName : en.categories.editor.previewPlaceholder;
  const localError = localNameError(name);
  const visibleLocalError = blurred || saveAttempted ? localError : null;
  const nameError = serverNameError ?? visibleLocalError;
  const busy = busyAction !== null;
  const archiveDisabled =
    storedCategory !== null && !storedCategory.isArchived && activeSameKindCount <= 1;

  const navigateToList = (targetKind: CategoryKind): void => {
    router.dismissTo(`/settings/categories?kind=${targetKind}`);
  };

  const applyErrorOutcome = (outcome: CategoryErrorOutcome): void => {
    switch (outcome.kind) {
      case 'name':
        setServerNameError(outcome.message);
        return;
      case 'inline':
        setActionMessage(outcome.message);
        return;
      case 'notice':
        setErrorView(outcome.view);
        return;
      case 'ignored':
        return;
    }
  };

  const handleUnexpected = (error: unknown): void => {
    setErrorView(incidentViewFromUnknown(error));
  };

  const handleNameChange = (text: string): void => {
    setName(text);
    setServerNameError(null);
    setActionMessage(null);
  };

  const handleNameBlur = (): void => {
    setBlurred(true);
  };

  const handleSelectIcon = (nextIconKey: IconKey): void => {
    setIconKey(nextIconKey);
    setActionMessage(null);
  };

  const handleSelectColor = (nextColorKey: ColorKey): void => {
    setColorKey(nextColorKey);
    setActionMessage(null);
  };

  const saveAsync = async (): Promise<void> => {
    if (busyRef.current) return;
    setSaveAttempted(true);
    setServerNameError(null);
    setActionMessage(null);
    setErrorView(null);
    const validation = validateCategoryName(name);
    if (!validation.ok) return;
    const normalizedName = validation.value.name;
    busyRef.current = true;
    setBusyAction('save');
    try {
      let result: ServiceResult<Category>;
      if (mode === 'new') {
        result = await services.categories.createCategory({
          kind,
          name: normalizedName,
          iconKey,
          colorKey,
          source: 'settings',
        });
      } else if (storedCategory !== null) {
        result = await services.categories.updateCategory({
          categoryId: storedCategory.id,
          name: normalizedName,
          iconKey,
          colorKey,
          source: 'settings',
        });
      } else {
        return;
      }
      if (!result.ok) {
        applyErrorOutcome(mapCategoryServiceError(result.error, storedKind));
        return;
      }
      await invalidateAfterWrite(queryClient);
      showToast({
        message: mode === 'new' ? en.categories.savedNewToast : en.categories.savedEditToast,
        mascot: true,
      });
      navigateToList(result.value.kind);
    } catch (error: unknown) {
      setErrorView(incidentViewFromUnknown(error));
    } finally {
      busyRef.current = false;
      setBusyAction(null);
    }
  };

  const archiveAsync = async (): Promise<void> => {
    if (busyRef.current || storedCategory === null) return;
    busyRef.current = true;
    setBusyAction('archive');
    setErrorView(null);
    setServerNameError(null);
    setActionMessage(null);
    try {
      const result = await services.categories.archiveCategory(storedCategory.id, {
        source: 'settings',
        trigger: 'mutation',
      });
      if (!result.ok) {
        if (isValidationError(result.error) && result.error.code === 'last_active_category') {
          setActiveSameKindCount(1);
          return;
        }
        applyErrorOutcome(mapCategoryServiceError(result.error, storedKind));
        return;
      }
      await invalidateAfterWrite(queryClient);
      showToast({ message: en.categories.archivedToast });
      navigateToList(result.value.kind);
    } catch (error: unknown) {
      setErrorView(incidentViewFromUnknown(error));
    } finally {
      busyRef.current = false;
      setBusyAction(null);
    }
  };

  const restoreAsync = async (): Promise<void> => {
    if (busyRef.current || storedCategory === null) return;
    setSaveAttempted(true);
    setServerNameError(null);
    setActionMessage(null);
    setErrorView(null);
    const validation = validateCategoryName(name);
    if (!validation.ok) return;
    const normalizedName = validation.value.name;
    busyRef.current = true;
    setBusyAction('restore');
    let edited = false;
    try {
      if (
        normalizedName !== storedCategory.name ||
        iconKey !== storedCategory.iconKey ||
        colorKey !== storedCategory.colorKey
      ) {
        edited = true;
        const updateResult = await services.categories.updateCategory({
          categoryId: storedCategory.id,
          name: normalizedName,
          iconKey,
          colorKey,
          source: 'settings',
        });
        if (!updateResult.ok) {
          applyErrorOutcome(mapCategoryServiceError(updateResult.error, storedKind));
          return;
        }
        setStoredCategory(updateResult.value);
      }
      const restoreResult = await services.categories.restoreCategory(storedCategory.id, {
        source: 'settings',
        trigger: 'mutation',
      });
      if (!restoreResult.ok) {
        if (edited) await invalidateAfterWrite(queryClient);
        applyErrorOutcome(mapCategoryServiceError(restoreResult.error, storedKind));
        return;
      }
      await invalidateAfterWrite(queryClient);
      showToast({ message: en.categories.restoredToast, mascot: true });
      navigateToList(restoreResult.value.kind);
    } catch (error: unknown) {
      setErrorView(incidentViewFromUnknown(error));
    } finally {
      busyRef.current = false;
      setBusyAction(null);
    }
  };

  const deleteAsync = async (): Promise<void> => {
    if (busyRef.current || storedCategory === null || !canDelete) return;
    busyRef.current = true;
    setBusyAction('delete');
    setErrorView(null);
    setServerNameError(null);
    setActionMessage(null);
    try {
      const result = await services.categories.deleteCategory(storedCategory.id, {
        source: 'settings',
        trigger: 'mutation',
      });
      if (!result.ok) {
        if (isValidationError(result.error) && result.error.code === 'category_in_use') {
          setCanDelete(false);
        }
        applyErrorOutcome(mapCategoryServiceError(result.error, storedKind));
        return;
      }
      await invalidateAfterWrite(queryClient);
      showToast({ message: en.categories.deletedToast });
      navigateToList(storedKind);
    } catch (error: unknown) {
      setErrorView(incidentViewFromUnknown(error));
    } finally {
      busyRef.current = false;
      setBusyAction(null);
    }
  };

  const handleSavePress = (): void => {
    fireAndForget(saveAsync(), handleUnexpected);
  };

  const handleArchivePress = (): void => {
    if (busy || storedCategory === null || storedCategory.isArchived || activeSameKindCount <= 1) {
      return;
    }
    showConfirmDialog({
      title: categoryArchiveTitle(storedCategory.name),
      message: en.categories.archive.body,
      confirmLabel: en.categories.archive.confirm,
      cancelLabel: en.common.cancel,
      onConfirm: () => {
        fireAndForget(archiveAsync(), handleUnexpected);
      },
    });
  };

  const handleRestorePress = (): void => {
    fireAndForget(restoreAsync(), handleUnexpected);
  };

  const handleDeletePress = (): void => {
    if (busy || storedCategory === null || !canDelete) return;
    showConfirmDialog({
      title: categoryDeleteTitle(storedCategory.name),
      message: en.categories.delete.body,
      confirmLabel: en.categories.delete.confirm,
      cancelLabel: en.common.cancel,
      destructive: true,
      onConfirm: () => {
        fireAndForget(deleteAsync(), handleUnexpected);
      },
    });
  };

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View
          testID="category-preview"
          style={[
            styles.previewRow,
            { backgroundColor: colors.surface, borderColor: colors.outline },
          ]}
        >
          <CategoryBadge
            iconKey={iconKey}
            colorKey={colorKey}
            size={56}
            testID="category-preview-badge"
          />
          <Text
            style={[
              type.h3,
              styles.previewText,
              { color: previewName.length > 0 ? colors.textPrimary : colors.textTertiary },
            ]}
          >
            {previewDisplay}
          </Text>
        </View>

        <TextField
          label={en.categories.editor.nameLabel}
          value={name}
          onChangeText={handleNameChange}
          onBlur={handleNameBlur}
          placeholder={en.categories.editor.namePlaceholder}
          maxLength={MAX_CATEGORY_NAME_CODE_POINTS}
          editable={!busy}
          testID="category-name-input"
          {...(nameError !== null ? { errorText: nameError } : {})}
        />

        <View style={styles.pickerSection}>
          <SectionLabel label={en.categories.editor.iconLabel} />
          <IconPicker selected={iconKey} onSelect={handleSelectIcon} disabled={busy} />
        </View>

        <View style={styles.pickerSection}>
          <SectionLabel label={en.categories.editor.colourLabel} />
          <ColourPicker selected={colorKey} onSelect={handleSelectColor} disabled={busy} />
        </View>

        <View style={styles.actions}>
          {errorView !== null ? (
            <ErrorNotice
              view={errorView}
              onDetails={() => {
                openIncident(errorView);
              }}
            />
          ) : null}

          {actionMessage !== null ? (
            <Text
              testID="category-action-error"
              accessibilityLiveRegion="polite"
              style={[type.bodySmall, { color: colors.dangerText }]}
            >
              {actionMessage}
            </Text>
          ) : null}

          <Button
            label={en.categories.editor.save}
            loadingLabel={en.common.saving}
            loading={busyAction === 'save'}
            disabled={busy}
            fullWidth
            onPress={handleSavePress}
            testID="category-save-button"
          />

          {storedCategory !== null && !storedCategory.isArchived ? (
            <>
              <Button
                label={en.categories.editor.archive}
                variant="tonal"
                labelColor={colors.dangerText}
                loadingLabel={en.common.saving}
                loading={busyAction === 'archive'}
                disabled={busy || archiveDisabled}
                fullWidth
                onPress={handleArchivePress}
                testID="category-archive-button"
              />
              {archiveDisabled ? (
                <Text
                  testID="category-last-active-helper"
                  style={[type.bodySmall, { color: colors.textSecondary }]}
                >
                  {categoryLastActiveHelper(storedKind)}
                </Text>
              ) : null}
            </>
          ) : null}

          {storedCategory !== null && storedCategory.isArchived ? (
            <>
              <Button
                label={en.categories.editor.restore}
                variant="tonal"
                loadingLabel={en.common.saving}
                loading={busyAction === 'restore'}
                disabled={busy}
                fullWidth
                onPress={handleRestorePress}
                testID="category-restore-button"
              />
              <Text
                testID="category-archived-note"
                style={[type.bodySmall, { color: colors.textSecondary }]}
              >
                {en.categories.editor.archivedNote}
              </Text>
            </>
          ) : null}

          {storedCategory !== null && canDelete ? (
            <>
              <Button
                label={en.categories.editor.delete}
                variant="text"
                labelColor={colors.dangerText}
                loadingLabel={en.common.saving}
                loading={busyAction === 'delete'}
                disabled={busy}
                onPress={handleDeletePress}
                testID="category-delete-button"
              />
              <Text
                testID="category-delete-note"
                style={[type.bodySmall, { color: colors.textSecondary }]}
              >
                {en.categories.editor.deleteNote}
              </Text>
            </>
          ) : null}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

export function CategoryEditScreen({
  categoryId,
  initialKind = 'expense',
}: CategoryEditScreenProps) {
  const { services } = useBootstrap();
  const { openIncident } = useIncidentSheet();
  const { showGlobalNotice } = useGlobalNotice();

  const isEdit = categoryId !== undefined && categoryId.length > 0;
  const editQuery = useQuery({
    queryKey: isEdit
      ? categoryEditQueryKey(categoryId)
      : ([...queryKeys.categories.all, 'edit', 'new'] as const),
    queryFn: async (): Promise<CategoryEditLoad | null> => {
      if (categoryId === undefined) return null;
      const category = unwrapServiceResult(
        await services.categories.getCategory(categoryId, {
          source: 'settings',
          trigger: 'screen_load',
        }),
      );
      if (category === null) return null;
      const readOptions = { source: 'settings' as const, trigger: 'screen_load' as const };
      const [canDeleteResult, countsResult, siblingsResult] = await Promise.all([
        services.categories.canDelete(category.id, readOptions),
        services.categories.getReferenceCounts(category.id, readOptions),
        services.categories.listCategories({
          kind: category.kind,
          includeArchived: true,
          source: 'settings',
          trigger: 'screen_load',
        }),
      ]);
      const canDeleteByService = unwrapServiceResult(canDeleteResult);
      const counts = unwrapServiceResult(countsResult);
      const siblings = unwrapServiceResult(siblingsResult);
      const activeSameKindCount = siblings.filter(
        (item) => !item.isArchived && item.kind === category.kind,
      ).length;
      return {
        category,
        canDelete: canDeleteByService && counts.entries === 0 && counts.budgetVersions === 0,
        activeSameKindCount,
      };
    },
    enabled: isEdit,
  });

  const retryAsync = async (): Promise<void> => {
    await editQuery.refetch();
  };
  const handleRetry = createAsyncEventHandler(retryAsync, (error: unknown): void => {
    showGlobalNotice(incidentViewFromUnknown(error));
  });

  const title = isEdit ? en.categories.editor.titleEdit : en.categories.editor.titleNew;

  if (!isEdit) {
    return (
      <EditorShell title={title}>
        <CategoryEditorForm
          key={`new-${initialKind}`}
          mode="new"
          kind={initialKind}
          category={null}
          initialCanDelete={false}
          initialActiveSameKindCount={0}
        />
      </EditorShell>
    );
  }

  if (editQuery.isError) {
    const errorView = incidentViewFromUnknown(editQuery.error);
    return (
      <EditorShell title={title}>
        <View style={styles.errorWrap}>
          <ErrorState
            view={errorView}
            onRetry={handleRetry}
            onDetails={() => {
              openIncident(errorView);
            }}
            retrying={editQuery.isFetching}
            style={styles.errorState}
          />
        </View>
      </EditorShell>
    );
  }

  if (editQuery.isPending) {
    return (
      <EditorShell title={title}>
        <EditorLoading />
      </EditorShell>
    );
  }

  const load = editQuery.data;
  if (load === null) {
    return (
      <EditorShell title={title}>
        <EditorNotFound />
      </EditorShell>
    );
  }

  return (
    <EditorShell title={title}>
      <CategoryEditorForm
        key={load.category.id}
        mode="edit"
        kind={load.category.kind}
        category={load.category}
        initialCanDelete={load.canDelete}
        initialActiveSameKindCount={load.activeSameKindCount}
      />
    </EditorShell>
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
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: layout.screenHorizontalPadding,
    paddingTop: spacing.sm,
    paddingBottom: spacing.xxl,
    gap: spacing.lg,
  },
  previewRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.lg,
    borderRadius: radii.card,
    borderWidth: 1,
    minHeight: 88,
  },
  previewText: {
    flex: 1,
    minWidth: 0,
  },
  pickerSection: {
    gap: spacing.sm,
  },
  iconGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    rowGap: spacing.xs,
  },
  iconCell: {
    width: '16.6667%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconButton: {
    width: 48,
    height: 48,
    borderRadius: radii.input,
    alignItems: 'center',
    justifyContent: 'center',
  },
  colourRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
  },
  colourHit: {
    width: 48,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  swatch: {
    width: 40,
    height: 40,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actions: {
    gap: spacing.sm,
    paddingTop: spacing.sm,
  },
  loading: {
    flex: 1,
    paddingHorizontal: layout.screenHorizontalPadding,
    paddingTop: spacing.sm,
    gap: spacing.lg,
  },
  errorWrap: {
    flex: 1,
    justifyContent: 'center',
  },
  errorState: {
    paddingHorizontal: 0,
  },
  centeredBlock: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: layout.screenHorizontalPadding,
    gap: spacing.lg,
  },
  centeredText: {
    textAlign: 'center',
  },
});
