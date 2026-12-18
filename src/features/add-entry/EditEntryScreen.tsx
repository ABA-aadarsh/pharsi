/**
 * Edit entry modal screen (UX spec §5.3; FR-015, FR-016, FR-018, FR-024).
 *
 * Loads the entry by ID, shows form skeletons while loading, a centred
 * not-found message with Go back when absent, and ErrorState with retry and
 * Details on load failure.
 */
import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQuery } from '@tanstack/react-query';
import { en } from '@/copy/en';
import { createAsyncEventHandler } from '@/core/event-action';
import { useTheme, useTypography } from '@/design/theme';
import { layout, radii, spacing } from '@/design/tokens';
import { useBootstrap } from '@/providers/bootstrap-context';
import { useGlobalNotice } from '@/providers/GlobalNoticeProvider';
import { useIncidentSheet } from '@/providers/IncidentSheetProvider';
import { incidentViewFromUnknown, queryKeys, runServiceQuery } from '@/providers/query';
import { Button } from '@/ui/Button';
import { ErrorState } from '@/ui/ErrorState';
import { ScreenHeader } from '@/ui/ScreenHeader';
import { SkeletonBlock } from '@/ui/Skeleton';
import { EntryForm } from './EntryForm';

export interface EditEntryScreenProps {
  readonly entryId: string;
}

function EditShell({ children }: { readonly children: ReactNode }) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  return (
    <View
      testID="add-screen"
      style={[
        styles.root,
        {
          backgroundColor: theme.colors.background,
          paddingTop: insets.top,
          paddingBottom: insets.bottom,
        },
      ]}
    >
      <View style={styles.column}>
        <ScreenHeader
          mode="bar"
          title=""
          onClose={() => {
            router.back();
          }}
          closeLabel={en.add.closeA11y}
          leadingTestID="add-close-button"
        />
        {children}
      </View>
    </View>
  );
}

function EditLoading() {
  return (
    <View testID="edit-loading" style={styles.loading}>
      <SkeletonBlock height={48} radius={radii.input} />
      <SkeletonBlock height={96} width="70%" radius={radii.card} style={styles.centered} />
      <View style={styles.chipRow}>
        <SkeletonBlock width={112} height={44} radius={999} />
        <SkeletonBlock width={96} height={44} radius={999} />
        <SkeletonBlock width={128} height={44} radius={999} />
      </View>
      <SkeletonBlock height={56} radius={radii.input} />
      <SkeletonBlock width={180} height={44} radius={999} />
      <View style={styles.footerSkeleton}>
        <SkeletonBlock height={56} radius={radii.button} />
        <SkeletonBlock height={248} radius={radii.input} />
      </View>
    </View>
  );
}

export function EditEntryScreen({ entryId }: EditEntryScreenProps) {
  const theme = useTheme();
  const type = useTypography();
  const router = useRouter();
  const { services } = useBootstrap();
  const { openIncident } = useIncidentSheet();
  const { showGlobalNotice } = useGlobalNotice();

  const entryQuery = useQuery({
    queryKey: queryKeys.entries.byId(entryId),
    queryFn: () =>
      runServiceQuery(() =>
        services.entries.getEntry(entryId, { source: 'edit', trigger: 'screen_load' }),
      ),
  });

  const retryAsync = async (): Promise<void> => {
    await entryQuery.refetch();
  };
  const handleRetry = createAsyncEventHandler(retryAsync, (error: unknown): void => {
    showGlobalNotice(incidentViewFromUnknown(error));
  });

  if (entryQuery.isError) {
    const errorView = incidentViewFromUnknown(entryQuery.error);
    return (
      <EditShell>
        <ErrorState
          view={errorView}
          onRetry={handleRetry}
          onDetails={() => {
            openIncident(errorView);
          }}
          retrying={entryQuery.isFetching}
          style={styles.errorState}
        />
      </EditShell>
    );
  }

  if (entryQuery.isPending) {
    return (
      <EditShell>
        <EditLoading />
      </EditShell>
    );
  }

  const entryView = entryQuery.data;
  if (entryView === null) {
    return (
      <EditShell>
        <View testID="edit-not-found" style={styles.centeredBlock}>
          <Text style={[type.body, styles.centeredText, { color: theme.colors.textPrimary }]}>
            {en.edit.notFound}
          </Text>
          <Button
            label={en.common.back}
            variant="tonal"
            onPress={() => {
              router.back();
            }}
            testID="edit-not-found-back"
          />
        </View>
      </EditShell>
    );
  }

  return (
    <EntryForm
      key={entryView.entry.id}
      mode="edit"
      initialKind={entryView.entry.kind}
      entryView={entryView}
    />
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  column: {
    flex: 1,
    width: '100%',
    maxWidth: layout.contentMaxWidth,
    alignSelf: 'center',
  },
  loading: {
    flex: 1,
    paddingHorizontal: layout.screenHorizontalPadding,
    paddingTop: spacing.sm,
    gap: spacing.lg,
  },
  centered: {
    alignSelf: 'center',
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  footerSkeleton: {
    gap: spacing.sm,
  },
  errorState: {
    paddingHorizontal: 0,
  },
  centeredBlock: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: layout.screenHorizontalPadding,
    gap: spacing.lg,
  },
  centeredText: {
    textAlign: 'center',
  },
});
