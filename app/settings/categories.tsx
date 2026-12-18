import { useLocalSearchParams } from 'expo-router';
import { CategoriesScreen } from '@/features/categories';

export default function CategoriesRoute() {
  const params = useLocalSearchParams<{ kind?: string }>();
  const kind = params.kind === 'income' ? 'income' : 'expense';
  return <CategoriesScreen key={kind} initialKind={kind} />;
}
