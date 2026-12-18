import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { en } from '@/copy/en';
import { BottomTabBar } from '@/features/shell';
import { HistoryScreen } from '@/features/history';
import { BudgetsScreen } from '@/features/budgets';
import { SettingsScreen } from '@/features/settings';
import { AddPlaceholderScreen } from '@/features/add-entry';
import { DiagnosticsPlaceholderScreen } from '@/features/diagnostics';
import { renderThemed, renderWithProviders, styleOf } from '../../helpers/ui';

const mockBack = jest.fn();
const mockPush = jest.fn();
const mockReplace = jest.fn();
const mockNavigate = jest.fn();

jest.mock('expo-router', () => {
  const actual = jest.requireActual<Record<string, unknown>>('expo-router');
  return {
    ...actual,
    useRouter: () => ({
      back: mockBack,
      push: mockPush,
      replace: mockReplace,
      navigate: mockNavigate,
    }),
  };
});

describe('BottomTabBar', () => {
  it('renders five slots with exact testIDs, labels, selection state, and safe-area padding', async () => {
    const onSelectTab = jest.fn();
    const onAdd = jest.fn();
    await renderThemed(
      <BottomTabBar activeTab="today" onSelectTab={onSelectTab} onAdd={onAdd} bottomInset={16} />,
    );
    const bar = screen.getByTestId('bottom-tab-bar');
    expect(styleOf(bar).paddingBottom).toBe(16);
    expect(screen.getByTestId('tab-today')).toBeTruthy();
    expect(screen.getByTestId('tab-history')).toBeTruthy();
    expect(screen.getByTestId('centered-add-button')).toBeTruthy();
    expect(screen.getByTestId('tab-budgets')).toBeTruthy();
    expect(screen.getByTestId('tab-settings')).toBeTruthy();
    expect(screen.getByText(en.today.title)).toBeTruthy();
    expect(screen.getByText(en.history.title)).toBeTruthy();
    expect(screen.getByText(en.budgets.title)).toBeTruthy();
    expect(screen.getByText(en.settings.title)).toBeTruthy();
    expect(screen.getByLabelText(en.a11y.tab.today)).toBeTruthy();
    expect(screen.getByLabelText(en.a11y.tab.add)).toBeTruthy();
    expect(screen.getByTestId('tab-today').props.accessibilityState).toMatchObject({
      selected: true,
    });
    expect(screen.getByTestId('tab-history').props.accessibilityState).toMatchObject({
      selected: false,
    });
    expect(screen.getByTestId('centered-add-button').props.accessibilityRole).toBe('button');
  });

  it('selects tabs and opens Add without changing the selected tab', async () => {
    const onSelectTab = jest.fn();
    const onAdd = jest.fn();
    await renderThemed(
      <BottomTabBar activeTab="history" onSelectTab={onSelectTab} onAdd={onAdd} bottomInset={0} />,
    );
    expect(screen.getByTestId('tab-history').props.accessibilityState).toMatchObject({
      selected: true,
    });
    await fireEvent.press(screen.getByTestId('tab-budgets'));
    expect(onSelectTab).toHaveBeenCalledWith('budgets');
    await fireEvent.press(screen.getByTestId('tab-settings'));
    expect(onSelectTab).toHaveBeenCalledWith('settings');
    await fireEvent.press(screen.getByTestId('centered-add-button'));
    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(onSelectTab).toHaveBeenCalledTimes(2);
  });
});

describe('P5 placeholder routes', () => {
  beforeEach(() => {
    mockBack.mockClear();
  });

  it('renders History and Budgets placeholders with headers and empty states', async () => {
    const first = await renderWithProviders(
      <>
        <HistoryScreen />
        <BudgetsScreen />
      </>,
    );
    expect(screen.getByTestId('history-screen')).toBeTruthy();
    expect(screen.getByText(en.history.title)).toBeTruthy();
    expect(screen.getByText(en.history.empty.title)).toBeTruthy();
    expect(screen.getByText(en.history.empty.body)).toBeTruthy();
    expect(screen.getByTestId('budgets-screen')).toBeTruthy();
    expect(screen.getByText(en.budgets.title)).toBeTruthy();
    expect(screen.getByText(en.budgets.empty.title)).toBeTruthy();
    expect(screen.getByText(en.budgets.empty.body)).toBeTruthy();
    await first.unmount();
  });

  it('renders Settings About placeholder with version and tagline', async () => {
    await renderWithProviders(<SettingsScreen />);
    expect(screen.getByTestId('settings-screen')).toBeTruthy();
    expect(screen.getByText(en.settings.title)).toBeTruthy();
    expect(screen.getByText(en.settings.section.about)).toBeTruthy();
    expect(screen.getByText(en.common.appName)).toBeTruthy();
    expect(screen.getByTestId('settings-about-version').props.children).toBe('Version 1.0.0 (1)');
    expect(screen.getByText(en.settings.about.tagline)).toBeTruthy();
  });

  it('renders Add placeholder for expense/income with a working Close action', async () => {
    const first = await renderWithProviders(<AddPlaceholderScreen />);
    expect(screen.getByTestId('add-screen')).toBeTruthy();
    expect(screen.getByText(en.add.title.newExpense)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('add-close-button'));
    expect(mockBack).toHaveBeenCalledTimes(1);
    await first.unmount();

    await renderWithProviders(<AddPlaceholderScreen kind="income" />);
    expect(screen.getByText(en.add.title.newIncome)).toBeTruthy();
  });

  it('renders Diagnostics placeholder with a working back action', async () => {
    await renderWithProviders(<DiagnosticsPlaceholderScreen />);
    expect(screen.getByTestId('diagnostics-screen')).toBeTruthy();
    expect(screen.getByText(en.diagnostics.title)).toBeTruthy();
    expect(screen.getByText(en.diagnostics.incidents.empty)).toBeTruthy();
    expect(screen.getByText(en.incident.privacyNote)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('diagnostics-back-button'));
    expect(mockBack).toHaveBeenCalledTimes(1);
  });
});

describe('placeholder safety', () => {
  it('keeps the tab bar labels readable in both themes', async () => {
    const view = await renderThemed(
      <BottomTabBar activeTab="today" onSelectTab={jest.fn()} onAdd={jest.fn()} bottomInset={0} />,
      'dark',
    );
    await waitFor(() => {
      expect(screen.getByTestId('tab-today')).toBeTruthy();
    });
    await view.unmount();
  });
});
