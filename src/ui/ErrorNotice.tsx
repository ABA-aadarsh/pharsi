import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { TriangleAlert } from 'lucide-react-native';
import { en, formatCopy } from '@/copy/en';
import type { IncidentNoticeView } from '@/copy/presenters';
import { useTheme, useTypography } from '@/design/theme';
import { radii, spacing } from '@/design/tokens';
import { Button } from './Button';

export interface ErrorNoticeProps {
  readonly view: IncidentNoticeView;
  readonly onDetails: () => void;
  readonly onRetry?: () => void;
  readonly retrying?: boolean;
  /** Hide the presenter title when the surrounding screen already shows it. */
  readonly omitTitle?: boolean;
  /** Hide the presenter body for compact recovery/fallback cards. */
  readonly omitBody?: boolean;
  readonly testID?: string;
  readonly style?: StyleProp<ViewStyle>;
}

/**
 * Inline failure card (UX §3.2): danger container, alert icon, presenter
 * title/body, code line, Details, optional Try again. Assertive live region.
 */
export function ErrorNotice({
  view,
  onDetails,
  onRetry,
  retrying = false,
  omitTitle = false,
  omitBody = false,
  testID = 'error-notice',
  style,
}: ErrorNoticeProps) {
  const theme = useTheme();
  const type = useTypography();
  const colors = theme.colors;
  const detailsA11y =
    view.codeLine.length > 0 && view.code.length > 0
      ? formatCopy(en.errorState.detailsA11y, { code: view.code })
      : en.common.details;
  return (
    <View
      testID={testID}
      accessibilityLiveRegion="assertive"
      style={[
        styles.container,
        {
          backgroundColor: colors.dangerContainer,
          borderColor: colors.dangerBorder,
        },
        style,
      ]}
    >
      <View style={styles.topRow}>
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <TriangleAlert size={24} strokeWidth={2} color={colors.onDangerContainer} />
        </View>
        <View style={styles.textBlock}>
          {!omitTitle ? (
            <Text style={[type.bodyStrong, { color: colors.onDangerContainer }]}>{view.title}</Text>
          ) : null}
          {!omitBody ? (
            <Text style={[type.body, { color: colors.onDangerContainer }]}>{view.body}</Text>
          ) : null}
          {view.codeLine.length > 0 ? (
            <Text style={[type.caption, { color: colors.onDangerContainer }]}>{view.codeLine}</Text>
          ) : null}
        </View>
      </View>
      <View style={styles.actions}>
        <Button
          label={en.common.details}
          accessibilityLabel={detailsA11y}
          variant="text"
          labelColor={colors.onDangerContainer}
          onPress={onDetails}
          testID="error-notice-details"
        />
        {onRetry !== undefined ? (
          <Button
            label={en.common.retry}
            variant="tonal"
            onPress={onRetry}
            loading={retrying}
            loadingLabel={en.common.retry}
            testID={`${testID}-retry`}
          />
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    borderRadius: radii.card,
    borderWidth: 1,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.md,
  },
  textBlock: {
    flex: 1,
    gap: spacing.xs,
  },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.sm,
  },
});
