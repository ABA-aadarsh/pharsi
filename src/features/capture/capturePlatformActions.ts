/**
 * React hook binding the capture platform action wrappers to the current
 * bootstrap runtime (logger, clock, ids).
 */
import { useMemo } from 'react';
import { useBootstrap } from '@/providers/bootstrap-context';
import {
  createCapturePlatformActions,
  type CapturePlatformActions,
} from '@/services/capture-platform-actions';

export type { CapturePlatformActions };

export function useCapturePlatformActions(): CapturePlatformActions {
  const { runtime } = useBootstrap();
  return useMemo(
    () =>
      createCapturePlatformActions({
        logger: runtime.logger,
        clock: runtime.clock,
        ids: runtime.ids,
      }),
    [runtime.logger, runtime.clock, runtime.ids],
  );
}
