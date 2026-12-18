import { useLocalSearchParams } from 'expo-router';
import { CategoryEditScreen } from '@/features/categories';

export default function CategoryEditRoute() {
  const params = useLocalSearchParams<{ id?: string; kind?: string }>();
  const categoryId = typeof params.id === 'string' && params.id.length > 0 ? params.id : undefined;
  const initialKind = params.kind === 'income' ? 'income' : 'expense';
  return (
    <CategoryEditScreen
      {...(categoryId !== undefined ? { categoryId } : {})}
      initialKind={initialKind}
    />
  );
}
