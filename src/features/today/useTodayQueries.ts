import { useQuery } from '@tanstack/react-query';
import { monthKeyFromDate } from '@/domain/dates';
import { useBootstrap } from '@/providers/bootstrap-context';
import { queryKeys, runServiceQuery } from '@/providers/query';

/** Real Today queries: today's entries/totals and the current-month budget view. */
export function useTodayQueries() {
  const { services, localDate } = useBootstrap();
  const monthKey = monthKeyFromDate(localDate);
  const todayQuery = useQuery({
    queryKey: queryKeys.entries.today(localDate),
    queryFn: () =>
      runServiceQuery(() =>
        services.entries.getTodayView({ source: 'today', trigger: 'screen_load' }),
      ),
  });
  const monthQuery = useQuery({
    queryKey: queryKeys.budgets.thisMonth(monthKey),
    queryFn: () =>
      runServiceQuery(() =>
        services.budgets.getThisMonthView({ source: 'today', trigger: 'screen_load' }),
      ),
  });
  return { todayQuery, monthQuery, localDate, monthKey };
}
