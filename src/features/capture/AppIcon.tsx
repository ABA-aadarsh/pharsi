/**
 * App icon with a base64 PNG data URI loaded lazily through the capture
 * service, falling back to a rounded tile with the first label letter.
 * A module-level cache avoids refetching icons across repeated mounts; failed
 * or missing icons are cached as null and never break the row.
 */
import { useEffect, useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import { fireAndForget } from '@/core/event-action';
import { useTheme, useTypography } from '@/design/theme';
import { radii } from '@/design/tokens';
import { useBootstrap } from '@/providers/bootstrap-context';

const appIconCache = new Map<string, string | null>();

/** Clear the module-level icon cache (used by tests). */
export function clearAppIconCache(): void {
  appIconCache.clear();
}

export interface AppIconProps {
  readonly packageName: string;
  readonly label: string;
  readonly size: number;
  readonly imageTestID: string;
  readonly fallbackTestID: string;
}

function fallbackLetter(label: string, packageName: string): string {
  const source = label.trim().length > 0 ? label.trim() : packageName.trim();
  const first = source.charAt(0);
  return first.toUpperCase();
}

export function AppIcon({ packageName, label, size, imageTestID, fallbackTestID }: AppIconProps) {
  const { services } = useBootstrap();
  const theme = useTheme();
  const type = useTypography();
  const colors = theme.colors;
  const [iconBase64, setIconBase64] = useState<string | null>(
    () => appIconCache.get(packageName) ?? null,
  );

  useEffect(() => {
    if (appIconCache.has(packageName)) return undefined;
    let active = true;
    const load = async (): Promise<void> => {
      const result = await services.capture.getAppIcon(packageName, {
        source: 'capture',
        trigger: 'screen_load',
      });
      const value = result.ok ? result.value : null;
      appIconCache.set(packageName, value);
      if (active) setIconBase64(value);
    };
    fireAndForget(load(), () => {
      appIconCache.set(packageName, null);
      if (active) setIconBase64(null);
    });
    return () => {
      active = false;
    };
  }, [packageName, services]);

  if (iconBase64 !== null) {
    return (
      <Image
        testID={imageTestID}
        source={{ uri: `data:image/png;base64,${iconBase64}` }}
        accessible={false}
        resizeMode="cover"
        style={[styles.image, { width: size, height: size }]}
      />
    );
  }

  return (
    <View
      testID={fallbackTestID}
      style={[
        styles.fallback,
        {
          width: size,
          height: size,
          backgroundColor: colors.surfaceMuted,
        },
      ]}
    >
      <Text style={[type.label, { color: colors.textSecondary }]}>
        {fallbackLetter(label, packageName)}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  image: {
    borderRadius: radii.badge,
  },
  fallback: {
    borderRadius: radii.badge,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
