/**
 * Settings Appearance card (UX §5.7, FR-071): System/Light/Dark segmented
 * control. Selection saves immediately through the settings service and
 * updates ThemeProvider/system bars; a failed save reverts the selection and
 * shows an inline ErrorNotice.
 */
import { useRef, useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import { en } from '@/copy/en';
import type { IncidentNoticeView } from '@/copy/presenters';
import { fireAndForget } from '@/core/event-action';
import type { ThemePreference } from '@/design/tokens';
import { useTheme, useTypography } from '@/design/theme';
import { spacing } from '@/design/tokens';
import { useBootstrap } from '@/providers/bootstrap-context';
import { useIncidentSheet } from '@/providers/IncidentSheetProvider';
import { incidentViewFromUnknown } from '@/providers/query';
import { Card } from '@/ui/Card';
import { ErrorNotice } from '@/ui/ErrorNotice';
import { SegmentedControl } from '@/ui/SegmentedControl';
import { noticeFromServiceError } from './service-error';

function isThemePreference(value: string): value is ThemePreference {
  return value === 'system' || value === 'light' || value === 'dark';
}

export function AppearanceCard() {
  const theme = useTheme();
  const type = useTypography();
  const colors = theme.colors;
  const { themePreference, setThemePreference } = useBootstrap();
  const { openIncident } = useIncidentSheet();

  const [pendingTheme, setPendingTheme] = useState<ThemePreference | null>(null);
  const [errorView, setErrorView] = useState<IncidentNoticeView | null>(null);
  const busyRef = useRef(false);

  const changeThemeAsync = async (value: ThemePreference): Promise<void> => {
    busyRef.current = true;
    setPendingTheme(value);
    setErrorView(null);
    try {
      const result = await setThemePreference(value);
      if (!result.ok) {
        const notice = noticeFromServiceError(result.error);
        if (notice !== null) setErrorView(notice);
      }
    } finally {
      busyRef.current = false;
      setPendingTheme(null);
    }
  };

  const handleRejected = (error: unknown): void => {
    busyRef.current = false;
    setPendingTheme(null);
    setErrorView(incidentViewFromUnknown(error));
  };

  const handleThemeChange = (value: string): void => {
    if (!isThemePreference(value)) return;
    if (busyRef.current) return;
    fireAndForget(changeThemeAsync(value), handleRejected);
  };
  const selectedTheme = pendingTheme ?? themePreference;

  return (
    <Card testID="settings-appearance-card" style={styles.card}>
      <Text style={[type.label, { color: colors.textPrimary }]}>{en.settings.theme.label}</Text>
      <SegmentedControl
        accessibilityLabel={en.settings.theme.label}
        value={selectedTheme}
        onChange={handleThemeChange}
        options={[
          {
            value: 'system',
            label: en.settings.theme.system,
            testID: 'settings-theme-system',
          },
          {
            value: 'light',
            label: en.settings.theme.light,
            testID: 'settings-theme-light',
          },
          {
            value: 'dark',
            label: en.settings.theme.dark,
            testID: 'settings-theme-dark',
          },
        ]}
      />
      {errorView !== null ? (
        <ErrorNotice
          view={errorView}
          onDetails={() => {
            openIncident(errorView);
          }}
        />
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: spacing.md,
  },
});
