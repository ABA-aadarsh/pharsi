import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { TriangleAlert } from 'lucide-react-native';
import { en } from '@/copy/en';
import type { IncidentNoticeView } from '@/copy/presenters';
import { useTheme, useTypography } from '@/design/theme';
import { layout, spacing } from '@/design/tokens';
import { ErrorNotice } from './ErrorNotice';

export interface ErrorStateProps {
  readonly view: IncidentNoticeView;
  readonly onRetry: () => void;
  readonly onDetails: () => void;
  readonly retrying?: boolean;
  readonly testID?: string;
  readonly style?: StyleProp<ViewStyle>;
}

/** Centred screen-load failure with ErrorNotice (no duplicate title) and retry. */
export function ErrorState({
  view,
  onRetry,
  onDetails,
  retrying = false,
  testID = 'error-state',
  style,
}: ErrorStateProps) {
  const theme = useTheme();
  const type = useTypography();
  return (
    <View testID={testID} style={[styles.container, style]}>
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={styles.icon}
      >
        <TriangleAlert size={40} strokeWidth={2} color={theme.colors.dangerText} />
      </View>
      <Text
        accessibilityRole="header"
        style={[type.h2, styles.title, { color: theme.colors.textPrimary }]}
      >
        {en.errorState.title}
      </Text>
      <Text style={[type.body, styles.body, { color: theme.colors.textSecondary }]}>
        {en.errorState.body}
      </Text>
      <ErrorNotice
        view={view}
        onDetails={onDetails}
        onRetry={onRetry}
        retrying={retrying}
        omitTitle
        omitBody={view.body === en.errorState.body}
        style={styles.notice}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    paddingVertical: spacing.xxxl,
    paddingHorizontal: spacing.lg,
    width: '100%',
    maxWidth: layout.contentMaxWidth,
    alignSelf: 'center',
  },
  icon: {
    marginBottom: spacing.md,
  },
  title: {
    textAlign: 'center',
  },
  body: {
    textAlign: 'center',
    marginTop: spacing.sm,
  },
  notice: {
    marginTop: spacing.xl,
    alignSelf: 'stretch',
  },
});
