import { useLocalSearchParams } from 'expo-router';
import { AddEntryScreen } from '@/features/add-entry';

export default function AddRoute() {
  const params = useLocalSearchParams<{ kind?: string }>();
  return <AddEntryScreen initialKind={params.kind === 'income' ? 'income' : 'expense'} />;
}
