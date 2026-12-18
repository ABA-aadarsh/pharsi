import { Alert, type AlertButton } from 'react-native';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { en } from '@/copy/en';
import {
  categoryArchiveTitle,
  categoryDeleteTitle,
  categoryIconLabel,
  categoryLastActiveHelper,
  categoryRestoreA11yLabel,
  formatArchivedLabel,
} from '@/copy/format';
import { getIncidentPresenter } from '@/copy/presenters';
import { COLOR_KEYS, ICON_KEYS, type Category } from '@/domain/categories';
import { IncidentCode, validationError } from '@/domain/errors';
import { err, ok } from '@/domain/result';
import type {
  CategoryService,
  CategoryWriteOptions,
  CreateCategoryServiceInput,
  ListCategoriesOptions,
  ReadCategoryOptions,
  UpdateCategoryServiceInput,
} from '@/services/category-service';
import type { ServiceResult } from '@/services/results';
import { CategoriesScreen, CategoryEditScreen } from '@/features/categories';
import { SettingsScreen } from '@/features/settings';
import { createDeferred, makeAppFailure, renderWithProviders, styleOf } from '../../helpers/ui';
import { makeCategory } from '../../helpers/domain';

const mockPush = jest.fn();
const mockReplace = jest.fn();
const mockNavigate = jest.fn();
const mockBack = jest.fn();
const mockDismissTo = jest.fn();

jest.mock('expo-router', () => {
  const actual = jest.requireActual<Record<string, unknown>>('expo-router');
  return {
    ...actual,
    useRouter: () => ({
      push: mockPush,
      replace: mockReplace,
      navigate: mockNavigate,
      back: mockBack,
      dismissTo: mockDismissTo,
    }),
  };
});

const CAFE_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const TEMP_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const FOOD = makeCategory();
const GROCERIES: Category = makeCategory({
  id: 'preset_expense_groceries',
  name: 'Groceries',
  nameKey: 'groceries',
  iconKey: 'shopping-basket',
  colorKey: 'green',
  sortOrder: 1,
});
const SALARY: Category = makeCategory({
  id: 'preset_income_salary',
  kind: 'income',
  name: 'Salary',
  nameKey: 'salary',
  iconKey: 'briefcase',
  colorKey: 'blue',
  sortOrder: 0,
});
const CAFE: Category = makeCategory({
  id: CAFE_ID,
  name: 'Cafe',
  nameKey: 'cafe',
  iconKey: 'coffee',
  colorKey: 'brown',
  sortOrder: 13,
});
const ARCHIVED_CAFE: Category = makeCategory({
  ...CAFE,
  isArchived: true,
  archivedAt: '2026-12-15T00:00:00.000Z',
  updatedAt: '2026-12-15T00:00:00.000Z',
});
function filterCategories(all: readonly Category[], options?: ListCategoriesOptions): Category[] {
  return all
    .filter((category) => options?.kind === undefined || category.kind === options.kind)
    .filter((category) => options?.includeArchived !== false || !category.isArchived)
    .sort((a, b) => {
      if (a.isArchived !== b.isArchived) return a.isArchived ? 1 : -1;
      return a.sortOrder - b.sortOrder;
    });
}

function makeListCategories(all: readonly Category[]) {
  return jest.fn((options?: ListCategoriesOptions): Promise<ServiceResult<Category[]>> =>
    Promise.resolve(ok(filterCategories(all, options))),
  );
}

async function pressAlertButton(
  buttons: readonly AlertButton[] | undefined,
  label: string,
): Promise<void> {
  const button = buttons?.find((candidate) => candidate.text === label);
  if (button?.onPress === undefined) return;
  const onPress = button.onPress;
  if (typeof onPress !== 'function') return;
  const result: unknown = (onPress as () => unknown)();
  await Promise.resolve(result);
}

interface RenderEditOptions {
  readonly canDelete?: boolean;
  readonly counts?: { readonly entries: number; readonly budgetVersions: number };
  readonly siblings?: readonly Category[];
  readonly categories?: Partial<CategoryService>;
}

async function renderEdit(category: Category, options: RenderEditOptions = {}) {
  const siblings = options.siblings ?? [category, FOOD];
  const getCategory = jest.fn(
    (_id: string, _options?: ReadCategoryOptions): Promise<ServiceResult<Category | null>> =>
      Promise.resolve(ok(category)),
  );
  const canDelete = jest.fn(
    (_id: string, _options?: ReadCategoryOptions): Promise<ServiceResult<boolean>> =>
      Promise.resolve(ok(options.canDelete ?? true)),
  );
  const getReferenceCounts = jest.fn(
    (
      _id: string,
      _options?: ReadCategoryOptions,
    ): Promise<ServiceResult<{ readonly entries: number; readonly budgetVersions: number }>> =>
      Promise.resolve(ok(options.counts ?? { entries: 0, budgetVersions: 0 })),
  );
  const listCategories = makeListCategories(siblings);
  const view = await renderWithProviders(<CategoryEditScreen categoryId={category.id} />, {
    overrides: {
      categories: {
        getCategory,
        canDelete,
        getReferenceCounts,
        listCategories,
        ...(options.categories ?? {}),
      },
    },
  });
  return { getCategory, canDelete, getReferenceCounts, listCategories, ...view };
}

async function waitForInputValue(value: string): Promise<void> {
  await waitFor(() => {
    expect(screen.getByTestId('category-name-input').props.value).toBe(value);
  });
}

describe('CategoriesScreen', () => {
  beforeEach(() => {
    mockPush.mockClear();
    mockReplace.mockClear();
    mockNavigate.mockClear();
    mockBack.mockClear();
    mockDismissTo.mockClear();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('lists Expense by default, switches kinds, and honours an income initial kind', async () => {
    const all: readonly Category[] = [FOOD, GROCERIES, CAFE, SALARY];
    const listCategories = makeListCategories(all);
    const view = await renderWithProviders(<CategoriesScreen />, {
      overrides: { categories: { listCategories } },
    });
    await waitFor(() => {
      expect(screen.getByTestId(`category-row-${FOOD.id}`)).toBeTruthy();
    });
    expect(screen.getByTestId('categories-screen')).toBeTruthy();
    expect(screen.getByText(en.categories.title)).toBeTruthy();
    expect(screen.getByTestId('categories-tab-expense').props.accessibilityState).toMatchObject({
      selected: true,
    });
    expect(screen.getByTestId('categories-tab-income').props.accessibilityState).toMatchObject({
      selected: false,
    });
    expect(screen.getByTestId(`category-row-${GROCERIES.id}`)).toBeTruthy();
    expect(screen.getByTestId(`category-row-${CAFE.id}`)).toBeTruthy();
    expect(screen.queryByTestId(`category-row-${SALARY.id}`)).toBeNull();
    expect(screen.queryByTestId('categories-archived-section')).toBeNull();
    expect(listCategories).toHaveBeenCalledWith({
      kind: 'expense',
      includeArchived: true,
      source: 'settings',
      trigger: 'screen_load',
    });

    await fireEvent.press(screen.getByTestId('categories-tab-income'));
    await waitFor(() => {
      expect(screen.getByTestId(`category-row-${SALARY.id}`)).toBeTruthy();
    });
    expect(screen.getByTestId('categories-tab-income').props.accessibilityState).toMatchObject({
      selected: true,
    });
    expect(screen.getByTestId('categories-tab-expense').props.accessibilityState).toMatchObject({
      selected: false,
    });
    expect(screen.queryByTestId(`category-row-${FOOD.id}`)).toBeNull();
    expect(listCategories).toHaveBeenLastCalledWith({
      kind: 'income',
      includeArchived: true,
      source: 'settings',
      trigger: 'screen_load',
    });
    await fireEvent.press(screen.getByTestId('categories-back-button'));
    expect(mockBack).toHaveBeenCalledTimes(1);
    await view.unmount();

    const incomeList = makeListCategories(all);
    await renderWithProviders(<CategoriesScreen initialKind="income" />, {
      overrides: { categories: { listCategories: incomeList } },
    });
    await waitFor(() => {
      expect(screen.getByTestId(`category-row-${SALARY.id}`)).toBeTruthy();
    });
    expect(screen.getByTestId('categories-tab-income').props.accessibilityState).toMatchObject({
      selected: true,
    });
    expect(screen.queryByTestId(`category-row-${FOOD.id}`)).toBeNull();
  });

  it('opens the add and edit routes for the current kind and supports an empty active list', async () => {
    const listCategories = jest.fn(
      (options?: ListCategoriesOptions): Promise<ServiceResult<Category[]>> => {
        if (options?.kind === 'income') return Promise.resolve(ok([SALARY]));
        return Promise.resolve(ok([]));
      },
    );
    await renderWithProviders(<CategoriesScreen />, {
      overrides: { categories: { listCategories } },
    });
    await waitFor(() => {
      expect(screen.getByTestId('categories-add-button')).toBeTruthy();
    });
    expect(screen.queryByTestId('categories-archived-section')).toBeNull();
    await fireEvent.press(screen.getByTestId('categories-add-button'));
    expect(mockPush).toHaveBeenCalledWith('/settings/category-edit?kind=expense');

    await fireEvent.press(screen.getByTestId('categories-tab-income'));
    await waitFor(() => {
      expect(screen.getByTestId(`category-row-${SALARY.id}`)).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId(`category-row-${SALARY.id}`));
    expect(mockPush).toHaveBeenCalledWith(`/settings/category-edit?id=${SALARY.id}`);
    await fireEvent.press(screen.getByTestId('categories-add-button'));
    expect(mockPush).toHaveBeenCalledWith('/settings/category-edit?kind=income');
  });

  it('shows the archived section, its caption, 80% row opacity, and restores from the row', async () => {
    let current: Category[] = [FOOD, ARCHIVED_CAFE];
    const listCategories = jest.fn(
      (options?: ListCategoriesOptions): Promise<ServiceResult<Category[]>> =>
        Promise.resolve(ok(filterCategories(current, options))),
    );
    const restored: Category = { ...ARCHIVED_CAFE, isArchived: false, archivedAt: null };
    const restoreCategory = jest.fn(
      (_id: string, _options?: CategoryWriteOptions): Promise<ServiceResult<Category>> => {
        current = [FOOD, restored];
        return Promise.resolve(ok(restored));
      },
    );
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    await renderWithProviders(<CategoriesScreen />, {
      overrides: { categories: { listCategories, restoreCategory } },
    });
    await waitFor(() => {
      expect(screen.getByTestId('categories-archived-label')).toBeTruthy();
    });
    expect(screen.getByText(formatArchivedLabel(1))).toBeTruthy();
    expect(screen.getByText(en.categories.archivedNote)).toBeTruthy();
    expect(styleOf(screen.getByTestId(`category-row-${ARCHIVED_CAFE.id}`)).opacity).toBe(0.8);
    expect(
      screen.getByTestId(`category-restore-${ARCHIVED_CAFE.id}`).props.accessibilityLabel,
    ).toBe(categoryRestoreA11yLabel(ARCHIVED_CAFE.name));

    await fireEvent.press(screen.getByTestId(`category-row-${ARCHIVED_CAFE.id}`));
    expect(mockPush).toHaveBeenCalledWith(`/settings/category-edit?id=${ARCHIVED_CAFE.id}`);
    mockPush.mockClear();

    await fireEvent.press(screen.getByTestId(`category-restore-${ARCHIVED_CAFE.id}`));
    await waitFor(() => {
      expect(restoreCategory).toHaveBeenCalledWith(ARCHIVED_CAFE.id, {
        source: 'settings',
        trigger: 'mutation',
      });
    });
    await waitFor(() => {
      expect(screen.getByText(en.categories.restoredToast)).toBeTruthy();
    });
    expect(screen.getByTestId('toast-mascot', { includeHiddenElements: true })).toBeTruthy();
    expect(alertSpy).not.toHaveBeenCalled();
    expect(mockPush).not.toHaveBeenCalledWith(expect.stringContaining('category-edit'));
    await waitFor(() => {
      expect(screen.queryByTestId('categories-archived-section')).toBeNull();
    });
  });

  it('shows inline validation for list restore conflicts and ErrorNotice with Details for technical failures', async () => {
    const failure = makeAppFailure({
      code: IncidentCode.DB_WRITE_FAILED,
      operation: 'category.restore',
      summary: 'A database write or transaction failed.',
      incidentId: '33333333-3333-4333-8333-333333333333',
    });
    const restoreCategory = jest
      .fn<Promise<ServiceResult<Category>>, [string, CategoryWriteOptions?]>()
      .mockResolvedValueOnce(err(validationError('name_in_use', { field: 'name' })))
      .mockResolvedValueOnce(err(failure));
    await renderWithProviders(<CategoriesScreen />, {
      overrides: {
        categories: {
          listCategories: makeListCategories([FOOD, ARCHIVED_CAFE]),
          restoreCategory,
        },
      },
    });
    await waitFor(() => {
      expect(screen.getByTestId(`category-restore-${ARCHIVED_CAFE.id}`)).toBeTruthy();
    });

    await fireEvent.press(screen.getByTestId(`category-restore-${ARCHIVED_CAFE.id}`));
    await waitFor(() => {
      expect(screen.getByTestId('categories-restore-error')).toHaveTextContent(
        en.categories.nameInUse,
      );
    });
    expect(screen.queryByTestId('error-notice')).toBeNull();
    expect(screen.queryByText(en.categories.restoredToast)).toBeNull();
    await waitFor(() => {
      expect(
        screen.getByTestId(`category-restore-${ARCHIVED_CAFE.id}`).props.accessibilityState,
      ).toMatchObject({ busy: false });
    });

    await fireEvent.press(screen.getByTestId(`category-restore-${ARCHIVED_CAFE.id}`));
    await waitFor(() => {
      expect(screen.getByTestId('error-notice')).toBeTruthy();
    });
    expect(screen.getByText(/Code DB_WRITE_FAILED/)).toBeTruthy();
    expect(screen.queryByText(en.categories.restoredToast)).toBeNull();
    await fireEvent.press(screen.getByTestId('error-notice-details'));
    await waitFor(() => {
      expect(screen.getByTestId('incident-sheet')).toBeTruthy();
    });
    expect(screen.getByText(failure.incidentId)).toBeTruthy();
  });

  it('shows loading skeletons and ErrorState with Details and retry', async () => {
    const pending = new Promise<ServiceResult<Category[]>>(() => undefined);
    const loadingView = await renderWithProviders(<CategoriesScreen />, {
      overrides: { categories: { listCategories: () => pending } },
    });
    expect(screen.getByTestId('categories-loading')).toBeTruthy();
    expect(screen.getByText(en.categories.title)).toBeTruthy();
    await loadingView.unmount();

    const failure = makeAppFailure({
      code: IncidentCode.DB_QUERY_FAILED,
      operation: 'db.query',
      summary: 'A database read failed.',
      incidentId: '44444444-4444-4444-8444-444444444444',
    });
    const listCategories = jest
      .fn<Promise<ServiceResult<Category[]>>, [ListCategoriesOptions?]>()
      .mockResolvedValueOnce(err(failure))
      .mockResolvedValueOnce(ok([FOOD]));
    await renderWithProviders(<CategoriesScreen />, {
      overrides: { categories: { listCategories } },
    });
    await waitFor(() => {
      expect(screen.getByTestId('error-state')).toBeTruthy();
    });
    expect(screen.getByText(/Code DB_QUERY_FAILED/)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('error-notice-details'));
    await waitFor(() => {
      expect(screen.getByTestId('incident-sheet')).toBeTruthy();
    });
    expect(screen.getByText(failure.incidentId)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('incident-sheet-close'));
    await waitFor(() => {
      expect(screen.queryByTestId('incident-sheet')).toBeNull();
    });
    await fireEvent.press(screen.getByTestId('error-notice-retry'));
    await waitFor(() => {
      expect(screen.getByTestId(`category-row-${FOOD.id}`)).toBeTruthy();
    });
    expect(listCategories).toHaveBeenCalledTimes(2);
  });
});

describe('CategoryEditScreen - new category', () => {
  beforeEach(() => {
    mockPush.mockClear();
    mockReplace.mockClear();
    mockNavigate.mockClear();
    mockBack.mockClear();
    mockDismissTo.mockClear();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('renders the new form with live preview, 30 icon labels, 12 colour swatches, and 48dp targets', async () => {
    const view = await renderWithProviders(<CategoryEditScreen initialKind="expense" />);
    expect(screen.getByTestId('category-edit-screen')).toBeTruthy();
    expect(screen.getByText(en.categories.editor.titleNew)).toBeTruthy();
    const input = screen.getByTestId('category-name-input');
    expect(input.props.placeholder).toBe(en.categories.editor.namePlaceholder);
    expect(input.props.maxLength).toBe(30);
    expect(screen.getByText(en.categories.editor.nameLabel)).toBeTruthy();
    expect(screen.getByTestId('category-preview')).toHaveTextContent(
      en.categories.editor.previewPlaceholder,
    );
    expect(styleOf(screen.getByTestId('category-icon-utensils'))).toMatchObject({
      width: 48,
      height: 48,
    });
    expect(screen.getByTestId(`category-icon-utensils`).props.accessibilityState).toMatchObject({
      selected: true,
    });
    expect(screen.getByTestId(`category-colour-blue`).props.accessibilityState).toMatchObject({
      selected: true,
    });
    const iconPattern = new RegExp(`^category-icon-(${ICON_KEYS.join('|')})$`);
    const colourPattern = new RegExp(`^category-colour-(${COLOR_KEYS.join('|')})$`);
    expect(screen.getAllByTestId(iconPattern)).toHaveLength(30);
    expect(screen.getAllByTestId(colourPattern)).toHaveLength(12);
    expect(ICON_KEYS).toHaveLength(30);
    expect(COLOR_KEYS).toHaveLength(12);
    expect(screen.getByTestId('category-icon-coffee').props.accessibilityLabel).toBe('Coffee');
    expect(screen.getByTestId('category-colour-brown').props.accessibilityLabel).toBe('Brown');
    expect(styleOf(screen.getByTestId('category-icon-coffee'))).toMatchObject({
      width: 48,
      height: 48,
    });
    expect(styleOf(screen.getByTestId('category-colour-brown'))).toMatchObject({
      width: 48,
      height: 48,
    });
    expect(styleOf(screen.getByTestId('category-colour-swatch-brown'))).toMatchObject({
      width: 40,
      height: 40,
    });
    expect(
      styleOf(screen.getByTestId('category-preview-badge', { includeHiddenElements: true })),
    ).toMatchObject({
      width: 56,
      height: 56,
    });
    expect(screen.queryByTestId('category-archive-button')).toBeNull();
    expect(screen.queryByTestId('category-restore-button')).toBeNull();
    expect(screen.queryByTestId('category-delete-button')).toBeNull();
    expect(screen.queryByText(en.categories.editor.deleteNote)).toBeNull();

    await fireEvent.changeText(input, 'Cafe');
    expect(screen.getByTestId('category-preview')).toHaveTextContent('Cafe');
    await fireEvent.press(screen.getByTestId('category-icon-coffee'));
    await fireEvent.press(screen.getByTestId('category-colour-brown'));
    expect(screen.getByTestId('category-icon-coffee').props.accessibilityState).toMatchObject({
      selected: true,
    });
    expect(screen.getByTestId('category-icon-utensils').props.accessibilityState).toMatchObject({
      selected: false,
    });
    expect(screen.getByTestId('category-colour-brown').props.accessibilityState).toMatchObject({
      selected: true,
    });
    expect(screen.getByTestId('category-colour-blue').props.accessibilityState).toMatchObject({
      selected: false,
    });
    await view.unmount();
  });

  it('saves a new category with Saving state, guards double taps, toasts with mascot, and returns to kind', async () => {
    const deferred = createDeferred<ServiceResult<Category>>();
    const createCategory = jest.fn(
      (_input: CreateCategoryServiceInput): Promise<ServiceResult<Category>> => deferred.promise,
    );
    await renderWithProviders(<CategoryEditScreen initialKind="expense" />, {
      overrides: { categories: { createCategory } },
    });
    await fireEvent.changeText(screen.getByTestId('category-name-input'), 'Cafe');
    await fireEvent.press(screen.getByTestId('category-icon-coffee'));
    await fireEvent.press(screen.getByTestId('category-colour-brown'));
    await fireEvent.press(screen.getByTestId('category-save-button'));
    expect(createCategory).toHaveBeenCalledTimes(1);
    expect(createCategory).toHaveBeenCalledWith({
      kind: 'expense',
      name: 'Cafe',
      iconKey: 'coffee',
      colorKey: 'brown',
      source: 'settings',
    });
    expect(screen.getByText(en.common.saving)).toBeTruthy();
    expect(screen.getByTestId('category-save-button').props.accessibilityState).toMatchObject({
      busy: true,
      disabled: true,
    });
    await fireEvent.press(screen.getByTestId('category-save-button'));
    expect(createCategory).toHaveBeenCalledTimes(1);

    deferred.resolve(ok(CAFE));
    await waitFor(() => {
      expect(screen.getByText(en.categories.savedNewToast)).toBeTruthy();
    });
    expect(screen.getByTestId('toast-mascot', { includeHiddenElements: true })).toBeTruthy();
    expect(mockDismissTo).toHaveBeenCalledWith('/settings/categories?kind=expense');
    expect(screen.queryByTestId('error-notice')).toBeNull();
    await waitFor(() => {
      expect(screen.getByTestId('category-save-button').props.accessibilityState).toMatchObject({
        busy: false,
        disabled: false,
      });
    });
  });

  it('creates an income category from the income initial kind and returns to income', async () => {
    const incomeCategory: Category = { ...CAFE, id: TEMP_ID, kind: 'income', name: 'Bonus' };
    const createCategory = jest.fn((_input: CreateCategoryServiceInput) =>
      Promise.resolve(ok(incomeCategory)),
    );
    await renderWithProviders(<CategoryEditScreen initialKind="income" />, {
      overrides: { categories: { createCategory } },
    });
    await fireEvent.changeText(screen.getByTestId('category-name-input'), '  Bonus  ');
    await fireEvent.press(screen.getByTestId('category-save-button'));
    await waitFor(() => {
      expect(createCategory).toHaveBeenCalledWith({
        kind: 'income',
        name: 'Bonus',
        iconKey: 'utensils',
        colorKey: 'blue',
        source: 'settings',
      });
    });
    await waitFor(() => {
      expect(mockDismissTo).toHaveBeenCalledWith('/settings/categories?kind=income');
    });
  });

  it('shows required and too-long validation inline after blur or save attempt without service call or incident', async () => {
    const createCategory = jest.fn((_input: CreateCategoryServiceInput) =>
      Promise.resolve(ok(CAFE)),
    );
    const view = await renderWithProviders(<CategoryEditScreen initialKind="expense" />, {
      overrides: { categories: { createCategory } },
    });
    const input = screen.getByTestId('category-name-input');
    expect(screen.queryByText(en.categories.nameRequired)).toBeNull();
    await fireEvent(input, 'blur');
    await waitFor(() => {
      expect(screen.getByText(en.categories.nameRequired)).toBeTruthy();
    });
    await fireEvent.changeText(input, '   ');
    await fireEvent.press(screen.getByTestId('category-save-button'));
    expect(screen.getByText(en.categories.nameRequired)).toBeTruthy();
    expect(createCategory).not.toHaveBeenCalled();
    expect(screen.queryByTestId('error-notice')).toBeNull();
    expect(mockDismissTo).not.toHaveBeenCalled();

    await fireEvent.changeText(input, 'Cafe');
    expect(screen.queryByText(en.categories.nameRequired)).toBeNull();
    await fireEvent.changeText(input, 'a'.repeat(31));
    await fireEvent.press(screen.getByTestId('category-save-button'));
    await waitFor(() => {
      expect(screen.getByText(en.categories.nameTooLong)).toBeTruthy();
    });
    expect(createCategory).not.toHaveBeenCalled();
    expect(screen.queryByText(en.categories.nameRequired)).toBeNull();
    expect(screen.queryByTestId('error-notice')).toBeNull();
    expect(mockDismissTo).not.toHaveBeenCalled();
    expect(view.harness.logger.getHealth().unwrittenIncidents).toBe(0);
  });

  it('shows server duplicate errors inline without incident, ErrorNotice, toast, or navigation', async () => {
    const createCategory = jest.fn((_input: CreateCategoryServiceInput) =>
      Promise.resolve(err(validationError('name_in_use', { field: 'name' }))),
    );
    await renderWithProviders(<CategoryEditScreen initialKind="expense" />, {
      overrides: { categories: { createCategory } },
    });
    await fireEvent.changeText(screen.getByTestId('category-name-input'), 'Food');
    await fireEvent.press(screen.getByTestId('category-save-button'));
    await waitFor(() => {
      expect(screen.getByText(en.categories.nameInUse)).toBeTruthy();
    });
    expect(createCategory).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('error-notice')).toBeNull();
    expect(screen.queryByText(en.categories.savedNewToast)).toBeNull();
    expect(mockDismissTo).not.toHaveBeenCalled();
    expect(screen.getByTestId('category-name-input').props.value).toBe('Food');
    await fireEvent.changeText(screen.getByTestId('category-name-input'), 'Food 2');
    expect(screen.queryByText(en.categories.nameInUse)).toBeNull();
  });

  it('keeps input with ErrorNotice and Details on save failure and shows fallback on unexpected rejection', async () => {
    const failure = makeAppFailure({
      code: IncidentCode.DB_WRITE_FAILED,
      operation: 'category.create',
      summary: 'A database write or transaction failed.',
      incidentId: '55555555-5555-4555-8555-555555555555',
    });
    const createCategory = jest.fn((_input: CreateCategoryServiceInput) =>
      Promise.resolve(err(failure)),
    );
    const first = await renderWithProviders(<CategoryEditScreen initialKind="expense" />, {
      overrides: { categories: { createCategory } },
    });
    await fireEvent.changeText(screen.getByTestId('category-name-input'), 'Cafe');
    await fireEvent.press(screen.getByTestId('category-icon-coffee'));
    await fireEvent.press(screen.getByTestId('category-colour-brown'));
    await fireEvent.press(screen.getByTestId('category-save-button'));
    await waitFor(() => {
      expect(screen.getByTestId('error-notice')).toBeTruthy();
    });
    expect(screen.getByText(getIncidentPresenter(failure.code).title)).toBeTruthy();
    expect(screen.getByText(/Code DB_WRITE_FAILED/)).toBeTruthy();
    expect(screen.getByTestId('category-name-input').props.value).toBe('Cafe');
    expect(screen.getByTestId('category-icon-coffee').props.accessibilityState).toMatchObject({
      selected: true,
    });
    expect(screen.getByTestId('category-colour-brown').props.accessibilityState).toMatchObject({
      selected: true,
    });
    expect(screen.queryByText(en.categories.savedNewToast)).toBeNull();
    expect(mockDismissTo).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('error-notice-details'));
    await waitFor(() => {
      expect(screen.getByTestId('incident-sheet')).toBeTruthy();
    });
    expect(screen.getByText(failure.incidentId)).toBeTruthy();
    await first.unmount();

    mockDismissTo.mockClear();
    const throwing = jest.fn((_input: CreateCategoryServiceInput) =>
      Promise.reject(new Error('unexpected create failure')),
    );
    await renderWithProviders(<CategoryEditScreen initialKind="expense" />, {
      overrides: { categories: { createCategory: throwing } },
    });
    await fireEvent.changeText(screen.getByTestId('category-name-input'), 'Boom');
    await fireEvent.press(screen.getByTestId('category-save-button'));
    await waitFor(() => {
      expect(screen.getByTestId('error-notice')).toBeTruthy();
    });
    expect(screen.getByText(en.incident.unknownTitle)).toBeTruthy();
    expect(screen.queryByText(en.categories.savedNewToast)).toBeNull();
    expect(mockDismissTo).not.toHaveBeenCalled();
    expect(screen.getByTestId('category-name-input').props.value).toBe('Boom');
  });
});

describe('CategoryEditScreen - existing category', () => {
  beforeEach(() => {
    mockPush.mockClear();
    mockReplace.mockClear();
    mockNavigate.mockClear();
    mockBack.mockClear();
    mockDismissTo.mockClear();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('prefills an active category, edits name/icon/colour with live preview, toasts, and returns to kind', async () => {
    const updated: Category = {
      ...CAFE,
      name: 'Cafe & Snacks',
      nameKey: 'cafe & snacks',
      iconKey: 'bus',
      colorKey: 'teal',
    };
    const updateCategory = jest.fn(
      (_input: UpdateCategoryServiceInput): Promise<ServiceResult<Category>> =>
        Promise.resolve(ok(updated)),
    );
    const view = await renderEdit(CAFE, {
      siblings: [CAFE, FOOD],
      categories: { updateCategory },
    });
    await waitForInputValue('Cafe');
    expect(screen.getByText(en.categories.editor.titleEdit)).toBeTruthy();
    expect(screen.getByTestId('category-preview')).toHaveTextContent('Cafe');
    expect(screen.getByTestId('category-archive-button').props.accessibilityState).toMatchObject({
      disabled: false,
    });
    expect(screen.queryByTestId('category-last-active-helper')).toBeNull();
    expect(screen.queryByTestId('category-restore-button')).toBeNull();
    expect(screen.getByTestId('category-delete-button')).toBeTruthy();
    expect(screen.getByText(en.categories.editor.deleteNote)).toBeTruthy();
    expect(view.canDelete).toHaveBeenCalledWith(CAFE.id, {
      source: 'settings',
      trigger: 'screen_load',
    });
    expect(view.getReferenceCounts).toHaveBeenCalledWith(CAFE.id, {
      source: 'settings',
      trigger: 'screen_load',
    });

    await fireEvent.changeText(screen.getByTestId('category-name-input'), '  Cafe   &   Snacks  ');
    expect(screen.getByTestId('category-preview')).toHaveTextContent('Cafe & Snacks');
    await fireEvent.press(screen.getByTestId('category-icon-bus'));
    await fireEvent.press(screen.getByTestId('category-colour-teal'));
    expect(screen.getByTestId('category-icon-bus').props.accessibilityState).toMatchObject({
      selected: true,
    });
    expect(screen.getByTestId('category-colour-teal').props.accessibilityState).toMatchObject({
      selected: true,
    });
    await fireEvent.press(screen.getByTestId('category-save-button'));
    await waitFor(() => {
      expect(updateCategory).toHaveBeenCalledWith({
        categoryId: CAFE.id,
        name: 'Cafe & Snacks',
        iconKey: 'bus',
        colorKey: 'teal',
        source: 'settings',
      });
    });
    await waitFor(() => {
      expect(screen.getByText(en.categories.savedEditToast)).toBeTruthy();
    });
    expect(screen.getByTestId('toast-mascot', { includeHiddenElements: true })).toBeTruthy();
    expect(mockDismissTo).toHaveBeenCalledWith('/settings/categories?kind=expense');
    expect(screen.queryByTestId('error-notice')).toBeNull();
  });

  it('disables archive with the last-active helper for the last active category of each kind', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const first = await renderEdit(CAFE, { siblings: [CAFE] });
    await waitForInputValue('Cafe');
    expect(screen.getByTestId('category-archive-button').props.accessibilityState).toMatchObject({
      disabled: true,
    });
    expect(screen.getByText('Keep at least one active expense category.')).toBeTruthy();
    expect(screen.getByTestId('category-last-active-helper')).toHaveTextContent(
      categoryLastActiveHelper('expense'),
    );
    await fireEvent.press(screen.getByTestId('category-archive-button'));
    expect(alertSpy).not.toHaveBeenCalled();
    await first.unmount();

    const second = await renderEdit(SALARY, { siblings: [SALARY] });
    await waitForInputValue('Salary');
    expect(screen.getByTestId('category-archive-button').props.accessibilityState).toMatchObject({
      disabled: true,
    });
    expect(screen.getByText('Keep at least one active income category.')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('category-archive-button'));
    expect(alertSpy).not.toHaveBeenCalled();
    await second.unmount();
  });

  it('confirms archive with exact copy, cancels safely, and archives with toast without mascot', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const archived: Category = {
      ...CAFE,
      isArchived: true,
      archivedAt: '2026-12-17T10:00:00.000Z',
      updatedAt: '2026-12-17T10:00:00.000Z',
    };
    const archiveCategory = jest.fn(
      (_id: string, _options?: CategoryWriteOptions): Promise<ServiceResult<Category>> =>
        Promise.resolve(ok(archived)),
    );
    await renderEdit(CAFE, {
      siblings: [CAFE, FOOD],
      categories: { archiveCategory },
    });
    await waitForInputValue('Cafe');

    await fireEvent.press(screen.getByTestId('category-archive-button'));
    expect(alertSpy).toHaveBeenCalledTimes(1);
    expect(alertSpy.mock.calls[0]?.[0]).toBe(categoryArchiveTitle(CAFE.name));
    expect(alertSpy.mock.calls[0]?.[0]).toBe('Archive Cafe?');
    expect(alertSpy.mock.calls[0]?.[1]).toBe(en.categories.archive.body);
    const buttons = alertSpy.mock.calls[0]?.[2];
    expect(buttons?.map((button) => button.text)).toEqual([
      en.common.cancel,
      en.categories.archive.confirm,
    ]);
    expect(buttons?.[0]?.style).toBe('cancel');
    await act(async () => {
      await pressAlertButton(buttons, en.common.cancel);
    });
    expect(archiveCategory).not.toHaveBeenCalled();
    expect(screen.getByTestId('category-edit-screen')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('category-archive-button'));
    const confirmButtons = alertSpy.mock.calls[1]?.[2];
    await act(async () => {
      await pressAlertButton(confirmButtons, en.categories.archive.confirm);
    });
    await waitFor(() => {
      expect(archiveCategory).toHaveBeenCalledWith(CAFE.id, {
        source: 'settings',
        trigger: 'mutation',
      });
    });
    await waitFor(() => {
      expect(screen.getByText(en.categories.archivedToast)).toBeTruthy();
    });
    expect(screen.queryByTestId('toast-mascot', { includeHiddenElements: true })).toBeNull();
    expect(mockDismissTo).toHaveBeenCalledWith('/settings/categories?kind=expense');
    expect(screen.queryByTestId('error-notice')).toBeNull();
  });

  it('keeps the form with ErrorNotice on archive failure and shows last-active race inline', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const failure = makeAppFailure({
      code: IncidentCode.DB_WRITE_FAILED,
      operation: 'category.archive',
      summary: 'A database write or transaction failed.',
      incidentId: '66666666-6666-4666-8666-666666666666',
    });
    const archiveCategory = jest.fn(
      (_id: string, _options?: CategoryWriteOptions): Promise<ServiceResult<Category>> =>
        Promise.resolve(err(failure)),
    );
    const first = await renderEdit(CAFE, {
      siblings: [CAFE, FOOD],
      categories: { archiveCategory },
    });
    await waitForInputValue('Cafe');
    await fireEvent.press(screen.getByTestId('category-archive-button'));
    const buttons = alertSpy.mock.calls[0]?.[2];
    await act(async () => {
      await pressAlertButton(buttons, en.categories.archive.confirm);
    });
    await waitFor(() => {
      expect(screen.getByTestId('error-notice')).toBeTruthy();
    });
    expect(screen.getByText(/Code DB_WRITE_FAILED/)).toBeTruthy();
    expect(screen.getByTestId('category-name-input').props.value).toBe('Cafe');
    expect(screen.queryByText(en.categories.archivedToast)).toBeNull();
    expect(mockDismissTo).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('error-notice-details'));
    await waitFor(() => {
      expect(screen.getByTestId('incident-sheet')).toBeTruthy();
    });
    expect(screen.getByText(failure.incidentId)).toBeTruthy();
    await first.unmount();

    alertSpy.mockClear();
    mockDismissTo.mockClear();
    const raceArchive = jest.fn(
      (_id: string, _options?: CategoryWriteOptions): Promise<ServiceResult<Category>> =>
        Promise.resolve(err(validationError('last_active_category', { field: 'categoryId' }))),
    );
    await renderEdit(CAFE, {
      siblings: [CAFE, FOOD],
      categories: { archiveCategory: raceArchive },
    });
    await waitForInputValue('Cafe');
    await fireEvent.press(screen.getByTestId('category-archive-button'));
    const raceButtons = alertSpy.mock.calls[0]?.[2];
    await act(async () => {
      await pressAlertButton(raceButtons, en.categories.archive.confirm);
    });
    await waitFor(() => {
      expect(screen.getByText('Keep at least one active expense category.')).toBeTruthy();
    });
    expect(screen.getByTestId('category-archive-button').props.accessibilityState).toMatchObject({
      disabled: true,
    });
    expect(screen.queryByTestId('error-notice')).toBeNull();
    expect(screen.queryByText(en.categories.archivedToast)).toBeNull();
    expect(mockDismissTo).not.toHaveBeenCalled();
  });

  it('restores an archived category without confirmation and shows archived note', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const restored: Category = { ...ARCHIVED_CAFE, isArchived: false, archivedAt: null };
    const restoreCategory = jest.fn(
      (_id: string, _options?: CategoryWriteOptions): Promise<ServiceResult<Category>> =>
        Promise.resolve(ok(restored)),
    );
    const updateCategory = jest.fn(
      (_input: UpdateCategoryServiceInput): Promise<ServiceResult<Category>> =>
        Promise.resolve(ok(ARCHIVED_CAFE)),
    );
    await renderEdit(ARCHIVED_CAFE, {
      siblings: [ARCHIVED_CAFE, FOOD],
      categories: { restoreCategory, updateCategory },
    });
    await waitForInputValue('Cafe');
    expect(screen.getByText(en.categories.editor.archivedNote)).toBeTruthy();
    expect(screen.getByTestId('category-restore-button')).toBeTruthy();
    expect(screen.queryByTestId('category-archive-button')).toBeNull();
    expect(screen.getByTestId('category-save-button')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('category-restore-button'));
    await waitFor(() => {
      expect(restoreCategory).toHaveBeenCalledWith(ARCHIVED_CAFE.id, {
        source: 'settings',
        trigger: 'mutation',
      });
    });
    expect(updateCategory).not.toHaveBeenCalled();
    expect(alertSpy).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(screen.getByText(en.categories.restoredToast)).toBeTruthy();
    });
    expect(screen.getByTestId('toast-mascot', { includeHiddenElements: true })).toBeTruthy();
    expect(mockDismissTo).toHaveBeenCalledWith('/settings/categories?kind=expense');
    expect(screen.queryByTestId('error-notice')).toBeNull();
  });

  it('applies edited name/icon/colour before restore and shows restore conflicts inline', async () => {
    const renamed: Category = {
      ...ARCHIVED_CAFE,
      name: 'Cafe New',
      nameKey: 'cafe new',
      iconKey: 'bus',
      colorKey: 'teal',
    };
    const restored: Category = { ...renamed, isArchived: false, archivedAt: null };
    const updateCategory = jest.fn(
      (_input: UpdateCategoryServiceInput): Promise<ServiceResult<Category>> =>
        Promise.resolve(ok(renamed)),
    );
    const restoreCategory = jest.fn(
      (_id: string, _options?: CategoryWriteOptions): Promise<ServiceResult<Category>> =>
        Promise.resolve(ok(restored)),
    );
    const first = await renderEdit(ARCHIVED_CAFE, {
      siblings: [ARCHIVED_CAFE, FOOD],
      categories: { restoreCategory, updateCategory },
    });
    await waitForInputValue('Cafe');
    await fireEvent.changeText(screen.getByTestId('category-name-input'), 'Cafe New');
    await fireEvent.press(screen.getByTestId('category-icon-bus'));
    await fireEvent.press(screen.getByTestId('category-colour-teal'));
    await fireEvent.press(screen.getByTestId('category-restore-button'));
    await waitFor(() => {
      expect(updateCategory).toHaveBeenCalledWith({
        categoryId: ARCHIVED_CAFE.id,
        name: 'Cafe New',
        iconKey: 'bus',
        colorKey: 'teal',
        source: 'settings',
      });
    });
    await waitFor(() => {
      expect(restoreCategory).toHaveBeenCalledWith(ARCHIVED_CAFE.id, {
        source: 'settings',
        trigger: 'mutation',
      });
    });
    await waitFor(() => {
      expect(screen.getByText(en.categories.restoredToast)).toBeTruthy();
    });
    expect(mockDismissTo).toHaveBeenCalledWith('/settings/categories?kind=expense');
    await first.unmount();

    mockDismissTo.mockClear();
    const conflictRestore = jest.fn(
      (_id: string, _options?: CategoryWriteOptions): Promise<ServiceResult<Category>> =>
        Promise.resolve(err(validationError('name_in_use', { field: 'name' }))),
    );
    const conflictUpdate = jest.fn(
      (_input: UpdateCategoryServiceInput): Promise<ServiceResult<Category>> =>
        Promise.resolve(ok(ARCHIVED_CAFE)),
    );
    await renderEdit(ARCHIVED_CAFE, {
      siblings: [ARCHIVED_CAFE, FOOD],
      categories: { restoreCategory: conflictRestore, updateCategory: conflictUpdate },
    });
    await waitForInputValue('Cafe');
    await fireEvent.press(screen.getByTestId('category-restore-button'));
    await waitFor(() => {
      expect(screen.getByText(en.categories.nameInUse)).toBeTruthy();
    });
    expect(screen.queryByTestId('error-notice')).toBeNull();
    expect(screen.queryByText(en.categories.restoredToast)).toBeNull();
    expect(mockDismissTo).not.toHaveBeenCalled();
    expect(screen.getByTestId('category-name-input').props.value).toBe('Cafe');
  });

  it('keeps the form with ErrorNotice and Details when restore fails technically', async () => {
    const failure = makeAppFailure({
      code: IncidentCode.DB_WRITE_FAILED,
      operation: 'category.restore',
      summary: 'A database write or transaction failed.',
      incidentId: '77777777-7777-4777-8777-777777777777',
    });
    const restoreCategory = jest.fn(
      (_id: string, _options?: CategoryWriteOptions): Promise<ServiceResult<Category>> =>
        Promise.resolve(err(failure)),
    );
    await renderEdit(ARCHIVED_CAFE, {
      siblings: [ARCHIVED_CAFE, FOOD],
      categories: { restoreCategory },
    });
    await waitForInputValue('Cafe');
    await fireEvent.press(screen.getByTestId('category-restore-button'));
    await waitFor(() => {
      expect(screen.getByTestId('error-notice')).toBeTruthy();
    });
    expect(screen.getByText(/Code DB_WRITE_FAILED/)).toBeTruthy();
    expect(screen.queryByText(en.categories.restoredToast)).toBeNull();
    expect(mockDismissTo).not.toHaveBeenCalled();
    expect(screen.getByTestId('category-name-input').props.value).toBe('Cafe');
    await fireEvent.press(screen.getByTestId('error-notice-details'));
    await waitFor(() => {
      expect(screen.getByTestId('incident-sheet')).toBeTruthy();
    });
    expect(screen.getByText(failure.incidentId)).toBeTruthy();
  });

  it('hides Delete permanently and deleteNote when canDelete is false or references exist', async () => {
    const first = await renderEdit(CAFE, {
      siblings: [CAFE, FOOD],
      canDelete: false,
    });
    await waitForInputValue('Cafe');
    expect(screen.queryByTestId('category-delete-button')).toBeNull();
    expect(screen.queryByText(en.categories.editor.deleteNote)).toBeNull();
    await first.unmount();

    const second = await renderEdit(CAFE, {
      siblings: [CAFE, FOOD],
      counts: { entries: 0, budgetVersions: 1 },
    });
    await waitForInputValue('Cafe');
    expect(screen.queryByTestId('category-delete-button')).toBeNull();
    expect(screen.queryByText(en.categories.editor.deleteNote)).toBeNull();
    await second.unmount();

    const third = await renderEdit(CAFE, {
      siblings: [CAFE, FOOD],
      counts: { entries: 1, budgetVersions: 0 },
    });
    await waitForInputValue('Cafe');
    expect(screen.queryByTestId('category-delete-button')).toBeNull();
    expect(screen.queryByText(en.categories.editor.deleteNote)).toBeNull();
    await third.unmount();

    await renderEdit(CAFE, { siblings: [CAFE, FOOD] });
    await waitForInputValue('Cafe');
    expect(screen.getByTestId('category-delete-button')).toBeTruthy();
    expect(screen.getByText(en.categories.editor.deleteNote)).toBeTruthy();
  });

  it('confirms delete permanently with exact copy, cancels safely, and deletes with toast without mascot', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const deleteCategory = jest.fn(
      (
        _id: string,
        _options?: CategoryWriteOptions,
      ): Promise<ServiceResult<{ deletedId: string }>> =>
        Promise.resolve(ok({ deletedId: CAFE.id })),
    );
    await renderEdit(CAFE, {
      siblings: [CAFE, FOOD],
      categories: { deleteCategory },
    });
    await waitForInputValue('Cafe');

    await fireEvent.press(screen.getByTestId('category-delete-button'));
    expect(alertSpy).toHaveBeenCalledTimes(1);
    expect(alertSpy.mock.calls[0]?.[0]).toBe(categoryDeleteTitle(CAFE.name));
    expect(alertSpy.mock.calls[0]?.[0]).toBe('Delete Cafe permanently?');
    expect(alertSpy.mock.calls[0]?.[1]).toBe(en.categories.delete.body);
    const buttons = alertSpy.mock.calls[0]?.[2];
    expect(buttons?.map((button) => button.text)).toEqual([
      en.common.cancel,
      en.categories.delete.confirm,
    ]);
    expect(buttons?.[0]?.style).toBe('cancel');
    expect(buttons?.[1]?.style).toBe('destructive');
    await act(async () => {
      await pressAlertButton(buttons, en.common.cancel);
    });
    expect(deleteCategory).not.toHaveBeenCalled();
    expect(screen.getByTestId('category-edit-screen')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('category-delete-button'));
    const confirmButtons = alertSpy.mock.calls[1]?.[2];
    await act(async () => {
      await pressAlertButton(confirmButtons, en.categories.delete.confirm);
    });
    await waitFor(() => {
      expect(deleteCategory).toHaveBeenCalledWith(CAFE.id, {
        source: 'settings',
        trigger: 'mutation',
      });
    });
    await waitFor(() => {
      expect(screen.getByText(en.categories.deletedToast)).toBeTruthy();
    });
    expect(screen.queryByTestId('toast-mascot', { includeHiddenElements: true })).toBeNull();
    expect(mockDismissTo).toHaveBeenCalledWith('/settings/categories?kind=expense');
    expect(screen.queryByTestId('error-notice')).toBeNull();
  });

  it('handles delete technical failure with ErrorNotice and category_in_use as inline validation', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const failure = makeAppFailure({
      code: IncidentCode.DB_WRITE_FAILED,
      operation: 'category.delete',
      summary: 'A database write or transaction failed.',
      incidentId: '88888888-8888-4888-8888-888888888888',
    });
    const deleteCategory = jest.fn(
      (
        _id: string,
        _options?: CategoryWriteOptions,
      ): Promise<ServiceResult<{ deletedId: string }>> => Promise.resolve(err(failure)),
    );
    const first = await renderEdit(CAFE, {
      siblings: [CAFE, FOOD],
      categories: { deleteCategory },
    });
    await waitForInputValue('Cafe');
    await fireEvent.press(screen.getByTestId('category-delete-button'));
    const buttons = alertSpy.mock.calls[0]?.[2];
    await act(async () => {
      await pressAlertButton(buttons, en.categories.delete.confirm);
    });
    await waitFor(() => {
      expect(screen.getByTestId('error-notice')).toBeTruthy();
    });
    expect(screen.getByText(/Code DB_WRITE_FAILED/)).toBeTruthy();
    expect(screen.queryByText(en.categories.deletedToast)).toBeNull();
    expect(mockDismissTo).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('error-notice-details'));
    await waitFor(() => {
      expect(screen.getByTestId('incident-sheet')).toBeTruthy();
    });
    expect(screen.getByText(failure.incidentId)).toBeTruthy();
    await first.unmount();

    alertSpy.mockClear();
    mockDismissTo.mockClear();
    const inUseDelete = jest.fn(
      (
        _id: string,
        _options?: CategoryWriteOptions,
      ): Promise<ServiceResult<{ deletedId: string }>> =>
        Promise.resolve(err(validationError('category_in_use', { field: 'categoryId' }))),
    );
    await renderEdit(CAFE, {
      siblings: [CAFE, FOOD],
      categories: { deleteCategory: inUseDelete },
    });
    await waitForInputValue('Cafe');
    await fireEvent.press(screen.getByTestId('category-delete-button'));
    const raceButtons = alertSpy.mock.calls[0]?.[2];
    await act(async () => {
      await pressAlertButton(raceButtons, en.categories.delete.confirm);
    });
    await waitFor(() => {
      expect(screen.getByTestId('category-action-error')).toHaveTextContent(
        en.incident.unknownTitle,
      );
    });
    expect(screen.queryByTestId('error-notice')).toBeNull();
    expect(screen.queryByTestId('category-delete-button')).toBeNull();
    expect(screen.queryByText(en.categories.deletedToast)).toBeNull();
    expect(mockDismissTo).not.toHaveBeenCalled();
  });

  it('shows loading skeletons, ErrorState with retry, and not-found state for edit loads', async () => {
    const pending = new Promise<ServiceResult<Category | null>>(() => undefined);
    const loading = await renderWithProviders(<CategoryEditScreen categoryId={CAFE.id} />, {
      overrides: { categories: { getCategory: () => pending } },
    });
    expect(screen.getByTestId('category-edit-screen')).toBeTruthy();
    expect(screen.getByText(en.categories.editor.titleEdit)).toBeTruthy();
    expect(screen.getByTestId('category-edit-loading')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('category-edit-back-button'));
    expect(mockBack).toHaveBeenCalledTimes(1);
    await loading.unmount();
    mockBack.mockClear();

    const failure = makeAppFailure({
      code: IncidentCode.DB_QUERY_FAILED,
      operation: 'db.query',
      summary: 'A database read failed.',
      incidentId: '99999999-9999-4999-8999-999999999999',
    });
    const getCategory = jest
      .fn<Promise<ServiceResult<Category | null>>, [string, ReadCategoryOptions?]>()
      .mockResolvedValueOnce(err(failure))
      .mockResolvedValueOnce(ok(CAFE));
    await renderWithProviders(<CategoryEditScreen categoryId={CAFE.id} />, {
      overrides: {
        categories: {
          getCategory,
          canDelete: () => Promise.resolve(ok(true)),
          getReferenceCounts: () => Promise.resolve(ok({ entries: 0, budgetVersions: 0 })),
          listCategories: makeListCategories([CAFE, FOOD]),
        },
      },
    });
    await waitFor(() => {
      expect(screen.getByTestId('error-state')).toBeTruthy();
    });
    expect(screen.getByText(/Code DB_QUERY_FAILED/)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('error-notice-details'));
    await waitFor(() => {
      expect(screen.getByTestId('incident-sheet')).toBeTruthy();
    });
    expect(screen.getByText(failure.incidentId)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('incident-sheet-close'));
    await waitFor(() => {
      expect(screen.queryByTestId('incident-sheet')).toBeNull();
    });
    await fireEvent.press(screen.getByTestId('error-notice-retry'));
    await waitForInputValue('Cafe');
    expect(getCategory).toHaveBeenCalledTimes(2);

    const notFound = await renderWithProviders(<CategoryEditScreen categoryId="missing-id" />, {
      overrides: { categories: { getCategory: () => Promise.resolve(ok(null)) } },
    });
    await waitFor(() => {
      expect(screen.getByText(en.edit.notFound)).toBeTruthy();
    });
    expect(screen.queryByTestId('error-state')).toBeNull();
    expect(screen.queryByTestId('error-notice')).toBeNull();
    await fireEvent.press(screen.getByTestId('category-edit-not-found-back'));
    expect(mockBack).toHaveBeenCalledTimes(1);
    await notFound.unmount();
  });

  it('discards unsaved changes on back without confirmation', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const updateCategory = jest.fn(
      (_input: UpdateCategoryServiceInput): Promise<ServiceResult<Category>> =>
        Promise.resolve(ok(CAFE)),
    );
    await renderEdit(CAFE, { siblings: [CAFE, FOOD], categories: { updateCategory } });
    await waitForInputValue('Cafe');
    await fireEvent.changeText(screen.getByTestId('category-name-input'), 'Unsaved name');
    await fireEvent.press(screen.getByTestId('category-edit-back-button'));
    expect(mockBack).toHaveBeenCalledTimes(1);
    expect(alertSpy).not.toHaveBeenCalled();
    expect(updateCategory).not.toHaveBeenCalled();
    expect(mockDismissTo).not.toHaveBeenCalled();
  });
});

describe('SettingsScreen Categories row and category copy helpers', () => {
  beforeEach(() => {
    mockPush.mockClear();
    mockReplace.mockClear();
    mockNavigate.mockClear();
    mockBack.mockClear();
    mockDismissTo.mockClear();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('renders the Categories row with subtitle and navigates to /settings/categories', async () => {
    await renderWithProviders(<SettingsScreen />);
    expect(screen.getByTestId('settings-screen')).toBeTruthy();
    const row = screen.getByTestId('settings-categories-row');
    expect(row.props.accessibilityRole).toBe('button');
    expect(row.props.accessibilityLabel).toBe(en.settings.section.categories);
    expect(row.props.accessibilityHint).toBe(en.settings.categories.subtitle);
    expect(screen.getByText(en.settings.section.categories)).toBeTruthy();
    expect(screen.getByText(en.settings.categories.subtitle)).toBeTruthy();
    expect(screen.getByTestId('settings-about-version')).toBeTruthy();
    await fireEvent.press(row);
    expect(mockPush).toHaveBeenCalledWith('/settings/categories');
  });

  it('formats category copy with exact placeholders and all 30 icon labels', () => {
    expect(en.categories.restore).toBe('Restore');
    expect(categoryArchiveTitle('Cafe & Snacks')).toBe('Archive Cafe & Snacks?');
    expect(categoryDeleteTitle('Temp')).toBe('Delete Temp permanently?');
    expect(categoryLastActiveHelper('expense')).toBe('Keep at least one active expense category.');
    expect(categoryLastActiveHelper('income')).toBe('Keep at least one active income category.');
    expect(categoryRestoreA11yLabel('Cafe')).toBe('Restore Cafe');
    expect(categoryIconLabel('coffee')).toBe('Coffee');
    expect(categoryIconLabel('paw-print')).toBe('Pets');
    expect(formatArchivedLabel(2)).toBe('Archived (2)');
    for (const iconKey of ICON_KEYS) {
      expect(categoryIconLabel(iconKey).length).toBeGreaterThan(0);
    }
    expect(Object.keys(en.categories.iconLabels)).toHaveLength(30);
  });
});
