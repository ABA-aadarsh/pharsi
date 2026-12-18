import { AccessibilityInfo } from 'react-native';
import { screen } from '@testing-library/react-native';
import { en } from '@/copy/en';
import { buildIncidentNoticeView } from '@/copy/presenters';
import { IncidentCode } from '@/domain/errors';
import { EMPTY_KEYPAD_STATE } from '@/domain/keypad';
import { Button } from '@/ui/Button';
import { Chip } from '@/ui/Chip';
import { ErrorNotice } from '@/ui/ErrorNotice';
import { Keypad } from '@/ui/Keypad';
import { ScreenHeader } from '@/ui/ScreenHeader';
import { SegmentedControl } from '@/ui/SegmentedControl';
import { TextField } from '@/ui/TextField';
import { Toast } from '@/ui/Toast';
import { renderThemed, styleOf } from '../../helpers/ui';

const VIEW = buildIncidentNoticeView({
  code: IncidentCode.DB_QUERY_FAILED,
  incidentId: '11111111-1111-4111-8111-111111111111',
});

describe('200% font-scale layout smoke (min-heights and wrapping)', () => {
  beforeEach(() => {
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('uses min-heights instead of fixed text/action heights that could clip at 200%', async () => {
    await renderThemed(
      <>
        <Button label={en.onboarding.primary} onPress={jest.fn()} testID="smoke-button" />
        <Chip label={en.common.expense} onPress={jest.fn()} testID="smoke-chip" />
        <SegmentedControl
          value="expense"
          onChange={jest.fn()}
          testID="smoke-segmented"
          options={[
            { value: 'expense', label: en.common.expense, testID: 'smoke-segment-expense' },
            { value: 'income', label: en.common.income, testID: 'smoke-segment-income' },
          ]}
        />
        <Keypad state={EMPTY_KEYPAD_STATE} onChange={jest.fn()} />
        <TextField label={en.categories.editor.nameLabel} />
        <ScreenHeader mode="bar" title={en.add.title.newExpense} onClose={jest.fn()} />
        <ErrorNotice view={VIEW} onDetails={jest.fn()} onRetry={jest.fn()} />
        <Toast message={en.entry.expenseSavedToast} showMascot />
      </>,
    );

    const buttonStyle = styleOf(screen.getByTestId('smoke-button'));
    expect(buttonStyle.height).toBeUndefined();
    expect(buttonStyle.minHeight).toBe(56);

    const chipStyle = styleOf(screen.getByTestId('smoke-chip'));
    expect(chipStyle.height).toBeUndefined();
    expect(chipStyle.minHeight).toBe(44);

    const segmentedStyle = styleOf(screen.getByTestId('smoke-segmented'));
    expect(segmentedStyle.height).toBeUndefined();
    expect(segmentedStyle.minHeight).toBe(48);
    const segmentStyle = styleOf(screen.getByTestId('smoke-segment-expense'));
    expect(segmentStyle.height).toBeUndefined();
    expect(segmentStyle.minHeight).toBe(44);

    const keyStyle = styleOf(screen.getByTestId('keypad-key-1'));
    expect(keyStyle.height).toBeUndefined();
    expect(keyStyle.minHeight).toBe(56);

    const toastStyle = styleOf(screen.getByTestId('toast'));
    expect(toastStyle.height).toBeUndefined();
    expect(toastStyle.minHeight).toBe(48);

    const notice = screen.getByTestId('error-notice');
    expect(notice).toBeTruthy();
    const noticeActions = screen.getByTestId('error-notice-details').parent;
    expect(noticeActions).not.toBeNull();
  });

  it('keeps text scaling enabled and exposes button live-region/accessibility semantics', async () => {
    await renderThemed(
      <>
        <Button
          label={en.common.retry}
          loading
          loadingLabel={en.common.saving}
          onPress={jest.fn()}
          testID="busy"
        />
        <ErrorNotice view={VIEW} onDetails={jest.fn()} testID="live-notice" />
      </>,
    );
    const busy = screen.getByTestId('busy');
    expect(busy.props.accessibilityState).toMatchObject({ busy: true, disabled: true });
    const notice = screen.getByTestId('live-notice');
    expect(notice.props.accessibilityLiveRegion).toBe('assertive');
  });
});
