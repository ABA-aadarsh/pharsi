import * as mockReact from 'react';
import * as mockReactNative from 'react-native';
import { Alert, type AlertButton } from 'react-native';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { en } from '@/copy/en';
import { IncidentCode, validationError } from '@/domain/errors';
import { err, ok } from '@/domain/result';
import type { Category, CategoryKind } from '@/domain/categories';
import type { Entry } from '@/domain/entries';
import type { UpdateEntryOutcome } from '@/db/repositories/entries-repo';
import type {
  CreateEntryServiceInput,
  EntryService,
  EntryView,
  UpdateEntryServiceInput,
} from '@/services/entry-service';
import type { CategoryService } from '@/services/category-service';
import type { ServiceResult } from '@/services/results';
import { AddEntryScreen, EditEntryScreen } from '@/features/add-entry';
import { EntryForm, type CaptureDraft } from '@/features/add-entry/EntryForm';
import { createDeferred, makeAppFailure, renderWithProviders } from '../../helpers/ui';
import { localDate, makeCategory, makeEntry, minor } from '../../helpers/domain';

const mockPush = jest.fn();
const mockReplace = jest.fn();
const mockNavigate = jest.fn();
const mockBack = jest.fn();

jest.mock('expo-router', () => {
  const actual = jest.requireActual<Record<string, unknown>>('expo-router');
  return {
    ...actual,
    useRouter: () => ({
      push: mockPush,
      replace: mockReplace,
      navigate: mockNavigate,
      back: mockBack,
    }),
  };
});

function mockIsoLocalDate(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${String(date.getFullYear())}-${month}-${day}`;
}

jest.mock('@react-native-community/datetimepicker', () => {
  function MockDateTimePicker(props: {
    readonly value?: Date;
    readonly minimumDate?: Date;
    readonly maximumDate?: Date;
    readonly onValueChange?: (event: unknown, date: Date) => void;
    readonly onDismiss?: () => void;
  }) {
    return mockReact.createElement(
      mockReact.Fragment,
      null,
      mockReact.createElement(
        mockReactNative.Text,
        { testID: 'mock-date-min' },
        props.minimumDate ? mockIsoLocalDate(props.minimumDate) : '',
      ),
      mockReact.createElement(
        mockReactNative.Text,
        { testID: 'mock-date-max' },
        props.maximumDate ? mockIsoLocalDate(props.maximumDate) : '',
      ),
      mockReact.createElement(
        mockReactNative.Pressable,
        {
          testID: 'mock-date-set',
          onPress: () => {
            props.onValueChange?.(
              { nativeEvent: { timestamp: 0, utcOffset: 0 } },
              new Date(Date.UTC(2026, 11, 10, 12, 0, 0)),
            );
          },
        },
        mockReact.createElement(mockReactNative.Text, null, 'set'),
      ),
      mockReact.createElement(
        mockReactNative.Pressable,
        {
          testID: 'mock-date-future',
          onPress: () => {
            props.onValueChange?.(
              { nativeEvent: { timestamp: 0, utcOffset: 0 } },
              new Date(Date.UTC(2027, 0, 1, 12, 0, 0)),
            );
          },
        },
        mockReact.createElement(mockReactNative.Text, null, 'future'),
      ),
      mockReact.createElement(
        mockReactNative.Pressable,
        {
          testID: 'mock-date-too-early',
          onPress: () => {
            props.onValueChange?.(
              { nativeEvent: { timestamp: 0, utcOffset: 0 } },
              new Date(Date.UTC(1999, 11, 31, 12, 0, 0)),
            );
          },
        },
        mockReact.createElement(mockReactNative.Text, null, 'too early'),
      ),
      mockReact.createElement(
        mockReactNative.Pressable,
        {
          testID: 'mock-date-dismiss',
          onPress: () => {
            props.onDismiss?.();
          },
        },
        mockReact.createElement(mockReactNative.Text, null, 'dismiss'),
      ),
    );
  }
  return { __esModule: true, default: MockDateTimePicker };
});

const FOOD = makeCategory();
const TRANSPORT = makeCategory({
  id: 'preset_expense_transport',
  name: 'Transport',
  nameKey: 'transport',
  iconKey: 'bus',
  colorKey: 'sky',
  sortOrder: 2,
});
const GROCERIES = makeCategory({
  id: 'preset_expense_groceries',
  name: 'Groceries',
  nameKey: 'groceries',
  iconKey: 'shopping-basket',
  colorKey: 'green',
  sortOrder: 1,
});
const SALARY = makeCategory({
  id: 'preset_income_salary',
  kind: 'income',
  name: 'Salary',
  nameKey: 'salary',
  iconKey: 'briefcase',
  colorKey: 'blue',
  sortOrder: 0,
});
const OTHER_INCOME = makeCategory({
  id: 'preset_income_other',
  kind: 'income',
  name: 'Other',
  nameKey: 'other',
  iconKey: 'ellipsis',
  colorKey: 'slate',
  sortOrder: 5,
});

function categoriesForKind(kind: CategoryKind): Category[] {
  return kind === 'income' ? [SALARY, OTHER_INCOME] : [FOOD, TRANSPORT, GROCERIES];
}

function defaultListRecent() {
  return jest.fn((kind: CategoryKind): Promise<ServiceResult<Category[]>> =>
    Promise.resolve(ok(categoriesForKind(kind))),
  );
}

async function pressKeypad(keys: readonly string[]): Promise<void> {
  for (const key of keys) {
    await fireEvent.press(screen.getByTestId(`keypad-key-${key}`));
  }
}

async function waitForChip(category: Category): Promise<void> {
  await waitFor(() => {
    expect(screen.getByTestId(`category-chip-${category.id}`)).toBeTruthy();
  });
}

function renderAdd(
  options: {
    readonly kind?: 'expense' | 'income';
    readonly entries?: Partial<EntryService>;
    readonly categories?: Partial<CategoryService>;
  } = {},
) {
  const listRecent = defaultListRecent();
  return renderWithProviders(
    <AddEntryScreen {...(options.kind !== undefined ? { initialKind: options.kind } : {})} />,
    {
      overrides: {
        entries: options.entries ?? {},
        categories: { listRecent, ...(options.categories ?? {}) },
      },
    },
  );
}

async function renderEdit(
  entryView: EntryView,
  options: {
    readonly entries?: Partial<EntryService>;
    readonly categories?: Partial<CategoryService>;
  } = {},
) {
  const listRecent = jest.fn((kind: CategoryKind): Promise<ServiceResult<Category[]>> =>
    Promise.resolve(ok(categoriesForKind(kind))),
  );
  const getEntry = jest.fn((_id: string): Promise<ServiceResult<EntryView | null>> =>
    Promise.resolve(ok(entryView)),
  );
  const view = await renderWithProviders(<EditEntryScreen entryId={entryView.entry.id} />, {
    overrides: {
      entries: { getEntry, ...(options.entries ?? {}) },
      categories: { listRecent, ...(options.categories ?? {}) },
    },
  });
  return { listRecent, getEntry, ...view };
}

async function pressAlertButton(
  buttons: readonly AlertButton[] | undefined,
  label: string,
): Promise<void> {
  const button = buttons?.find((candidate) => candidate.text === label);
  if (button === undefined || button.onPress === undefined) return;
  const onPress = button.onPress;
  if (typeof onPress !== 'function') return;
  const result: unknown = (onPress as () => unknown)();
  await Promise.resolve(result);
}

const CAPTURE_DRAFT: CaptureDraft = {
  amountMinor: 125000,
  kind: 'expense',
  occurredOn: localDate('2026-12-17'),
  sourceAppLabel: 'Pharsi Test Bank',
};

async function renderCaptureForm(
  draft: CaptureDraft,
  options: {
    readonly entries?: Partial<EntryService>;
    readonly categories?: Partial<CategoryService>;
    readonly onSaved?: () => void;
  } = {},
) {
  const listRecent = defaultListRecent();
  const view = await renderWithProviders(
    <EntryForm
      mode="capture"
      captureDraft={draft}
      {...(options.onSaved !== undefined ? { onSaved: options.onSaved } : {})}
    />,
    {
      overrides: {
        entries: options.entries ?? {},
        categories: { listRecent, ...(options.categories ?? {}) },
      },
    },
  );
  return { listRecent, ...view };
}

async function waitForEditForm(title: string): Promise<void> {
  await waitFor(() => {
    expect(screen.getByText(title)).toBeTruthy();
  });
}

describe('AddEntryScreen', () => {
  beforeEach(() => {
    mockPush.mockClear();
    mockReplace.mockClear();
    mockNavigate.mockClear();
    mockBack.mockClear();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('starts in Expense with Rs 0, disabled Save, keypad, and amount-first input', async () => {
    const createEntry = jest.fn((_input: CreateEntryServiceInput): Promise<ServiceResult<Entry>> =>
      Promise.resolve(ok(makeEntry({ amountMinor: minor(12550) }))),
    );
    await renderAdd({ entries: { createEntry } });
    await waitForChip(FOOD);

    expect(screen.getByText(en.add.title.newExpense)).toBeTruthy();
    expect(screen.getByTestId('add-amount-display')).toHaveTextContent('Rs\u00a00');
    expect(screen.getByTestId('entry-save-button').props.accessibilityState).toMatchObject({
      disabled: true,
      busy: false,
    });
    expect(screen.getByTestId('keypad-key-1')).toBeTruthy();
    expect(screen.getByTestId('keypad-key-decimal')).toBeTruthy();
    expect(screen.getByTestId('keypad-key-backspace')).toBeTruthy();
    expect(screen.queryByText(en.add.chooseCategory)).toBeNull();

    await pressKeypad(['1', '2', '5', 'decimal', '5']);
    expect(screen.getByTestId('add-amount-display')).toHaveTextContent('Rs\u00a0125.5');
    expect(screen.getByText(en.add.chooseCategory)).toBeTruthy();
    expect(screen.getByTestId('entry-save-button').props.accessibilityState).toMatchObject({
      disabled: true,
    });

    await fireEvent.press(screen.getByTestId(`category-chip-${FOOD.id}`));
    expect(screen.queryByText(en.add.chooseCategory)).toBeNull();
    expect(screen.getByTestId(`category-chip-${FOOD.id}`).props.accessibilityState).toMatchObject({
      selected: true,
    });
    expect(screen.getByText(en.add.saveExpense)).toBeTruthy();
    expect(screen.getByTestId('entry-save-button').props.accessibilityState).toMatchObject({
      disabled: false,
    });

    await fireEvent.press(screen.getByTestId('entry-save-button'));
    await waitFor(() => {
      expect(createEntry).toHaveBeenCalledTimes(1);
    });
    expect(createEntry).toHaveBeenCalledWith({
      kind: 'expense',
      amountMinor: 12550,
      categoryId: FOOD.id,
      note: null,
      occurredOn: '2026-12-17',
      source: 'add',
    });
    await waitFor(() => {
      expect(screen.getByText(en.entry.expenseSavedToast)).toBeTruthy();
    });
    expect(screen.getByTestId('toast-mascot', { includeHiddenElements: true })).toBeTruthy();
    expect(mockBack).toHaveBeenCalledTimes(1);
  });

  it('switches kind, updates title and Save label, clears category, and loads income chips', async () => {
    const listRecent = defaultListRecent();
    await renderWithProviders(<AddEntryScreen />, {
      overrides: { categories: { listRecent } },
    });
    await waitForChip(FOOD);
    await pressKeypad(['1', '0', '0']);
    await fireEvent.press(screen.getByTestId(`category-chip-${FOOD.id}`));
    expect(screen.getByTestId(`category-chip-${FOOD.id}`).props.accessibilityState).toMatchObject({
      selected: true,
    });

    await fireEvent.press(screen.getByTestId('entry-kind-income'));
    expect(screen.getByText(en.add.title.newIncome)).toBeTruthy();
    expect(screen.getByText(en.add.saveIncome)).toBeTruthy();
    expect(screen.getByTestId('entry-kind-income').props.accessibilityState).toMatchObject({
      selected: true,
    });
    await waitForChip(SALARY);
    expect(screen.queryByTestId(`category-chip-${FOOD.id}`)).toBeNull();
    expect(screen.getByText(en.add.chooseCategory)).toBeTruthy();
    expect(screen.getByTestId('entry-save-button').props.accessibilityState).toMatchObject({
      disabled: true,
    });
    expect(listRecent).toHaveBeenCalledWith('income', {
      source: 'add',
      trigger: 'screen_load',
    });

    await fireEvent.press(screen.getByTestId(`category-chip-${SALARY.id}`));
    expect(screen.getByTestId('entry-save-button').props.accessibilityState).toMatchObject({
      disabled: false,
    });
    await fireEvent.press(screen.getByTestId('entry-kind-expense'));
    expect(screen.getByText(en.add.title.newExpense)).toBeTruthy();
    expect(screen.getByText(en.add.saveExpense)).toBeTruthy();
    await waitForChip(FOOD);
    expect(screen.queryByTestId(`category-chip-${SALARY.id}`)).toBeNull();
    expect(screen.getByText(en.add.chooseCategory)).toBeTruthy();
  });

  it('opens Income directly when initialKind is income and renders recent category order', async () => {
    const listRecent = jest.fn((_kind: CategoryKind): Promise<ServiceResult<Category[]>> =>
      Promise.resolve(ok([TRANSPORT, FOOD, GROCERIES])),
    );
    const view = await renderWithProviders(<AddEntryScreen initialKind="income" />, {
      overrides: { categories: { listRecent } },
    });
    await waitFor(() => {
      expect(screen.getByTestId(`category-chip-${TRANSPORT.id}`)).toBeTruthy();
    });
    expect(screen.getByText(en.add.title.newIncome)).toBeTruthy();
    expect(screen.getByText(en.add.saveIncome)).toBeTruthy();
    const chipIDs = screen
      .getAllByTestId(/^category-chip-/)
      .map((node) => String(node.props.testID));
    expect(chipIDs).toEqual([
      `category-chip-${TRANSPORT.id}`,
      `category-chip-${FOOD.id}`,
      `category-chip-${GROCERIES.id}`,
    ]);
    await view.unmount();

    const income = await renderAdd({ kind: 'income' });
    await waitForChip(SALARY);
    expect(screen.getByText(en.add.title.newIncome)).toBeTruthy();
    await income.unmount();
  });

  it('supports date chips, native picker limits, dismissal, and custom date save', async () => {
    const createEntry = jest.fn((_input: CreateEntryServiceInput): Promise<ServiceResult<Entry>> =>
      Promise.resolve(ok(makeEntry({ occurredOn: localDate('2026-12-10') }))),
    );
    await renderAdd({ entries: { createEntry } });
    await waitForChip(FOOD);

    expect(screen.getByTestId('entry-date-today').props.accessibilityState).toMatchObject({
      selected: true,
    });
    expect(screen.getByTestId('entry-date-yesterday').props.accessibilityState).toMatchObject({
      selected: false,
    });
    expect(screen.getByTestId('entry-date-pick').props.accessibilityState).toMatchObject({
      selected: false,
    });
    expect(screen.getByText(en.add.datePick)).toBeTruthy();

    await fireEvent.press(screen.getByTestId('entry-date-yesterday'));
    expect(screen.getByTestId('entry-date-yesterday').props.accessibilityState).toMatchObject({
      selected: true,
    });
    expect(screen.getByTestId('entry-date-today').props.accessibilityState).toMatchObject({
      selected: false,
    });

    await fireEvent.press(screen.getByTestId('entry-date-pick'));
    expect(screen.getByTestId('mock-date-min')).toHaveTextContent('2000-01-01');
    expect(screen.getByTestId('mock-date-max')).toHaveTextContent('2026-12-17');
    await fireEvent.press(screen.getByTestId('mock-date-dismiss'));
    expect(screen.queryByTestId('mock-date-set')).toBeNull();
    expect(screen.getByTestId('entry-date-yesterday').props.accessibilityState).toMatchObject({
      selected: true,
    });

    await fireEvent.press(screen.getByTestId('entry-date-pick'));
    await fireEvent.press(screen.getByTestId('mock-date-future'));
    expect(screen.queryByTestId('mock-date-set')).toBeNull();
    expect(screen.getByTestId('entry-date-yesterday').props.accessibilityState).toMatchObject({
      selected: true,
    });
    expect(screen.getByText(en.add.datePick)).toBeTruthy();

    await fireEvent.press(screen.getByTestId('entry-date-pick'));
    await fireEvent.press(screen.getByTestId('mock-date-too-early'));
    expect(screen.queryByTestId('mock-date-set')).toBeNull();
    expect(screen.getByTestId('entry-date-yesterday').props.accessibilityState).toMatchObject({
      selected: true,
    });

    await fireEvent.press(screen.getByTestId('entry-date-pick'));
    await fireEvent.press(screen.getByTestId('mock-date-set'));
    expect(screen.queryByTestId('mock-date-set')).toBeNull();
    expect(screen.getByText('10 Dec 2026')).toBeTruthy();
    expect(screen.getByTestId('entry-date-pick').props.accessibilityState).toMatchObject({
      selected: true,
    });

    await pressKeypad(['2', '5', '0']);
    await fireEvent.press(screen.getByTestId(`category-chip-${FOOD.id}`));
    await fireEvent.press(screen.getByTestId('entry-save-button'));
    await waitFor(() => {
      expect(createEntry).toHaveBeenCalledTimes(1);
    });
    expect(createEntry.mock.calls[0]?.[0]).toMatchObject({ occurredOn: '2026-12-10' });
  });

  it('resolves Yesterday and Today against the local date at Save time', async () => {
    const createEntry = jest.fn((_input: CreateEntryServiceInput): Promise<ServiceResult<Entry>> =>
      Promise.resolve(ok(makeEntry())),
    );
    const first = await renderAdd({ entries: { createEntry } });
    await waitForChip(FOOD);
    await pressKeypad(['5', '0']);
    await fireEvent.press(screen.getByTestId(`category-chip-${FOOD.id}`));
    await fireEvent.press(screen.getByTestId('entry-date-yesterday'));
    await fireEvent.press(screen.getByTestId('entry-save-button'));
    await waitFor(() => {
      expect(createEntry).toHaveBeenCalledTimes(1);
    });
    expect(createEntry.mock.calls[0]?.[0]).toMatchObject({ occurredOn: '2026-12-16' });
    await first.unmount();

    const second = await renderAdd({ entries: { createEntry } });
    await waitForChip(FOOD);
    await pressKeypad(['5', '0']);
    await fireEvent.press(screen.getByTestId(`category-chip-${FOOD.id}`));
    await fireEvent.press(screen.getByTestId('entry-save-button'));
    await waitFor(() => {
      expect(createEntry).toHaveBeenCalledTimes(2);
    });
    expect(createEntry.mock.calls[1]?.[0]).toMatchObject({ occurredOn: '2026-12-17' });
    await second.unmount();
  });

  it('hides the keypad while the note is focused and restores it on blur', async () => {
    await renderAdd();
    await waitForChip(FOOD);
    const input = screen.getByTestId('entry-note-input');
    expect(input.props.placeholder).toBe(en.add.notePlaceholder);
    expect(input.props.maxLength).toBe(200);
    expect(input.props.accessibilityLabel).toBe(en.add.noteA11y);
    expect(screen.getByTestId('keypad-key-1')).toBeTruthy();

    await fireEvent(input, 'focus');
    expect(screen.queryByTestId('keypad-key-1')).toBeNull();
    await fireEvent.changeText(input, 'Lunch with team');
    expect(screen.getByTestId('entry-note-input').props.value).toBe('Lunch with team');

    await fireEvent(input, 'blur');
    expect(screen.getByTestId('keypad-key-1')).toBeTruthy();
  });

  it('shows inline validation without incident, toast, or closing the form', async () => {
    const createEntry = jest.fn((_input: CreateEntryServiceInput): Promise<ServiceResult<Entry>> =>
      Promise.resolve(err(validationError('category_archived', { field: 'categoryId' }))),
    );
    await renderAdd({ entries: { createEntry } });
    await waitForChip(FOOD);
    await pressKeypad(['2', '5', '0']);
    await fireEvent.press(screen.getByTestId(`category-chip-${FOOD.id}`));
    await fireEvent.press(screen.getByTestId('entry-save-button'));
    await waitFor(() => {
      expect(screen.getByTestId('entry-inline-error')).toHaveTextContent(en.add.chooseCategory);
    });
    expect(screen.queryByTestId('error-notice')).toBeNull();
    expect(screen.queryByTestId('toast')).toBeNull();
    expect(mockBack).not.toHaveBeenCalled();
    expect(screen.getByTestId('add-amount-display')).toHaveTextContent('Rs\u00a0250');
    expect(screen.getByTestId(`category-chip-${FOOD.id}`).props.accessibilityState).toMatchObject({
      selected: true,
    });
  });

  it('shows Saving while in flight and keeps input with ErrorNotice and Details on failure', async () => {
    const deferred = createDeferred<ServiceResult<Entry>>();
    const createEntry = jest.fn(
      (_input: CreateEntryServiceInput): Promise<ServiceResult<Entry>> => deferred.promise,
    );
    await renderAdd({ entries: { createEntry } });
    await waitForChip(FOOD);
    await pressKeypad(['2', '5', '0']);
    await fireEvent.press(screen.getByTestId(`category-chip-${FOOD.id}`));
    await fireEvent.changeText(screen.getByTestId('entry-note-input'), 'Lunch');

    await fireEvent.press(screen.getByTestId('entry-save-button'));
    expect(screen.getByText(en.common.saving)).toBeTruthy();
    const saveButton = screen.getByTestId('entry-save-button');
    expect(saveButton.props.accessibilityState).toMatchObject({ busy: true, disabled: true });
    await fireEvent.press(saveButton);
    expect(createEntry).toHaveBeenCalledTimes(1);

    const failure = makeAppFailure({
      code: IncidentCode.DB_WRITE_FAILED,
      operation: 'entry.create',
      summary: 'A database write or transaction failed.',
      incidentId: '55555555-5555-4555-8555-555555555555',
    });
    deferred.resolve(err(failure));
    await waitFor(() => {
      expect(screen.getByTestId('error-notice')).toBeTruthy();
    });
    expect(screen.getByText("Couldn't save that change")).toBeTruthy();
    expect(screen.getByText(/Code DB_WRITE_FAILED/)).toBeTruthy();
    expect(screen.getByTestId('add-amount-display')).toHaveTextContent('Rs\u00a0250');
    expect(screen.getByTestId('entry-note-input').props.value).toBe('Lunch');
    expect(screen.getByTestId(`category-chip-${FOOD.id}`).props.accessibilityState).toMatchObject({
      selected: true,
    });
    expect(screen.queryByTestId('toast')).toBeNull();
    expect(mockBack).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByTestId('error-notice-details'));
    await waitFor(() => {
      expect(screen.getByTestId('incident-sheet')).toBeTruthy();
    });
    expect(screen.getByText(failure.incidentId)).toBeTruthy();
  });

  it('shows a categories load ErrorNotice with Details and retry', async () => {
    const failure = makeAppFailure({
      code: IncidentCode.DB_QUERY_FAILED,
      operation: 'db.query',
      summary: 'A database read failed.',
      incidentId: '99999999-9999-4999-8999-999999999999',
    });
    const listRecent = jest
      .fn<Promise<ServiceResult<Category[]>>, [CategoryKind]>()
      .mockResolvedValueOnce(err(failure))
      .mockResolvedValueOnce(ok([FOOD]));
    await renderWithProviders(<AddEntryScreen />, {
      overrides: { categories: { listRecent } },
    });
    await waitFor(() => {
      expect(screen.getByTestId('entry-categories-error')).toBeTruthy();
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
    await fireEvent.press(screen.getByTestId('entry-categories-error-retry'));
    await waitFor(() => {
      expect(screen.getByTestId(`category-chip-${FOOD.id}`)).toBeTruthy();
    });
    expect(listRecent).toHaveBeenCalledTimes(2);
  });

  it('shows the income saved toast with mascot on income save', async () => {
    const createEntry = jest.fn((_input: CreateEntryServiceInput): Promise<ServiceResult<Entry>> =>
      Promise.resolve(ok(makeEntry({ kind: 'income', categoryId: SALARY.id }))),
    );
    await renderAdd({ kind: 'income', entries: { createEntry } });
    await waitForChip(SALARY);
    await pressKeypad(['2', '0', '0', '0']);
    await fireEvent.press(screen.getByTestId(`category-chip-${SALARY.id}`));
    await fireEvent.press(screen.getByTestId('entry-save-button'));
    await waitFor(() => {
      expect(screen.getByText(en.entry.incomeSavedToast)).toBeTruthy();
    });
    expect(createEntry).toHaveBeenCalledWith({
      kind: 'income',
      amountMinor: 200000,
      categoryId: SALARY.id,
      note: null,
      occurredOn: '2026-12-17',
      source: 'add',
    });
    expect(screen.getByTestId('toast-mascot', { includeHiddenElements: true })).toBeTruthy();
  });
});

describe('EntryForm capture mode', () => {
  beforeEach(() => {
    mockPush.mockClear();
    mockReplace.mockClear();
    mockNavigate.mockClear();
    mockBack.mockClear();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('prefills amount, kind labels, caption, and empty category; saves with source capture and onSaved', async () => {
    const onSaved = jest.fn();
    const createEntry = jest.fn((_input: CreateEntryServiceInput): Promise<ServiceResult<Entry>> =>
      Promise.resolve(ok(makeEntry())),
    );
    const { listRecent } = await renderCaptureForm(CAPTURE_DRAFT, {
      entries: { createEntry },
      onSaved,
    });
    await waitForChip(FOOD);

    expect(screen.getByText(en.add.title.newExpense)).toBeTruthy();
    expect(screen.getByText(en.add.saveExpense)).toBeTruthy();
    expect(screen.getByTestId('add-amount-display')).toHaveTextContent('Rs\u00a01,250');
    expect(screen.getByTestId('entry-capture-source')).toHaveTextContent(
      'From Pharsi Test Bank notification',
    );
    expect(screen.queryByTestId('add-delete-button')).toBeNull();
    expect(screen.getByTestId('entry-note-input').props.value).toBe('');
    expect(screen.getByText(en.add.chooseCategory)).toBeTruthy();
    expect(screen.getByTestId(`category-chip-${FOOD.id}`).props.accessibilityState).toMatchObject({
      selected: false,
    });
    expect(screen.getByTestId('entry-save-button').props.accessibilityState).toMatchObject({
      disabled: true,
    });
    expect(listRecent).toHaveBeenCalledWith('expense', {
      source: 'capture',
      trigger: 'screen_load',
    });

    await fireEvent.press(screen.getByTestId(`category-chip-${FOOD.id}`));
    expect(screen.queryByText(en.add.chooseCategory)).toBeNull();
    expect(screen.getByTestId('entry-save-button').props.accessibilityState).toMatchObject({
      disabled: false,
    });
    await fireEvent.press(screen.getByTestId('entry-save-button'));
    await waitFor(() => {
      expect(createEntry).toHaveBeenCalledTimes(1);
    });
    expect(createEntry).toHaveBeenCalledWith({
      kind: 'expense',
      amountMinor: 125000,
      categoryId: FOOD.id,
      note: null,
      occurredOn: '2026-12-17',
      source: 'capture',
    });
    await waitFor(() => {
      expect(screen.getByText(en.entry.expenseSavedToast)).toBeTruthy();
    });
    expect(screen.getByTestId('toast-mascot', { includeHiddenElements: true })).toBeTruthy();
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(mockBack).not.toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('uses Add income labels and the income saved toast for an income draft', async () => {
    const onSaved = jest.fn();
    const createEntry = jest.fn((_input: CreateEntryServiceInput): Promise<ServiceResult<Entry>> =>
      Promise.resolve(ok(makeEntry({ kind: 'income', categoryId: SALARY.id }))),
    );
    const { listRecent } = await renderCaptureForm(
      {
        ...CAPTURE_DRAFT,
        kind: 'income',
        amountMinor: 250050,
        sourceAppLabel: 'Wage Wallet',
      },
      { entries: { createEntry }, onSaved },
    );
    await waitForChip(SALARY);

    expect(screen.getByText(en.add.title.newIncome)).toBeTruthy();
    expect(screen.getByText(en.add.saveIncome)).toBeTruthy();
    expect(screen.getByTestId('add-amount-display')).toHaveTextContent('Rs\u00a02,500.50');
    expect(screen.getByTestId('entry-capture-source')).toHaveTextContent(
      'From Wage Wallet notification',
    );
    expect(screen.getByTestId('entry-kind-income').props.accessibilityState).toMatchObject({
      selected: true,
    });
    expect(screen.queryByTestId('add-delete-button')).toBeNull();
    expect(listRecent).toHaveBeenCalledWith('income', {
      source: 'capture',
      trigger: 'screen_load',
    });

    await fireEvent.press(screen.getByTestId(`category-chip-${SALARY.id}`));
    await fireEvent.press(screen.getByTestId('entry-save-button'));
    await waitFor(() => {
      expect(createEntry).toHaveBeenCalledWith({
        kind: 'income',
        amountMinor: 250050,
        categoryId: SALARY.id,
        note: null,
        occurredOn: '2026-12-17',
        source: 'capture',
      });
    });
    await waitFor(() => {
      expect(screen.getByText(en.entry.incomeSavedToast)).toBeTruthy();
    });
    expect(screen.getByTestId('toast-mascot', { includeHiddenElements: true })).toBeTruthy();
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(mockBack).not.toHaveBeenCalled();
  });

  it('reflects draft occurredOn in Yesterday or custom date chips and saves that date', async () => {
    const yesterdayView = await renderCaptureForm({
      ...CAPTURE_DRAFT,
      occurredOn: localDate('2026-12-16'),
    });
    await waitForChip(FOOD);
    expect(screen.getByTestId('entry-date-yesterday').props.accessibilityState).toMatchObject({
      selected: true,
    });
    expect(screen.getByTestId('entry-date-today').props.accessibilityState).toMatchObject({
      selected: false,
    });
    expect(screen.getByTestId('entry-date-pick').props.accessibilityState).toMatchObject({
      selected: false,
    });
    await yesterdayView.unmount();

    const onSaved = jest.fn();
    const createEntry = jest.fn((_input: CreateEntryServiceInput): Promise<ServiceResult<Entry>> =>
      Promise.resolve(ok(makeEntry({ occurredOn: localDate('2026-12-10') }))),
    );
    await renderCaptureForm(
      { ...CAPTURE_DRAFT, occurredOn: localDate('2026-12-10') },
      { entries: { createEntry }, onSaved },
    );
    await waitForChip(FOOD);
    expect(screen.getByText('10 Dec 2026')).toBeTruthy();
    expect(screen.getByTestId('entry-date-pick').props.accessibilityState).toMatchObject({
      selected: true,
    });
    expect(screen.getByTestId('entry-date-today').props.accessibilityState).toMatchObject({
      selected: false,
    });
    expect(screen.getByTestId('entry-date-yesterday').props.accessibilityState).toMatchObject({
      selected: false,
    });

    await fireEvent.press(screen.getByTestId(`category-chip-${FOOD.id}`));
    await fireEvent.press(screen.getByTestId('entry-save-button'));
    await waitFor(() => {
      expect(createEntry).toHaveBeenCalledWith(
        expect.objectContaining({ occurredOn: '2026-12-10', source: 'capture' }),
      );
    });
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it('replaces to Today on close without saving, toast, or delete', async () => {
    const onSaved = jest.fn();
    const createEntry = jest.fn((_input: CreateEntryServiceInput): Promise<ServiceResult<Entry>> =>
      Promise.resolve(ok(makeEntry())),
    );
    await renderCaptureForm(CAPTURE_DRAFT, { entries: { createEntry }, onSaved });
    await waitForChip(FOOD);

    expect(screen.queryByTestId('add-delete-button')).toBeNull();
    await fireEvent.press(screen.getByTestId('add-close-button'));
    expect(mockReplace).toHaveBeenCalledWith('/today');
    expect(mockBack).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
    expect(createEntry).not.toHaveBeenCalled();
    expect(screen.queryByTestId('toast')).toBeNull();
    expect(screen.queryByTestId('error-notice')).toBeNull();
  });

  it('defaults onSaved to router.back() when capture mode saves without a callback', async () => {
    const createEntry = jest.fn((_input: CreateEntryServiceInput): Promise<ServiceResult<Entry>> =>
      Promise.resolve(ok(makeEntry())),
    );
    await renderCaptureForm(CAPTURE_DRAFT, { entries: { createEntry } });
    await waitForChip(FOOD);
    await fireEvent.press(screen.getByTestId(`category-chip-${FOOD.id}`));
    await fireEvent.press(screen.getByTestId('entry-save-button'));
    await waitFor(() => {
      expect(createEntry).toHaveBeenCalledTimes(1);
    });
    await waitFor(() => {
      expect(mockBack).toHaveBeenCalledTimes(1);
    });
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('shows the capture source caption only in capture mode', async () => {
    const captureView = await renderCaptureForm(CAPTURE_DRAFT);
    await waitForChip(FOOD);
    expect(screen.getByTestId('entry-capture-source')).toBeTruthy();
    await captureView.unmount();

    const addView = await renderAdd();
    await waitForChip(FOOD);
    expect(screen.queryByTestId('entry-capture-source')).toBeNull();
    await addView.unmount();

    const editView = await renderEdit({ entry: makeEntry(), category: FOOD });
    await waitForEditForm(en.add.title.editExpense);
    expect(screen.queryByTestId('entry-capture-source')).toBeNull();
    await editView.unmount();
  });
});

describe('EditEntryScreen', () => {
  beforeEach(() => {
    mockPush.mockClear();
    mockReplace.mockClear();
    mockNavigate.mockClear();
    mockBack.mockClear();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('prefills the form and closes silently for a no-op save', async () => {
    const entry = makeEntry({ amountMinor: minor(25000), note: 'Lunch' });
    const entryView: EntryView = { entry, category: FOOD };
    const updateEntry = jest.fn(
      (_input: UpdateEntryServiceInput): Promise<ServiceResult<UpdateEntryOutcome>> =>
        Promise.resolve(ok({ entry, changed: false })),
    );
    await renderEdit(entryView, { entries: { updateEntry } });
    await waitForEditForm(en.add.title.editExpense);

    expect(screen.getByTestId('add-amount-display')).toHaveTextContent('Rs\u00a0250');
    expect(screen.getByTestId('entry-note-input').props.value).toBe('Lunch');
    expect(screen.getByTestId(`category-chip-${FOOD.id}`).props.accessibilityState).toMatchObject({
      selected: true,
    });
    expect(screen.getByTestId('entry-date-today').props.accessibilityState).toMatchObject({
      selected: true,
    });
    expect(screen.getByText(en.add.saveChanges)).toBeTruthy();
    expect(screen.getByTestId('add-delete-button')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('entry-save-button'));
    await waitFor(() => {
      expect(updateEntry).toHaveBeenCalledTimes(1);
    });
    expect(updateEntry).toHaveBeenCalledWith({
      id: entry.id,
      kind: 'expense',
      amountMinor: 25000,
      categoryId: FOOD.id,
      note: 'Lunch',
      occurredOn: '2026-12-17',
      source: 'edit',
    });
    expect(mockBack).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('toast')).toBeNull();
    expect(screen.queryByText(en.entry.changesSavedToast)).toBeNull();
  });

  it('saves changed edits with the changes toast and pre-fills custom dates', async () => {
    const entry = makeEntry({
      amountMinor: minor(25000),
      note: 'Lunch',
      occurredOn: localDate('2026-12-10'),
    });
    const updated = { ...entry, amountMinor: minor(25500), note: 'Lunch updated' };
    const entryView: EntryView = { entry, category: FOOD };
    const updateEntry = jest.fn(
      (_input: UpdateEntryServiceInput): Promise<ServiceResult<UpdateEntryOutcome>> =>
        Promise.resolve(ok({ entry: updated, changed: true })),
    );
    await renderEdit(entryView, { entries: { updateEntry } });
    await waitForEditForm(en.add.title.editExpense);

    expect(screen.getByText('10 Dec 2026')).toBeTruthy();
    expect(screen.getByTestId('entry-date-pick').props.accessibilityState).toMatchObject({
      selected: true,
    });
    expect(screen.getByTestId('entry-date-today').props.accessibilityState).toMatchObject({
      selected: false,
    });

    await pressKeypad(['backspace', '5']);
    await fireEvent.changeText(screen.getByTestId('entry-note-input'), 'Lunch updated');
    await fireEvent.press(screen.getByTestId('entry-save-button'));
    await waitFor(() => {
      expect(updateEntry).toHaveBeenCalledTimes(1);
    });
    expect(updateEntry).toHaveBeenCalledWith({
      id: entry.id,
      kind: 'expense',
      amountMinor: 25500,
      categoryId: FOOD.id,
      note: 'Lunch updated',
      occurredOn: '2026-12-10',
      source: 'edit',
    });
    await waitFor(() => {
      expect(screen.getByText(en.entry.changesSavedToast)).toBeTruthy();
    });
    expect(screen.getByTestId('toast-mascot', { includeHiddenElements: true })).toBeTruthy();
    expect(mockBack).toHaveBeenCalledTimes(1);
  });

  it('shows an archived category first as selected with Archived caption and keeps it valid', async () => {
    const archivedFood = makeCategory({
      isArchived: true,
      archivedAt: '2026-12-15T00:00:00.000Z',
      updatedAt: '2026-12-15T00:00:00.000Z',
    });
    const entry = makeEntry({ amountMinor: minor(25000), categoryId: archivedFood.id });
    const entryView: EntryView = { entry, category: archivedFood };
    const updateEntry = jest.fn(
      (_input: UpdateEntryServiceInput): Promise<ServiceResult<UpdateEntryOutcome>> =>
        Promise.resolve(ok({ entry, changed: false })),
    );
    const listRecent = jest.fn((_kind: CategoryKind): Promise<ServiceResult<Category[]>> =>
      Promise.resolve(ok([TRANSPORT, GROCERIES])),
    );
    await renderWithProviders(<EditEntryScreen entryId={entry.id} />, {
      overrides: {
        entries: {
          getEntry: () => Promise.resolve(ok(entryView)),
          updateEntry,
        },
        categories: { listRecent },
      },
    });
    await waitForEditForm(en.add.title.editExpense);
    await waitFor(() => {
      expect(screen.getByTestId(`category-chip-${TRANSPORT.id}`)).toBeTruthy();
    });

    expect(screen.getByText(en.add.archivedTag)).toBeTruthy();
    const chipIDs = screen
      .getAllByTestId(/^category-chip-/)
      .map((node) => String(node.props.testID));
    expect(chipIDs).toEqual([
      `category-chip-${archivedFood.id}`,
      `category-chip-${TRANSPORT.id}`,
      `category-chip-${GROCERIES.id}`,
    ]);
    expect(
      screen.getByTestId(`category-chip-${archivedFood.id}`).props.accessibilityState,
    ).toMatchObject({ selected: true });
    expect(screen.queryByText(en.add.chooseCategory)).toBeNull();
    expect(screen.getByTestId('entry-save-button').props.accessibilityState).toMatchObject({
      disabled: false,
    });

    await fireEvent.press(screen.getByTestId('entry-save-button'));
    await waitFor(() => {
      expect(updateEntry).toHaveBeenCalledWith(
        expect.objectContaining({ categoryId: archivedFood.id, kind: 'expense' }),
      );
    });
  });

  it('clears an archived category when switching kind and requires an active category of the new kind', async () => {
    const archivedFood = makeCategory({
      isArchived: true,
      archivedAt: '2026-12-15T00:00:00.000Z',
    });
    const entry = makeEntry({ amountMinor: minor(25000), categoryId: archivedFood.id });
    const entryView: EntryView = { entry, category: archivedFood };
    const updated = { ...entry, kind: 'income' as const, categoryId: SALARY.id };
    const updateEntry = jest.fn(
      (_input: UpdateEntryServiceInput): Promise<ServiceResult<UpdateEntryOutcome>> =>
        Promise.resolve(ok({ entry: updated, changed: true })),
    );
    const listRecent = jest.fn((kind: CategoryKind): Promise<ServiceResult<Category[]>> =>
      Promise.resolve(ok(kind === 'income' ? [SALARY, OTHER_INCOME] : [TRANSPORT])),
    );
    await renderWithProviders(<EditEntryScreen entryId={entry.id} />, {
      overrides: {
        entries: {
          getEntry: () => Promise.resolve(ok(entryView)),
          updateEntry,
        },
        categories: { listRecent },
      },
    });
    await waitForEditForm(en.add.title.editExpense);

    await fireEvent.press(screen.getByTestId('entry-kind-income'));
    expect(screen.getByText(en.add.title.editIncome)).toBeTruthy();
    expect(screen.getByText(en.add.saveChanges)).toBeTruthy();
    await waitFor(() => {
      expect(screen.getByTestId(`category-chip-${SALARY.id}`)).toBeTruthy();
    });
    expect(screen.queryByTestId(`category-chip-${archivedFood.id}`)).toBeNull();
    expect(screen.queryByText(en.add.archivedTag)).toBeNull();
    expect(screen.getByTestId('entry-save-button').props.accessibilityState).toMatchObject({
      disabled: true,
    });
    await fireEvent.press(screen.getByTestId(`category-chip-${SALARY.id}`));
    await fireEvent.press(screen.getByTestId('entry-save-button'));
    await waitFor(() => {
      expect(updateEntry).toHaveBeenCalledWith(
        expect.objectContaining({ kind: 'income', categoryId: SALARY.id }),
      );
    });
  });

  it('confirms delete with exact copy and shows the deleted toast without mascot', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const entry = makeEntry();
    const entryView: EntryView = { entry, category: FOOD };
    const deleteEntry = jest.fn(
      (_id: string): Promise<ServiceResult<{ readonly deleted: boolean }>> =>
        Promise.resolve(ok({ deleted: true })),
    );
    await renderEdit(entryView, { entries: { deleteEntry } });
    await waitForEditForm(en.add.title.editExpense);

    await fireEvent.press(screen.getByTestId('add-delete-button'));
    expect(alertSpy).toHaveBeenCalledTimes(1);
    expect(alertSpy.mock.calls[0]?.[0]).toBe(en.entry.delete.title);
    expect(alertSpy.mock.calls[0]?.[1]).toBe(en.entry.delete.body);
    const buttons = alertSpy.mock.calls[0]?.[2];
    expect(buttons?.map((button) => button.text)).toEqual([
      en.common.cancel,
      en.entry.delete.confirm,
    ]);
    expect(buttons?.[0]?.style).toBe('cancel');
    expect(buttons?.[1]?.style).toBe('destructive');

    await act(async () => {
      await pressAlertButton(buttons, en.entry.delete.confirm);
    });
    await waitFor(() => {
      expect(deleteEntry).toHaveBeenCalledWith(entry.id, {
        source: 'edit',
        trigger: 'mutation',
      });
    });
    await waitFor(() => {
      expect(screen.getByText(en.entry.deletedToast)).toBeTruthy();
    });
    expect(screen.queryByTestId('toast-mascot', { includeHiddenElements: true })).toBeNull();
    expect(mockBack).toHaveBeenCalledTimes(1);
  });

  it('keeps the form with input and ErrorNotice when delete fails, and cancelling does nothing', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const entry = makeEntry({ amountMinor: minor(25000), note: 'Lunch' });
    const entryView: EntryView = { entry, category: FOOD };
    const failure = makeAppFailure({
      code: IncidentCode.DB_WRITE_FAILED,
      operation: 'entry.delete',
      summary: 'A database write or transaction failed.',
      incidentId: '66666666-6666-4666-8666-666666666666',
    });
    const deleteEntry = jest.fn(
      (_id: string): Promise<ServiceResult<{ readonly deleted: boolean }>> =>
        Promise.resolve(err(failure)),
    );
    await renderEdit(entryView, { entries: { deleteEntry } });
    await waitForEditForm(en.add.title.editExpense);

    await fireEvent.press(screen.getByTestId('add-delete-button'));
    const firstButtons = alertSpy.mock.calls[0]?.[2];
    await act(async () => {
      await pressAlertButton(firstButtons, en.common.cancel);
    });
    expect(deleteEntry).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByTestId('add-delete-button'));
    const secondButtons = alertSpy.mock.calls[1]?.[2];
    await act(async () => {
      await pressAlertButton(secondButtons, en.entry.delete.confirm);
    });
    await waitFor(() => {
      expect(screen.getByTestId('error-notice')).toBeTruthy();
    });
    expect(screen.getByText(/Code DB_WRITE_FAILED/)).toBeTruthy();
    expect(screen.getByTestId('add-amount-display')).toHaveTextContent('Rs\u00a0250');
    expect(screen.getByTestId('entry-note-input').props.value).toBe('Lunch');
    expect(screen.queryByTestId('toast')).toBeNull();
    expect(mockBack).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByTestId('error-notice-details'));
    await waitFor(() => {
      expect(screen.getByTestId('incident-sheet')).toBeTruthy();
    });
  });

  it('shows form skeletons while loading and the not-found message with Go back', async () => {
    const pending = new Promise<ServiceResult<EntryView | null>>(() => undefined);
    const first = await renderWithProviders(<EditEntryScreen entryId="missing" />, {
      overrides: {
        entries: { getEntry: () => pending },
      },
    });
    expect(screen.getByTestId('edit-loading')).toBeTruthy();
    expect(screen.getByTestId('add-close-button')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('add-close-button'));
    expect(mockBack).toHaveBeenCalledTimes(1);
    await first.unmount();
    mockBack.mockClear();

    await renderWithProviders(<EditEntryScreen entryId="missing" />, {
      overrides: {
        entries: { getEntry: () => Promise.resolve(ok(null)) },
      },
    });
    await waitFor(() => {
      expect(screen.getByText(en.edit.notFound)).toBeTruthy();
    });
    expect(screen.queryByTestId('error-state')).toBeNull();
    expect(screen.queryByTestId('error-notice')).toBeNull();
    await fireEvent.press(screen.getByTestId('edit-not-found-back'));
    expect(mockBack).toHaveBeenCalledTimes(1);
  });

  it('shows ErrorState with Details and retry on load failure', async () => {
    const entry = makeEntry();
    const entryView: EntryView = { entry, category: FOOD };
    const failure = makeAppFailure({
      code: IncidentCode.DB_QUERY_FAILED,
      operation: 'db.query',
      incidentId: '77777777-7777-4777-8777-777777777777',
    });
    const getEntry = jest
      .fn<Promise<ServiceResult<EntryView | null>>, [string]>()
      .mockResolvedValueOnce(err(failure))
      .mockResolvedValueOnce(ok(entryView));
    const listRecent = defaultListRecent();
    await renderWithProviders(<EditEntryScreen entryId={entry.id} />, {
      overrides: {
        entries: { getEntry },
        categories: { listRecent },
      },
    });
    await waitFor(() => {
      expect(screen.getByTestId('error-state')).toBeTruthy();
    });
    expect(screen.getByText(/Code DB_QUERY_FAILED/)).toBeTruthy();
    expect(screen.getByTestId('add-close-button')).toBeTruthy();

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
      expect(getEntry).toHaveBeenCalledTimes(2);
    });
    await waitFor(() => {
      expect(screen.getByText(en.add.title.editExpense)).toBeTruthy();
    });
  });
});
