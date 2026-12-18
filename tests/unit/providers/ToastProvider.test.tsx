import { AccessibilityInfo, Pressable, Text } from 'react-native';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { en } from '@/copy/en';
import { useToast } from '@/providers/ToastProvider';
import { renderWithProviders } from '../../helpers/ui';

function ToastTrigger() {
  const { showToast, hideToast } = useToast();
  return (
    <>
      <Pressable
        testID="show-first"
        onPress={() => {
          showToast({ message: en.entry.expenseSavedToast, mascot: true });
        }}
      >
        <Text>first</Text>
      </Pressable>
      <Pressable
        testID="show-second"
        onPress={() => {
          showToast({ message: en.entry.deletedToast });
        }}
      >
        <Text>second</Text>
      </Pressable>
      <Pressable
        testID="hide-toast"
        onPress={() => {
          hideToast();
        }}
      >
        <Text>hide</Text>
      </Pressable>
    </>
  );
}

describe('ToastProvider', () => {
  beforeEach(() => {
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('shows one toast at a time, replaces it, and auto-dismisses after 2800 ms', async () => {
    await renderWithProviders(<ToastTrigger />);
    expect(screen.queryByTestId('toast')).toBeNull();

    await fireEvent.press(screen.getByTestId('show-first'));
    expect(screen.getByTestId('toast')).toBeTruthy();
    expect(screen.getByText(en.entry.expenseSavedToast)).toBeTruthy();
    expect(screen.getByTestId('toast-mascot', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.getByTestId('toast').props.accessibilityLiveRegion).toBe('polite');

    await fireEvent.press(screen.getByTestId('show-second'));
    expect(screen.getByText(en.entry.deletedToast)).toBeTruthy();
    expect(screen.queryByText(en.entry.expenseSavedToast)).toBeNull();
    expect(screen.queryByTestId('toast-mascot', { includeHiddenElements: true })).toBeNull();

    await waitFor(
      () => {
        expect(screen.queryByTestId('toast')).toBeNull();
      },
      { timeout: 3600 },
    );
  }, 15000);

  it('hides immediately through hideToast', async () => {
    await renderWithProviders(<ToastTrigger />);
    await fireEvent.press(screen.getByTestId('show-first'));
    expect(screen.getByTestId('toast')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('hide-toast'));
    expect(screen.queryByTestId('toast')).toBeNull();
  });
});
