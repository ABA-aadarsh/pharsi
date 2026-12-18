#!/usr/bin/env bash
# Build the release-mode Android E2E APK with embedded JavaScript and a
# throwaway CI signing key. The four PHARSI_* signing variables must be
# exported by the caller for this step only; values are never echoed.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

missing=0
for name in PHARSI_KEYSTORE_PATH PHARSI_KEYSTORE_PASSWORD PHARSI_KEY_ALIAS PHARSI_KEY_PASSWORD; do
  if [ -z "${!name:-}" ]; then
    echo "Missing required signing environment variable: $name" >&2
    missing=1
  fi
done
if [ "$missing" -ne 0 ]; then
  exit 1
fi
if [ ! -f "$PHARSI_KEYSTORE_PATH" ]; then
  echo "PHARSI_KEYSTORE_PATH does not point to a keystore file" >&2
  exit 1
fi

npx expo prebuild --platform android --clean
if [ -f android/gradlew ]; then
  chmod +x android/gradlew
fi
# Build only the emulator ABI for the throwaway E2E test APK. This keeps CI
# native compilation bounded; the signed release build keeps the phone ABIs
# (arm64-v8a and x86_64).
(cd android && ./gradlew assembleRelease --no-daemon --parallel -PreactNativeArchitectures=x86_64)
node scripts/verify-android-manifest.mjs

APK_SOURCE="android/app/build/outputs/apk/release/app-release.apk"
if [ ! -f "$APK_SOURCE" ]; then
  echo "Release APK was not produced at $APK_SOURCE" >&2
  exit 1
fi
mkdir -p dist
cp "$APK_SOURCE" dist/pharsi-e2e-test.apk
echo "Built dist/pharsi-e2e-test.apk"
