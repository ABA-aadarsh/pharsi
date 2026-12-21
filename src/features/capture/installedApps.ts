/**
 * Installed-app ordering and watched-row shaping shared by the capture
 * settings and Choose apps screens (capture spec §3, §3.1).
 */
import { OWN_PACKAGE_NAME } from '@/domain/capture';

export interface InstalledAppLike {
  readonly packageName: string;
  readonly label: string;
}

export interface WatchedAppRow {
  readonly packageName: string;
  readonly app: InstalledAppLike | null;
}

export function compareCodeUnits(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

/** Alphabetical by lowercased label, then package name; own package excluded. */
export function prepareInstalledApps(
  apps: readonly InstalledAppLike[],
): readonly InstalledAppLike[] {
  return apps
    .filter((app) => app.packageName !== OWN_PACKAGE_NAME)
    .slice()
    .sort((left, right) => {
      const byLabel = compareCodeUnits(left.label.toLowerCase(), right.label.toLowerCase());
      return byLabel !== 0 ? byLabel : compareCodeUnits(left.packageName, right.packageName);
    });
}

/**
 * Installed saved sources first (label sort), followed by packages missing on
 * this phone sorted by package name.
 */
export function buildWatchedRows(
  configuredPackages: readonly string[],
  installedApps: readonly InstalledAppLike[],
): readonly WatchedAppRow[] {
  const installedByPackage = new Map<string, InstalledAppLike>(
    installedApps.map((app) => [app.packageName, app]),
  );
  const installedRows: { readonly packageName: string; readonly app: InstalledAppLike }[] = [];
  const missingPackages: string[] = [];

  for (const packageName of configuredPackages) {
    const app = installedByPackage.get(packageName);
    if (app !== undefined) {
      installedRows.push({ packageName, app });
    } else {
      missingPackages.push(packageName);
    }
  }

  installedRows.sort((left, right) => {
    const byLabel = compareCodeUnits(left.app.label.toLowerCase(), right.app.label.toLowerCase());
    return byLabel !== 0 ? byLabel : compareCodeUnits(left.packageName, right.packageName);
  });
  missingPackages.sort(compareCodeUnits);

  return [
    ...installedRows.map((row) => ({ packageName: row.packageName, app: row.app })),
    ...missingPackages.map((packageName) => ({ packageName, app: null })),
  ];
}
