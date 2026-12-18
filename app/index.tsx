import { Redirect } from 'expo-router';
import { resolveGateRoute } from '@/features/app-shell/gate';
import { useBootstrap } from '@/providers/bootstrap-context';

/** Root gate route: valid settings redirect to onboarding or Today (UX §3.7). */
export default function IndexRoute() {
  const { settings } = useBootstrap();
  return <Redirect href={resolveGateRoute(settings)} />;
}
