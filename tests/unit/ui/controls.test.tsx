import { Alert, Text } from 'react-native';
import { fireEvent, screen } from '@testing-library/react-native';
import { en } from '@/copy/en';
import { colorsByTheme } from '@/design/tokens';
import { Button } from '@/ui/Button';
import { Card } from '@/ui/Card';
import { Chip } from '@/ui/Chip';
import { EmptyState } from '@/ui/EmptyState';
import { EntryRow } from '@/ui/EntryRow';
import { ScreenHeader } from '@/ui/ScreenHeader';
import { SectionLabel } from '@/ui/SectionLabel';
import { SegmentedControl } from '@/ui/SegmentedControl';
import { SkeletonBlock } from '@/ui/Skeleton';
import { TextField } from '@/ui/TextField';
import { showConfirmDialog } from '@/ui/confirm';
import { makeCategory, makeEntry, minor } from '../../helpers/domain';
import { renderThemed, styleOf } from '../../helpers/ui';

describe('Button', () => {
  it('calls onPress and exposes the button role', async () => {
    const onPress = jest.fn();
    await renderThemed(<Button label="Save" onPress={onPress} testID="save-button" />);
    const button = screen.getByTestId('save-button');
    expect(button.props.accessibilityState).toMatchObject({ disabled: false, busy: false });
    expect(button).toHaveStyle({ minHeight: 56 });
    await fireEvent.press(button);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('shows the loading label, busy state, and ignores presses while loading', async () => {
    const onPress = jest.fn();
    await renderThemed(
      <Button
        label="Start"
        loading
        loadingLabel="Starting…"
        onPress={onPress}
        testID="loading-button"
      />,
    );
    const button = screen.getByTestId('loading-button');
    expect(screen.getByText('Starting…')).toBeTruthy();
    expect(button.props.accessibilityState).toMatchObject({ disabled: true, busy: true });
    await fireEvent.press(button);
    expect(onPress).not.toHaveBeenCalled();
  });

  it('ignores presses when disabled and supports all variants and sizes', async () => {
    const onPress = jest.fn();
    const view = await renderThemed(
      <>
        <Button label="Disabled" disabled onPress={onPress} testID="disabled-button" />
        <Button label="Secondary" variant="secondary" onPress={onPress} testID="secondary-button" />
        <Button label="Tonal" variant="tonal" onPress={onPress} testID="tonal-button" />
        <Button label="Text" variant="text" onPress={onPress} testID="text-button" />
        <Button
          label="Delete"
          variant="destructive"
          fullWidth
          labelColor={colorsByTheme.light.onDangerFill}
          onPress={onPress}
          testID="destructive-button"
          icon={<Text>icon</Text>}
        />
      </>,
    );
    await fireEvent.press(screen.getByTestId('disabled-button'));
    expect(onPress).not.toHaveBeenCalled();
    expect(screen.getByTestId('secondary-button')).toHaveStyle({ minHeight: 52 });
    expect(screen.getByTestId('tonal-button')).toHaveStyle({ minHeight: 48 });
    expect(screen.getByTestId('text-button')).toHaveStyle({ minHeight: 48 });
    expect(screen.getByTestId('destructive-button')).toHaveStyle({ minHeight: 56 });
    await fireEvent.press(screen.getByTestId('tonal-button'));
    expect(onPress).toHaveBeenCalledTimes(1);
    await view.unmount();
  });
});

describe('Chip', () => {
  it('announces selected state and reports presses', async () => {
    const onPress = jest.fn();
    await renderThemed(
      <Chip label="Food" selected onPress={onPress} caption="Archived" testID="chip-food" />,
    );
    const chip = screen.getByTestId('chip-food');
    expect(chip.props.accessibilityState).toMatchObject({ selected: true, disabled: false });
    expect(screen.getByText('Archived')).toBeTruthy();
    await fireEvent.press(chip);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('does not call onPress when disabled and supports unselected state with icon', async () => {
    const onPress = jest.fn();
    await renderThemed(
      <>
        <Chip label="Disabled" disabled onPress={onPress} testID="chip-disabled" />
        <Chip label="Open" onPress={onPress} icon={<Text>icon</Text>} testID="chip-open" />
      </>,
    );
    await fireEvent.press(screen.getByTestId('chip-disabled'));
    expect(onPress).not.toHaveBeenCalled();
    expect(screen.getByTestId('chip-open').props.accessibilityState).toMatchObject({
      selected: false,
    });
    await fireEvent.press(screen.getByTestId('chip-open'));
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});

describe('SegmentedControl', () => {
  it('renders tab roles, selected state, and reports changed value', async () => {
    const onChange = jest.fn();
    await renderThemed(
      <SegmentedControl
        value="expense"
        onChange={onChange}
        accessibilityLabel="Kind"
        options={[
          {
            value: 'expense',
            label: en.common.expense,
            accessibilityLabel: en.add.kindExpenseA11y,
            testID: 'segment-expense',
          },
          {
            value: 'income',
            label: en.common.income,
            accessibilityLabel: en.add.kindIncomeA11y,
            testID: 'segment-income',
          },
        ]}
      />,
    );
    const expense = screen.getByTestId('segment-expense');
    const income = screen.getByTestId('segment-income');
    expect(expense.props.accessibilityState).toMatchObject({ selected: true });
    expect(income.props.accessibilityState).toMatchObject({ selected: false });
    expect(expense.props.hitSlop).toBe(2);
    expect(screen.getByLabelText(en.add.kindExpenseA11y)).toBeTruthy();
    await fireEvent.press(income);
    expect(onChange).toHaveBeenCalledWith('income');
  });
});

describe('ScreenHeader', () => {
  it('renders large title with header role and subtitle', async () => {
    await renderThemed(<ScreenHeader title={en.today.title} subtitle="17 Dec 2026" />);
    expect(screen.getByRole('header', { name: en.today.title })).toBeTruthy();
    expect(screen.getByText('17 Dec 2026')).toBeTruthy();
  });

  it('renders bar mode leading back/close controls and trailing action', async () => {
    const onBack = jest.fn();
    const onClose = jest.fn();
    const view = await renderThemed(
      <>
        <ScreenHeader
          mode="bar"
          title="Title"
          onBack={onBack}
          leadingTestID="back-button"
          trailing={<Text>trail</Text>}
        />
        <ScreenHeader
          mode="bar"
          title="Close title"
          onClose={onClose}
          closeLabel={en.add.closeA11y}
          leadingTestID="close-button"
        />
        <ScreenHeader mode="bar" title="No leading" />
      </>,
    );
    expect(screen.getByTestId('back-button')).toBeTruthy();
    expect(screen.getByLabelText(en.a11y.back)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('back-button'));
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText(en.add.closeA11y)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('close-button'));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.getByText('No leading')).toBeTruthy();
    await view.unmount();
  });
});

describe('Card, SectionLabel, Skeleton', () => {
  it('renders card variants and hero shadow only in light mode', async () => {
    const light = await renderThemed(
      <>
        <Card variant="hero" testID="hero-card">
          <Text>hero</Text>
        </Card>
        <Card variant="muted" testID="muted-card" compact>
          <Text>muted</Text>
        </Card>
        <Card variant="warning" testID="warning-card">
          <Text>warning</Text>
        </Card>
        <Card variant="danger" testID="danger-card">
          <Text>danger</Text>
        </Card>
      </>,
      'light',
    );
    const heroStyle = styleOf(screen.getByTestId('hero-card'));
    expect(heroStyle.borderRadius).toBe(24);
    expect(heroStyle.elevation).toBe(2);
    expect(heroStyle.shadowColor).toBe('#17325E');
    expect(styleOf(screen.getByTestId('muted-card')).backgroundColor).toBe(
      colorsByTheme.light.surfaceMuted,
    );
    expect(styleOf(screen.getByTestId('danger-card')).backgroundColor).toBe(
      colorsByTheme.light.dangerContainer,
    );
    await light.unmount();

    await renderThemed(
      <Card variant="hero" testID="dark-hero">
        <Text>dark hero</Text>
      </Card>,
      'dark',
    );
    expect(styleOf(screen.getByTestId('dark-hero')).elevation).toBeUndefined();
  });

  it('renders section label and skeleton primitives hidden from accessibility', async () => {
    await renderThemed(
      <>
        <SectionLabel label={en.today.entries.title} testID="section-label" />
        <SkeletonBlock height={20} width={100} testID="skeleton" />
      </>,
    );
    expect(screen.getByTestId('section-label')).toHaveStyle({ textTransform: 'uppercase' });
    expect(screen.getByTestId('section-label').props.accessibilityRole).toBe('header');
    const skeleton = screen.getByTestId('skeleton', { includeHiddenElements: true });
    expect(skeleton.props.importantForAccessibility).toBe('no-hide-descendants');
    expect(skeleton).toHaveStyle({ height: 20, width: 100 });
  });
});

describe('TextField', () => {
  it('renders label, helper/error text, focus, and change events', async () => {
    const onChangeText = jest.fn();
    const onFocus = jest.fn();
    const onBlur = jest.fn();
    const view = await renderThemed(
      <TextField
        label={en.categories.editor.nameLabel}
        placeholder={en.categories.editor.namePlaceholder}
        helperText="Helper"
        leadingIcon={<Text>icon</Text>}
        onChangeText={onChangeText}
        onFocus={onFocus}
        onBlur={onBlur}
        testID="name-input"
      />,
    );
    const input = screen.getByLabelText(en.categories.editor.nameLabel);
    expect(screen.getByText('Helper')).toBeTruthy();
    expect(screen.getByPlaceholderText(en.categories.editor.namePlaceholder)).toBeTruthy();
    await fireEvent(input, 'focus');
    await fireEvent.changeText(input, 'Cafe');
    await fireEvent(input, 'blur');
    expect(onFocus).toHaveBeenCalledTimes(1);
    expect(onBlur).toHaveBeenCalledTimes(1);
    expect(onChangeText).toHaveBeenCalledWith('Cafe');
    await view.unmount();

    await renderThemed(<TextField label="Name" errorText="Enter a name" editable={false} />);
    expect(screen.getByText('Enter a name')).toBeTruthy();
  });
});

describe('confirm dialog helper', () => {
  it('opens an Android Alert with cancel and confirm callbacks', () => {
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const onConfirm = jest.fn();
    const onCancel = jest.fn();
    showConfirmDialog({
      title: en.entry.delete.title,
      message: en.entry.delete.body,
      confirmLabel: en.entry.delete.confirm,
      destructive: true,
      onConfirm,
      onCancel,
    });
    expect(alertSpy).toHaveBeenCalledTimes(1);
    const [title, message, buttons, options] = alertSpy.mock.calls[0] ?? [];
    expect(title).toBe(en.entry.delete.title);
    expect(message).toBe(en.entry.delete.body);
    expect(options).toEqual({ cancelable: true });
    expect(buttons).toHaveLength(2);
    buttons?.[0]?.onPress?.();
    buttons?.[1]?.onPress?.();
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(buttons?.[1]?.style).toBe('destructive');
    alertSpy.mockRestore();
  });

  it('defaults the cancel label and non-destructive style', () => {
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    showConfirmDialog({ title: 'Title', confirmLabel: 'Confirm', onConfirm: jest.fn() });
    const buttons = alertSpy.mock.calls[0]?.[2] ?? [];
    expect(buttons[0]?.text).toBe(en.common.cancel);
    expect(buttons[1]?.style).toBe('default');
    alertSpy.mockRestore();
  });
});

describe('EntryRow and EmptyState', () => {
  it('renders signed amounts, note, and accessible label', async () => {
    const category = makeCategory();
    const entry = makeEntry({ amountMinor: minor(25000), note: 'Lunch' });
    const onPress = jest.fn();
    await renderThemed(
      <EntryRow entry={entry} category={category} onPress={onPress} testID="row" />,
    );
    expect(screen.getByText('Food & Drink')).toBeTruthy();
    expect(screen.getByText('Lunch')).toBeTruthy();
    expect(screen.getByText('−\u00a0Rs\u00a0250')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('row'));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('renders income display rows without press affordance', async () => {
    const category = makeCategory({
      id: 'preset_income_salary',
      kind: 'income',
      name: 'Salary',
      iconKey: 'briefcase',
      colorKey: 'blue',
    });
    const entry = makeEntry({
      id: '22222222-2222-4222-8222-222222222222',
      kind: 'income',
      amountMinor: minor(200000),
      categoryId: 'preset_income_salary',
    });
    await renderThemed(<EntryRow entry={entry} category={category} testID="income-row" />);
    expect(screen.getByText('Salary')).toBeTruthy();
    expect(screen.getByText('+\u00a0Rs\u00a02,000')).toBeTruthy();
    expect(screen.getByLabelText('Edit Salary, + Rs 2,000')).toBeTruthy();
  });

  it('renders empty state mascot, text, and actions', async () => {
    const onPress = jest.fn();
    await renderThemed(
      <EmptyState
        pose="peek"
        mascotSize={132}
        mascotAccessibilityLabel={en.a11y.mascot.peek}
        title={en.today.empty.title}
        body={en.today.empty.body}
        testID="empty"
      >
        <Button label="Add" onPress={onPress} testID="empty-add" />
      </EmptyState>,
    );
    expect(screen.getByLabelText(en.a11y.mascot.peek)).toBeTruthy();
    expect(screen.getByText(en.today.empty.title)).toBeTruthy();
    expect(screen.getByText(en.today.empty.body)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('empty-add'));
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});
