import { useLocalSearchParams } from 'expo-router';
import { AddPlaceholderScreen } from '@/features/add-entry';

export default function AddRoute() {
  const params = useLocalSearchParams<{ kind?: string }>();
  return <AddPlaceholderScreen kind={params.kind === 'income' ? 'income' : 'expense'} />;
}
