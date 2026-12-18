/**
 * Notification tap observer: consumes the cold-start response once and
 * subscribes to warm responses after navigation is mounted, delegating safe
 * validation/navigation to the reminder service (architecture §6.3).
 */
import { useEffect, useRef } from 'react';
import { fireAndForget } from '@/core/event-action';
import type { ReminderResponseOutcome } from '@/services/reminder-service';
import type { ServiceResult } from '@/services/results';
import { useBootstrap } from '@/providers/bootstrap-context';
import { useGlobalNotice } from '@/providers/GlobalNoticeProvider';
import { incidentViewFromError, incidentViewFromUnknown } from '@/providers/query';

export interface UseNotificationResponsesOptions {
  readonly enabled: boolean;
  readonly navigate: (url: string) => void | Promise<void>;
}

export function useNotificationResponses({
  enabled,
  navigate,
}: UseNotificationResponsesOptions): void {
  const { services } = useBootstrap();
  const { showGlobalNotice } = useGlobalNotice();
  const navigateRef = useRef(navigate);

  useEffect(() => {
    navigateRef.current = navigate;
  }, [navigate]);

  useEffect(() => {
    if (!enabled) return undefined;
    const control = { cancelled: false };
    const isCancelled = (): boolean => control.cancelled;
    let subscription: { remove(): void } | null = null;

    const nav = (url: string): void | Promise<void> => navigateRef.current(url);
    const surface = (result: ServiceResult<ReminderResponseOutcome>): void => {
      if (result.ok) return;
      const view = incidentViewFromError(result.error);
      if (view !== null) showGlobalNotice(view);
    };

    const run = async (): Promise<void> => {
      const initial = await services.reminders.consumeInitialNotificationResponse(nav);
      if (isCancelled()) return;
      surface(initial);
      const subscribed = await services.reminders.subscribeToNotificationResponses(nav, {
        source: 'notification',
        onHandled: surface,
      });
      if (isCancelled()) {
        if (subscribed.ok) subscribed.value.remove();
        return;
      }
      if (subscribed.ok) subscription = subscribed.value;
      else surface(subscribed);
    };
    fireAndForget(run(), (error: unknown) => {
      if (!isCancelled()) showGlobalNotice(incidentViewFromUnknown(error));
    });

    return () => {
      control.cancelled = true;
      subscription?.remove();
    };
  }, [enabled, services, showGlobalNotice]);
}
