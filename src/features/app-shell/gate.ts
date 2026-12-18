/**
 * Root gate route resolution (UX §3.7): valid settings with onboarding
 * incomplete go to `/onboarding`; completed onboarding goes to `/today`.
 */
import type { AppSettings } from '@/providers/bootstrap-context';

export type GateRoute = '/onboarding' | '/today';

export function resolveGateRoute(settings: Pick<AppSettings, 'onboardingCompletedAt'>): GateRoute {
  return settings.onboardingCompletedAt === null ? '/onboarding' : '/today';
}
