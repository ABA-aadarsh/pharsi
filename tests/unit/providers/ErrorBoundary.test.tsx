import { Pressable, Text } from 'react-native';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { en } from '@/copy/en';
import { ErrorBoundary } from '@/providers/ErrorBoundary';
import { componentNameFromStack } from '@/providers/incident-logging';
import { IncidentCode } from '@/domain/errors';
import { createFakeRuntime, renderWithProviders } from '../../helpers/ui';

interface BombController {
  shouldThrow: boolean;
}

function Bomb({ controller }: { readonly controller: BombController }) {
  if (controller.shouldThrow) {
    throw new Error('canary-secret-message-483921');
  }
  return <Text>Recovered child</Text>;
}

describe('ErrorBoundary', () => {
  beforeEach(() => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('logs REACT_RENDER_ERROR with safe context and renders the fallback', async () => {
    const harness = createFakeRuntime();
    const onOpenDiagnostics = jest.fn();
    const controller: BombController = { shouldThrow: true };
    await renderWithProviders(
      <ErrorBoundary
        logger={harness.logger}
        clock={harness.clock}
        ids={harness.ids}
        onOpenDiagnostics={onOpenDiagnostics}
      >
        <Bomb controller={controller} />
      </ErrorBoundary>,
      { harness },
    );

    await waitFor(() => {
      expect(screen.getByText(en.errorFallback.title)).toBeTruthy();
    });
    expect(screen.getByText(en.errorFallback.body)).toBeTruthy();
    expect(screen.getByTestId('error-fallback')).toBeTruthy();
    await waitFor(() => {
      expect(screen.getByText(/Code REACT_RENDER_ERROR/)).toBeTruthy();
    });

    const logs = await harness.logger.readLogs();
    expect(logs.incidents).toHaveLength(1);
    const incident = logs.incidents[0];
    expect(incident).toMatchObject({
      code: IncidentCode.REACT_RENDER_ERROR,
      operation: 'react.render',
    });
    expect(JSON.stringify(incident)).not.toContain('canary-secret-message-483921');
    expect(incident?.context.componentName).toBeDefined();

    await fireEvent.press(screen.getByTestId('error-fallback-open-diagnostics'));
    expect(onOpenDiagnostics).toHaveBeenCalledTimes(1);

    await fireEvent.press(screen.getByTestId('error-notice-details'));
    await waitFor(() => {
      expect(screen.getByTestId('incident-sheet')).toBeTruthy();
    });
  });

  it('try again resets the boundary and calls onRetry', async () => {
    const harness = createFakeRuntime();
    const onRetry = jest.fn();
    const controller: BombController = { shouldThrow: true };
    await renderWithProviders(
      <ErrorBoundary
        logger={harness.logger}
        clock={harness.clock}
        ids={harness.ids}
        onRetry={onRetry}
      >
        <Bomb controller={controller} />
      </ErrorBoundary>,
      { harness },
    );
    await waitFor(() => {
      expect(screen.getByTestId('error-fallback-retry')).toBeTruthy();
    });
    controller.shouldThrow = false;
    await fireEvent.press(screen.getByTestId('error-fallback-retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(screen.getByText('Recovered child')).toBeTruthy();
    });
  });

  it('renders children normally and extracts safe component names', async () => {
    await renderWithProviders(
      <Pressable testID="noop">
        <Text>Plain</Text>
      </Pressable>,
    );
    expect(screen.getByText('Plain')).toBeTruthy();
    expect(componentNameFromStack('\n    at BrokenScreen (file.tsx:1:1)')).toBe('BrokenScreen');
    expect(componentNameFromStack('in BrokenScreen (created by App)')).toBe('BrokenScreen');
    expect(componentNameFromStack(null)).toBeUndefined();
    expect(componentNameFromStack('')).toBeUndefined();
    expect(componentNameFromStack('no match here')).toBeUndefined();
  });
});
