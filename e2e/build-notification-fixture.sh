#!/usr/bin/env bash
# Build the notification fixture APK used by the Message capture E2E flow.
# Uses only the Android SDK command-line tools and the JDK; no Gradle project
# or extra dependencies are required. The APK is signed with a throwaway
# keystore generated in a temp directory and deleted on exit.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
FIXTURE_DIR="$ROOT_DIR/e2e/fixture-app"
MANIFEST="$FIXTURE_DIR/AndroidManifest.xml"
SOURCE_FILE="$FIXTURE_DIR/src/com/pharsi/fixture/MainActivity.java"
OUTPUT_APK="$ROOT_DIR/dist/pharsi-fixture-source.apk"
PACKAGE_NAME="com.pharsi.fixture"
APP_LABEL="Pharsi Test Bank"

SDK_ROOT="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
if [ -z "$SDK_ROOT" ] || [ ! -d "$SDK_ROOT" ]; then
  echo "ANDROID_HOME or ANDROID_SDK_ROOT must point to an Android SDK directory" >&2
  exit 1
fi

if [ ! -f "$MANIFEST" ] || [ ! -f "$SOURCE_FILE" ]; then
  echo "Fixture app sources are missing under $FIXTURE_DIR" >&2
  exit 1
fi

# Pick the newest installed platform android.jar and newest build-tools dir.
PLATFORM_DIRS=("$SDK_ROOT"/platforms/android-*/)
if [ ! -d "${PLATFORM_DIRS[0]:-}" ]; then
  echo "No Android platform found under $SDK_ROOT/platforms" >&2
  exit 1
fi
PLATFORM_DIR="$(printf '%s\n' "${PLATFORM_DIRS[@]%/}" | sort -V | tail -n 1)"
ANDROID_JAR="$PLATFORM_DIR/android.jar"
if [ ! -f "$ANDROID_JAR" ]; then
  echo "android.jar not found in $PLATFORM_DIR" >&2
  exit 1
fi

BUILD_TOOLS_DIRS=("$SDK_ROOT"/build-tools/*/)
if [ ! -d "${BUILD_TOOLS_DIRS[0]:-}" ]; then
  echo "No Android build-tools found under $SDK_ROOT/build-tools" >&2
  exit 1
fi
BUILD_TOOLS_DIR="$(printf '%s\n' "${BUILD_TOOLS_DIRS[@]%/}" | sort -V | tail -n 1)"
AAPT2="$BUILD_TOOLS_DIR/aapt2"
D8="$BUILD_TOOLS_DIR/d8"
ZIPALIGN="$BUILD_TOOLS_DIR/zipalign"
APKSIGNER="$BUILD_TOOLS_DIR/apksigner"

for tool in "$AAPT2" "$D8" "$ZIPALIGN" "$APKSIGNER"; do
  if [ ! -x "$tool" ]; then
    echo "Required Android build tool not found: $tool" >&2
    exit 1
  fi
done
for command_name in javac keytool zip; do
  if ! command -v "$command_name" >/dev/null 2>&1; then
    echo "Required command not found on PATH: $command_name" >&2
    exit 1
  fi
done

TMP_DIR="$(mktemp -d)"
cleanup() {
  rm -rf "$TMP_DIR"
}
trap cleanup EXIT

CLASSES_DIR="$TMP_DIR/classes"
DEX_DIR="$TMP_DIR/dex"
mkdir -p "$CLASSES_DIR" "$DEX_DIR"

echo "Compiling fixture activity against $ANDROID_JAR"
javac -source 8 -target 8 -Xlint:-options \
  -bootclasspath "$ANDROID_JAR" \
  -d "$CLASSES_DIR" \
  "$SOURCE_FILE"

mapfile -t CLASS_FILES < <(find "$CLASSES_DIR" -type f -name '*.class' | sort)
if [ "${#CLASS_FILES[@]}" -eq 0 ]; then
  echo "javac produced no class files" >&2
  exit 1
fi

"$D8" --min-api 26 --lib "$ANDROID_JAR" --output "$DEX_DIR" "${CLASS_FILES[@]}"
if [ ! -f "$DEX_DIR/classes.dex" ]; then
  echo "d8 did not produce classes.dex" >&2
  exit 1
fi

UNSIGNED_APK="$TMP_DIR/unsigned.apk"
"$AAPT2" link \
  -o "$UNSIGNED_APK" \
  --manifest "$MANIFEST" \
  -I "$ANDROID_JAR" \
  --min-sdk-version 26 \
  --target-sdk-version 35 \
  --version-code 1 \
  --version-name 1.0

(cd "$DEX_DIR" && zip -q "$UNSIGNED_APK" classes.dex)

ALIGNED_APK="$TMP_DIR/aligned.apk"
"$ZIPALIGN" -f 4 "$UNSIGNED_APK" "$ALIGNED_APK"

KEYSTORE="$TMP_DIR/fixture-ci.keystore"
KEYSTORE_PASSWORD="pharsi-fixture-ci-only"
keytool -genkeypair -noprompt \
  -keystore "$KEYSTORE" \
  -storetype PKCS12 \
  -alias fixture \
  -keyalg RSA -keysize 2048 -validity 30 \
  -storepass "$KEYSTORE_PASSWORD" \
  -keypass "$KEYSTORE_PASSWORD" \
  -dname "CN=Pharsi Fixture CI, OU=CI, O=Pharsi, C=NP"

mkdir -p "$(dirname "$OUTPUT_APK")"
rm -f "$OUTPUT_APK"
"$APKSIGNER" sign \
  --ks "$KEYSTORE" \
  --ks-key-alias fixture \
  --ks-pass "pass:$KEYSTORE_PASSWORD" \
  --key-pass "pass:$KEYSTORE_PASSWORD" \
  --v2-signing-enabled true \
  --v3-signing-enabled true \
  --out "$OUTPUT_APK" \
  "$ALIGNED_APK"

"$APKSIGNER" verify --verbose "$OUTPUT_APK"

BADGING="$("$AAPT2" dump badging "$OUTPUT_APK")"
if ! printf '%s\n' "$BADGING" | grep -Fq "package: name='$PACKAGE_NAME'"; then
  echo "Fixture APK package name check failed" >&2
  printf '%s\n' "$BADGING" >&2
  exit 1
fi
if ! printf '%s\n' "$BADGING" | grep -Fq "$APP_LABEL"; then
  echo "Fixture APK application label check failed" >&2
  printf '%s\n' "$BADGING" >&2
  exit 1
fi

echo "Built $OUTPUT_APK ($PACKAGE_NAME, label $APP_LABEL)"
