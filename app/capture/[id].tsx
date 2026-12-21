import { useLocalSearchParams } from 'expo-router';
import { CaptureEntryScreen } from '@/features/capture';

export default function CaptureEntryRoute() {
  const params = useLocalSearchParams<{ id?: string }>();
  const captureId = typeof params.id === 'string' && params.id.length > 0 ? params.id : null;
  return <CaptureEntryScreen captureId={captureId} />;
}
