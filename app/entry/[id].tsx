import { useLocalSearchParams } from 'expo-router';
import { EditEntryScreen } from '@/features/add-entry';

function entryIdFromParam(value: string | string[] | undefined): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value[0] ?? '';
  return '';
}

export default function EditEntryRoute() {
  const params = useLocalSearchParams<{ id?: string | string[] }>();
  return <EditEntryScreen entryId={entryIdFromParam(params.id)} />;
}
