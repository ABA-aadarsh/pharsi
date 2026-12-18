/**
 * Today check-in card (UX §5.2, FR-035): shown only when the route carries
 * `checkIn=1`. Uses a fixed surface with the listening mascot, live count, and
 * the three check-in actions. Done for today writes nothing to the database.
 */
import { StyleSheet, Text, View } from 'react-native';
import { en } from '@/copy/en';
import { checkinRecordedText } from '@/copy/format';
import { useTheme, useTypography } from '@/design/theme';
import { radii, spacing } from '@/design/tokens';
import { Button } from '@/ui/Button';
import { MascotBadge } from '@/ui/MascotBadge';

export interface CheckInCardProps {
  readonly recordCount: number;
  readonly onAddExpense: () => void;
  readonly onAddIncome: () => void;
  readonly onDone: () => void;
}

export function CheckInCard({ recordCount, onAddExpense, onAddIncome, onDone }: CheckInCardProps) {
  const theme = useTheme();
  const type = useTypography();
  const colors = theme.colors;
  const bodyText = recordCount === 0 ? en.today.checkin.empty : checkinRecordedText(recordCount);
  return (
    <View
      testID="today-checkin-card"
      style={[
        styles.card,
        {
          backgroundColor: colors.primaryContainer,
          borderRadius: radii.heroCard,
        },
      ]}
    >
      <MascotBadge
        pose="listen"
        size={88}
        accessibilityLabel={en.a11y.mascot.listen}
        testID="today-checkin-mascot"
        style={styles.mascot}
      />
      <Text accessibilityRole="header" style={[type.h3, { color: colors.onPrimaryContainer }]}>
        {en.today.checkin.title}
      </Text>
      <Text testID="today-checkin-body" style={[type.body, { color: colors.onPrimaryContainer }]}>
        {bodyText}
      </Text>
      <View style={styles.actions}>
        <Button
          label={en.today.checkin.addExpense}
          variant="primary"
          fullWidth
          onPress={onAddExpense}
          testID="today-add-expense-checkin"
        />
        <Button
          label={en.today.checkin.addIncome}
          variant="tonal"
          fullWidth
          onPress={onAddIncome}
          testID="today-add-income-checkin"
        />
        <Button
          label={en.today.checkin.done}
          variant="text"
          labelColor={colors.onPrimaryContainer}
          onPress={onDone}
          testID="today-checkin-done"
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    padding: spacing.xl,
    gap: spacing.md,
  },
  mascot: {
    alignSelf: 'center',
  },
  actions: {
    marginTop: spacing.xs,
    gap: spacing.sm,
  },
});
