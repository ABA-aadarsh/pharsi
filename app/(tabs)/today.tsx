import { useLocalSearchParams } from 'expo-router';
import { TodayScreen } from '@/features/today';

export default function TodayRoute() {
  const params = useLocalSearchParams<{ checkIn?: string }>();
  return <TodayScreen checkIn={params.checkIn === '1'} />;
}
