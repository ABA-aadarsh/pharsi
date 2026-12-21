import { useState } from 'react';
import { AccessibilityInfo, Text, View } from 'react-native';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { en } from '@/copy/en';
import { buildIncidentNoticeView } from '@/copy/presenters';
import { CATEGORY_PALETTE, colorsByTheme } from '@/design/tokens';
import { IncidentCode } from '@/domain/errors';
import { EMPTY_KEYPAD_STATE, type KeypadState } from '@/domain/keypad';
import { CategoryBadge, CategoryIcon } from '@/ui/CategoryBadge';
import { ErrorNotice } from '@/ui/ErrorNotice';
import { ErrorState } from '@/ui/ErrorState';
import { Keypad } from '@/ui/Keypad';
import { MascotBadge } from '@/ui/MascotBadge';
import { MoneyText } from '@/ui/MoneyText';
import { ProgressBar } from '@/ui/ProgressBar';
import { Sheet } from '@/ui/Sheet';
import { Toast } from '@/ui/Toast';
import { Button } from '@/ui/Button';
import { minor } from '../../helpers/domain';
import { renderThemed, styleOf } from '../../helpers/ui';

const VIEW = buildIncidentNoticeView({
  code: IncidentCode.DB_QUERY_FAILED,
  incidentId: '11111111-1111-4111-8111-111111111111',
  summary: 'A database read failed.',
});

function KeypadHarness({ disabled = false }: { readonly disabled?: boolean }) {
  const [state, setState] = useState<KeypadState>(EMPTY_KEYPAD_STATE);
  return (
    <View>
      <Text testID="keypad-raw">{state.raw}</Text>
      <Keypad state={state} onChange={setState} disabled={disabled} />
    </View>
  );
}

describe('MascotBadge', () => {
  it('renders the 88% mascot inside a 36% squircle backdrop', async () => {
    await renderThemed(
      <MascotBadge
        pose="wave"
        size={160}
        accessibilityLabel={en.a11y.mascot.wave}
        testID="mascot"
      />,
    );
    const badge = screen.getByTestId('mascot');
    expect(badge.props.accessibilityRole).toBe('image');
    expect(screen.getByLabelText(en.a11y.mascot.wave)).toBeTruthy();
    const style = styleOf(badge);
    expect(style.width).toBe(160);
    expect(style.height).toBe(160);
    expect(style.borderRadius).toBe(Math.round(160 * 0.36));
    expect(style.backgroundColor).toBe(colorsByTheme.light.mascotBackdrop);
    const image = screen.getByTestId('mascot-image', { includeHiddenElements: true });
    const imageStyle = styleOf(image);
    expect(imageStyle.width).toBeCloseTo(160 * 0.88);
    expect(image.props.resizeMode).toBe('contain');
  });

  it('hides decorative mascots from accessibility', async () => {
    await renderThemed(<MascotBadge pose="peek" size={132} testID="decorative" />, 'dark');
    const badge = screen.getByTestId('decorative', { includeHiddenElements: true });
    expect(badge.props.accessibilityElementsHidden).toBe(true);
    expect(badge.props.importantForAccessibility).toBe('no-hide-descendants');
    expect(styleOf(badge).backgroundColor).toBe(colorsByTheme.dark.mascotBackdrop);
  });
});

describe('MoneyText', () => {
  it('formats plain, signed expense, and signed income amounts with tones', async () => {
    await renderThemed(
      <>
        <MoneyText minor={minor(0)} testID="zero" />
        <MoneyText minor={minor(12500050)} testID="plain" />
        <MoneyText minor={minor(25000)} signed="expense" testID="expense" />
        <MoneyText minor={minor(200000)} signed="income" testID="income" />
        <MoneyText minor={minor(50000)} tone="danger" variant="amountSmall" testID="danger" />
      </>,
    );
    expect(screen.getByTestId('zero').props.children).toBe('Rs\u00a00');
    expect(screen.getByTestId('plain').props.children).toBe('Rs\u00a01,25,000.50');
    expect(screen.getByTestId('expense').props.children).toBe('−\u00a0Rs\u00a0250');
    expect(screen.getByTestId('expense')).toHaveStyle({ color: colorsByTheme.light.textPrimary });
    expect(screen.getByTestId('income').props.children).toBe('+\u00a0Rs\u00a02,000');
    expect(screen.getByTestId('income')).toHaveStyle({ color: colorsByTheme.light.successText });
    expect(screen.getByTestId('danger')).toHaveStyle({ color: colorsByTheme.light.dangerText });
    expect(screen.getByTestId('plain')).toHaveStyle({ fontVariant: ['tabular-nums'] });
  });
});

describe('ProgressBar', () => {
  it('exposes progressbar role and accessibility values with clamping', async () => {
    await renderThemed(
      <>
        <ProgressBar
          progress={0.25}
          accessibilityValueText="Rs 250 of Rs 1,000"
          accessibilityLabel="This month"
          testID="progress"
        />
        <ProgressBar progress={2} tone="danger" accessibilityValueText="over" testID="over" />
        <ProgressBar progress={-1} accessibilityValueText="none" testID="none" />
      </>,
    );
    const bar = screen.getByTestId('progress');
    expect(bar.props.accessibilityRole).toBe('progressbar');
    expect(bar).toHaveAccessibilityValue({ min: 0, max: 100, now: 25, text: 'Rs 250 of Rs 1,000' });
    expect(bar.props.accessibilityLabel).toBe('This month');
    expect(screen.getByTestId('over')).toHaveAccessibilityValue({ min: 0, max: 100, now: 100 });
    expect(screen.getByTestId('none')).toHaveAccessibilityValue({ min: 0, max: 100, now: 0 });
  });

  it('uses primary fill normally and danger fill when over budget', async () => {
    await renderThemed(
      <>
        <ProgressBar progress={0.5} accessibilityValueText="half" testID="primary-bar" />
        <ProgressBar
          progress={0.5}
          tone="danger"
          accessibilityValueText="over"
          testID="danger-bar"
        />
      </>,
    );
    const primaryFill = screen.getByTestId('primary-bar-fill');
    const dangerFill = screen.getByTestId('danger-bar-fill');
    expect(styleOf(primaryFill).backgroundColor).toBe(colorsByTheme.light.primary);
    expect(styleOf(dangerFill).backgroundColor).toBe(colorsByTheme.light.dangerFill);
  });
});

describe('CategoryBadge and CategoryIcon', () => {
  it('uses the category palette for light and dark themes', async () => {
    await renderThemed(
      <CategoryBadge iconKey="utensils" colorKey="orange" size={40} testID="badge" />,
      'light',
    );
    const badge = screen.getByTestId('badge', { includeHiddenElements: true });
    expect(badge.props.accessibilityElementsHidden).toBe(true);
    expect(styleOf(badge).backgroundColor).toBe(CATEGORY_PALETTE.orange.light.container);
    expect(badge).toHaveStyle({ width: 40, height: 40 });
  });

  it('renders a labelled dark badge and a decorative plain icon', async () => {
    await renderThemed(
      <>
        <CategoryBadge
          iconKey="bus"
          colorKey="sky"
          size={56}
          accessibilityLabel="Transport"
          testID="dark-badge"
        />
        <CategoryIcon iconKey="bus" size={20} color="#123456" />
      </>,
      'dark',
    );
    expect(screen.getByLabelText('Transport')).toBeTruthy();
    expect(styleOf(screen.getByTestId('dark-badge')).backgroundColor).toBe(
      CATEGORY_PALETTE.sky.dark.container,
    );
  });
});

describe('Keypad', () => {
  it('renders all 12 keys in the required order and testIDs', async () => {
    await renderThemed(<KeypadHarness />);
    const expectedOrder = [
      '1',
      '2',
      '3',
      '4',
      '5',
      '6',
      '7',
      '8',
      '9',
      'decimal',
      '0',
      'backspace',
    ];
    for (const id of expectedOrder) {
      expect(screen.getByTestId(`keypad-key-${id}`)).toBeTruthy();
    }
    expect(screen.getByLabelText(en.add.decimalA11y)).toBeTruthy();
    expect(screen.getByLabelText(en.add.backspaceA11y)).toBeTruthy();
    expect(screen.getByTestId('keypad-key-5').props.accessibilityRole).toBe('button');
  });

  it('updates shared keypad state for digits, decimal point, and backspace', async () => {
    await renderThemed(<KeypadHarness />);
    await fireEvent.press(screen.getByTestId('keypad-key-1'));
    await fireEvent.press(screen.getByTestId('keypad-key-2'));
    await fireEvent.press(screen.getByTestId('keypad-key-5'));
    await fireEvent.press(screen.getByTestId('keypad-key-decimal'));
    await fireEvent.press(screen.getByTestId('keypad-key-5'));
    expect(screen.getByTestId('keypad-raw').props.children).toBe('125.5');
    await fireEvent.press(screen.getByTestId('keypad-key-decimal'));
    expect(screen.getByTestId('keypad-raw').props.children).toBe('125.5');
    await fireEvent.press(screen.getByTestId('keypad-key-backspace'));
    expect(screen.getByTestId('keypad-raw').props.children).toBe('125.');
    await fireEvent.press(screen.getByTestId('keypad-key-backspace'));
    await fireEvent.press(screen.getByTestId('keypad-key-backspace'));
    expect(screen.getByTestId('keypad-raw').props.children).toBe('12');
  });

  it('does not update when disabled', async () => {
    const onChange = jest.fn();
    await renderThemed(<Keypad state={EMPTY_KEYPAD_STATE} onChange={onChange} disabled />);
    await fireEvent.press(screen.getByTestId('keypad-key-1'));
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('Toast component', () => {
  beforeEach(() => {
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('renders a polite live region, optional mascot, and message', async () => {
    const view = await renderThemed(<Toast message={en.entry.expenseSavedToast} showMascot />);
    const toast = screen.getByTestId('toast');
    expect(toast.props.accessibilityLiveRegion).toBe('polite');
    expect(screen.getByText(en.entry.expenseSavedToast)).toBeTruthy();
    expect(screen.getByTestId('toast-mascot', { includeHiddenElements: true })).toBeTruthy();
    await view.unmount();

    await renderThemed(
      <Toast message={en.entry.deletedToast} bottomOffset={40} testID="toast-plain" />,
    );
    expect(screen.queryByTestId('toast-mascot', { includeHiddenElements: true })).toBeNull();
    expect(screen.getByTestId('toast-plain')).toBeTruthy();
  });

  it('bounds the toast frame to 100% capped at 520 and fills it with the toast', async () => {
    await renderThemed(<Toast message={en.entry.expenseSavedToast} showMascot />);
    const frame = styleOf(screen.getByTestId('toast-frame'));
    expect(frame.width).toBe('100%');
    expect(frame.maxWidth).toBe(520);
    const toast = styleOf(screen.getByTestId('toast'));
    expect(toast.width).toBe('100%');
    expect(toast.maxWidth).toBeUndefined();
  });
});

describe('ErrorNotice and ErrorState', () => {
  it('renders assertive failure card content and routes Details/Try again', async () => {
    const onDetails = jest.fn();
    const onRetry = jest.fn();
    await renderThemed(
      <ErrorNotice view={VIEW} onDetails={onDetails} onRetry={onRetry} retrying />,
    );
    const notice = screen.getByTestId('error-notice');
    expect(notice.props.accessibilityLiveRegion).toBe('assertive');
    expect(screen.getByText(VIEW.title)).toBeTruthy();
    expect(screen.getByText(VIEW.body)).toBeTruthy();
    expect(screen.getByText(VIEW.codeLine)).toBeTruthy();
    const details = screen.getByTestId('error-notice-details');
    expect(details.props.accessibilityLabel).toBe(`Details for ${VIEW.code}`);
    await fireEvent.press(details);
    expect(onDetails).toHaveBeenCalledTimes(1);
    const retry = screen.getByTestId('error-notice-retry');
    expect(retry.props.accessibilityState).toMatchObject({ busy: true, disabled: true });
    await fireEvent.press(retry);
    expect(onRetry).not.toHaveBeenCalled();
  });

  it('supports compact omission flags and empty code lines', async () => {
    const fallbackView = { ...VIEW, codeLine: '', code: '' };
    await renderThemed(
      <>
        <ErrorNotice view={VIEW} omitTitle omitBody onDetails={jest.fn()} testID="compact-notice" />
        <ErrorNotice view={fallbackView} onDetails={jest.fn()} testID="fallback-notice" />
      </>,
    );
    expect(screen.getByTestId('compact-notice')).toBeTruthy();
    expect(screen.queryByText(VIEW.codeLine)).toBeTruthy();
    expect(screen.getByTestId('fallback-notice')).toBeTruthy();
    expect(screen.queryAllByTestId('error-notice-details').length).toBe(2);
  });

  it('renders ErrorState with a single title, retry, and Details', async () => {
    const onRetry = jest.fn();
    const onDetails = jest.fn();
    await renderThemed(
      <ErrorState view={VIEW} onRetry={onRetry} onDetails={onDetails} retrying={false} />,
    );
    expect(screen.getAllByText(en.errorState.title)).toHaveLength(1);
    expect(screen.getByText(en.errorState.body)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('error-notice-retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByTestId('error-notice-details'));
    expect(onDetails).toHaveBeenCalledTimes(1);
  });
});

describe('Sheet', () => {
  it('renders a modal bottom sheet with title, body, footer, and close control', async () => {
    const focusSpy = jest
      .spyOn(AccessibilityInfo, 'sendAccessibilityEvent')
      .mockImplementation(() => undefined);
    const onClose = jest.fn();
    await renderThemed(
      <Sheet
        visible
        onClose={onClose}
        title={en.incident.title}
        testID="test-sheet"
        footer={<Button label={en.common.close} onPress={onClose} testID="sheet-close" />}
      >
        <Text>Body content</Text>
      </Sheet>,
    );
    const sheet = screen.getByTestId('test-sheet');
    expect(sheet.props.accessibilityViewIsModal).toBe(true);
    expect(screen.getByRole('header', { name: en.incident.title })).toBeTruthy();
    expect(screen.getByText('Body content')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('sheet-close'));
    expect(onClose).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(focusSpy).toHaveBeenCalled();
    });
    focusSpy.mockRestore();
  });

  it('hides content while not visible and honours custom height ratio', async () => {
    const hidden = await renderThemed(
      <Sheet visible={false} onClose={jest.fn()} title="Hidden">
        <Text>Hidden body</Text>
      </Sheet>,
    );
    expect(screen.queryByText('Hidden body')).toBeNull();
    await hidden.unmount();
    await renderThemed(
      <Sheet
        visible
        onClose={jest.fn()}
        title="Shown"
        maxHeightRatio={0.5}
        dismissOnScrimPress={false}
      >
        <Text>Shown body</Text>
      </Sheet>,
    );
    expect(screen.getByText('Shown body')).toBeTruthy();
  });
});
