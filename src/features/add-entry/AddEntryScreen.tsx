/**
 * New entry modal screen (UX spec §5.3; FR-010 to FR-014, FR-017, FR-018).
 * Opens with Expense by default unless `/add?kind=income` selects Income.
 */
import type { EntryKind } from '@/domain/entries';
import { EntryForm } from './EntryForm';

export interface AddEntryScreenProps {
  readonly initialKind?: EntryKind;
}

export function AddEntryScreen({ initialKind = 'expense' }: AddEntryScreenProps) {
  return <EntryForm mode="add" initialKind={initialKind} />;
}
