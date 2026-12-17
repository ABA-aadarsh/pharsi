import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { ThemeProvider, useTheme } from '@/design/theme';

function RootNavigator() {
  const theme = useTheme();
  return (
    <>
      <StatusBar style={theme.isDark ? 'light' : 'dark'} />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: theme.colors.background },
        }}
      />
    </>
  );
}

/**
 * Phase 0 placeholder root layout. Later phases replace the simple system
 * preference with the persisted bootstrap gate (fonts, database, onboarding,
 * recovery, and reminder observer).
 */
export default function RootLayout() {
  return (
    <ThemeProvider preference="system">
      <RootNavigator />
    </ThemeProvider>
  );
}
