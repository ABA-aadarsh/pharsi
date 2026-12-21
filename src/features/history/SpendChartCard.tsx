/**
 * History spend chart card (history analytics spec §3.2).
 *
 * Daily or weekly spending bars drawn from month analytics, with a compact
 * Daily/Weekly toggle and accessible subtitle summary. Decorative bars are
 * hidden from accessibility and never intercept touches.
 */
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Line, Rect } from 'react-native-svg';
import { en } from '@/copy/en';
import { historyChartSubtitle, weekRangeLabel } from '@/copy/format';
import { useTheme, useTypography } from '@/design/theme';
import { spacing } from '@/design/tokens';
import type { HistoryAnalytics, SpendChartMode } from '@/domain/history-analytics';
import { Card } from '@/ui/Card';
import { SegmentedControl } from '@/ui/SegmentedControl';

export interface SpendChartCardProps {
  readonly mode: SpendChartMode;
  readonly onModeChange: (mode: SpendChartMode) => void;
  readonly analytics: HistoryAnalytics;
}

const VIEWBOX_WIDTH = 300;
const VIEWBOX_BASELINE_Y = 100;
const VIEWBOX_MAX_BAR_HEIGHT = 92;

export function SpendChartCard({ mode, onModeChange, analytics }: SpendChartCardProps) {
  const theme = useTheme();
  const type = useTypography();
  const colors = theme.colors;
  const daily = mode === 'daily';
  const values = daily
    ? analytics.daily.map((point) => point.spentMinor)
    : analytics.weekly.map((bucket) => bucket.spentMinor);
  const slots = values.length;
  const maxSpent = values.reduce((max, value) => (value > max ? value : max), 0);
  const slotWidth = slots > 0 ? VIEWBOX_WIDTH / slots : 0;
  const barWidth = daily ? Math.max(4, slotWidth * 0.62) : Math.min(36, slotWidth * 0.5);
  const subtitle = historyChartSubtitle(
    mode,
    analytics.chartTotalMinor,
    analytics.chartActiveDayCount,
    analytics.weekly.length,
  );
  const daysInMonth = analytics.daily.length;

  return (
    <Card testID="history-chart-card" style={styles.card}>
      <View style={styles.headerRow}>
        <Text style={[type.h3, styles.title, { color: colors.textPrimary }]}>
          {daily ? en.history.analytics.dailyTitle : en.history.analytics.weeklyTitle}
        </Text>
        <SegmentedControl
          value={mode}
          onChange={(value) => {
            onModeChange(value === 'weekly' ? 'weekly' : 'daily');
          }}
          options={[
            {
              value: 'daily',
              label: en.history.analytics.toggleDaily,
              accessibilityLabel: en.history.analytics.toggleDailyA11y,
              testID: 'history-chart-mode-daily',
            },
            {
              value: 'weekly',
              label: en.history.analytics.toggleWeekly,
              accessibilityLabel: en.history.analytics.toggleWeeklyA11y,
              testID: 'history-chart-mode-weekly',
            },
          ]}
          style={styles.toggle}
        />
      </View>
      <Text style={[type.bodySmall, { color: colors.textSecondary }]}>{subtitle}</Text>
      <View
        pointerEvents="none"
        accessible={false}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <Svg
          testID={daily ? 'history-daily-bars' : 'history-weekly-bars'}
          width="100%"
          height={128}
          viewBox="0 0 300 112"
          preserveAspectRatio="none"
          accessible={false}
        >
          {slots > 0
            ? values.map((spentMinor, index) => {
                const barHeight =
                  spentMinor > 0 && maxSpent > 0
                    ? Math.max(2, Math.round((spentMinor / maxSpent) * VIEWBOX_MAX_BAR_HEIGHT))
                    : 0;
                if (barHeight === 0) return null;
                const x = slotWidth * index + (slotWidth - barWidth) / 2;
                return (
                  <Rect
                    key={index}
                    transform={`translate(${String(x)}, ${String(VIEWBOX_BASELINE_Y - barHeight)})`}
                    width={barWidth}
                    height={barHeight}
                    fill={colors.primary}
                  />
                );
              })
            : null}
          <Line
            x1={0}
            y1={VIEWBOX_BASELINE_Y}
            x2={VIEWBOX_WIDTH}
            y2={VIEWBOX_BASELINE_Y}
            stroke={colors.outline}
            strokeWidth={1}
          />
        </Svg>
      </View>
      {daily ? (
        <View style={styles.dayLabels}>
          <Text
            testID="history-chart-day-first"
            style={[type.caption, { color: colors.textTertiary }]}
          >
            1
          </Text>
          <Text
            testID="history-chart-day-last"
            style={[type.caption, { color: colors.textTertiary }]}
          >
            {String(daysInMonth)}
          </Text>
        </View>
      ) : (
        <View style={styles.weekLabels}>
          {analytics.weekly.map((bucket) => (
            <Text
              key={`${String(bucket.startDay)}-${String(bucket.endDay)}`}
              testID={`history-chart-week-label-${String(bucket.startDay)}-${String(bucket.endDay)}`}
              style={[type.caption, styles.weekLabel, { color: colors.textTertiary }]}
            >
              {weekRangeLabel(bucket.startDay, bucket.endDay)}
            </Text>
          ))}
        </View>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: spacing.sm,
  },
  headerRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.sm,
  },
  title: {
    flexShrink: 1,
  },
  toggle: {
    flexGrow: 0,
    flexShrink: 0,
    alignSelf: 'flex-start',
  },
  dayLabels: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  weekLabels: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  weekLabel: {
    flex: 1,
    textAlign: 'center',
  },
});
