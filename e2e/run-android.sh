#!/usr/bin/env bash
# Run Maestro Android E2E flows against a release-mode APK with embedded JS.
# Usage: e2e/run-android.sh [apk-path]
# Installs the APK, installs Maestro when missing, pushes synthetic fixtures,
# runs every top-level flow in e2e/flows, and collects synthetic artifacts.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

APK_PATH="${1:-${PHARSI_E2E_APK_PATH:-dist/pharsi-e2e-test.apk}}"
if [ ! -f "$APK_PATH" ]; then
  echo "APK not found: $APK_PATH" >&2
  exit 1
fi

ARTIFACTS_DIR="$ROOT_DIR/e2e-artifacts"
mkdir -p "$ARTIFACTS_DIR"

if ! command -v adb >/dev/null 2>&1; then
  echo "adb is required to install the APK and run Android E2E flows" >&2
  exit 1
fi

# The emulator occasionally drops its ADB transport after long UI runs. Wait
# for it to become responsive again before the next command or flow.
wait_for_device() {
  local attempt
  for attempt in $(seq 1 90); do
    if [ "$(adb get-state 2>/dev/null || true)" = "device" ] \
      && adb shell true >/dev/null 2>&1; then
      return 0
    fi
    adb reconnect offline >/dev/null 2>&1 || true
    sleep 1
  done
  echo "Android device is not online" >&2
  return 1
}

wait_for_device
adb install -r "$APK_PATH"

FIXTURE_APK="$ROOT_DIR/dist/pharsi-fixture-source.apk"
if [ -f "$FIXTURE_APK" ]; then
  adb install -r "$FIXTURE_APK"
  adb shell pm grant com.pharsi.fixture android.permission.POST_NOTIFICATIONS || true
else
  capture_flow_found=0
  for candidate in e2e/flows/09-*.yaml e2e/flows/09-*.yml; do
    if [ -e "$candidate" ]; then
      capture_flow_found=1
    fi
  done
  if [ "$capture_flow_found" -eq 1 ]; then
    echo "Fixture APK not found: $FIXTURE_APK (required by the capture flow in e2e/flows/09-*.yaml; build it with bash e2e/build-notification-fixture.sh)" >&2
    exit 1
  fi
fi

export PATH="$HOME/.maestro/bin:$PATH"
if ! command -v maestro >/dev/null 2>&1; then
  curl -Ls "https://get.maestro.mobile.dev" | bash
fi
maestro --version

if [ -d e2e/fixtures ]; then
  adb shell mkdir -p /sdcard/Download
  if [ -n "$(find e2e/fixtures -maxdepth 1 -type f -print -quit)" ]; then
    adb push e2e/fixtures/. /sdcard/Download/ >/dev/null
  fi
fi

collect_maestro_artifacts() {
  if [ -d "$HOME/.maestro/tests" ]; then
    mkdir -p "$ARTIFACTS_DIR/maestro"
    cp -R "$HOME/.maestro/tests/." "$ARTIFACTS_DIR/maestro/" 2>/dev/null || true
  fi
}

flows=()
while IFS= read -r flow; do
  flows+=("$flow")
done < <(find e2e/flows -maxdepth 1 -type f \( -name '*.yaml' -o -name '*.yml' \) | sort)

if [ "${#flows[@]}" -eq 0 ]; then
  echo "No Maestro flows found in e2e/flows" >&2
  exit 1
fi

# Pre-grant Pharsi notification permission and notification listener access
# before any flow runs. Flow 09 clears app state but system-level grants persist.
wait_for_device
adb shell settings put global hide_error_dialogs 1 || true
# Android 15's on-device notification assistant classifies bank alerts as
# sensitive and redacts their text for notification listeners; remove it in
# the emulator so the fixture notification reaches the listener unredacted.
if ! adb shell cmd notification disallow_assistant \
  com.google.android.as/com.google.android.apps.miphone.aiai.common.notification.service.AiAiNotificationAssistantService \
  >/dev/null 2>&1; then
  echo "Warning: could not disable the emulator notification assistant" >&2
fi
adb shell pm grant com.pharsi.app android.permission.POST_NOTIFICATIONS || true
allow_capture_listener() {
  if ! adb shell cmd notification allow_listener \
    com.pharsi.app/expo.modules.messagecapture.NotificationCaptureService; then
    echo "Failed to allow notification listener access for com.pharsi.app/expo.modules.messagecapture.NotificationCaptureService" >&2
    exit 1
  fi
  # The system notification service persists the listener policy off the main
  # thread (250 ms delay + policy file save), so poll secure settings instead
  # of reading once immediately after the command returns.
  local attempt listeners
  for attempt in $(seq 1 30); do
    listeners="$(adb shell settings get secure enabled_notification_listeners | tr -d '\r')"
    if printf '%s' "$listeners" | grep -q 'com.pharsi.app'; then
      echo "Enabled notification listeners: $listeners"
      return 0
    fi
    sleep 0.5
  done
  echo "Enabled notification listeners: $listeners"
  echo "Notification listener access was not granted to com.pharsi.app" >&2
  exit 1
}
allow_capture_listener

maestro_status=0
for flow in "${flows[@]}"; do
  flow_log="$ARTIFACTS_DIR/$(basename "$flow").log"
  wait_for_device
  if [[ "$(basename "$flow")" == 09-* ]]; then
    # clearState inside a Maestro flow also clears Notification access, so the
    # capture flow runs after a host-side clear and fresh grants instead.
    adb shell pm clear com.pharsi.app >/dev/null
    adb shell pm grant com.pharsi.app android.permission.POST_NOTIFICATIONS || true
    allow_capture_listener
  fi
  echo "Running $flow"
  if maestro test "$flow" 2>&1 | tee "$flow_log"; then
    continue
  fi
  latest_maestro_dir="$(ls -td "$HOME/.maestro/tests"/*/ 2>/dev/null | head -n 1 || true)"
  transport_dropped=0
  if grep -qE 'device offline|DeviceServerDied|device .* not found' "$flow_log"; then
    transport_dropped=1
  elif [ -n "$latest_maestro_dir" ] \
    && grep -rqE 'device offline|DeviceServerDied|device .* not found' \
      "$latest_maestro_dir" 2>/dev/null; then
    transport_dropped=1
  fi
  if [ "$transport_dropped" -eq 1 ]; then
    echo "ADB transport dropped during $flow; waiting and retrying once from clean state"
    sleep 2
    wait_for_device
    if maestro test "$flow" 2>&1 | tee "$flow_log"; then
      continue
    fi
  fi
  maestro_status=1
  break
done

collect_maestro_artifacts

if [ "$maestro_status" -ne 0 ]; then
  adb logcat -d > "$ARTIFACTS_DIR/logcat.txt" 2>/dev/null || true
  adb shell dumpsys notification --noredact > "$ARTIFACTS_DIR/dumpsys-notification.txt" 2>/dev/null || true
  adb shell dumpsys activity services com.pharsi.app > "$ARTIFACTS_DIR/dumpsys-services.txt" 2>/dev/null || true
  # Best-effort read of the app-private capture store on the userdebug emulator
  # image (synthetic fixture data only) to diagnose listener failures.
  if adb root >/dev/null 2>&1; then
    wait_for_device || true
    adb shell cat /data/data/com.pharsi.app/shared_prefs/pharsi_capture_native.xml \
      > "$ARTIFACTS_DIR/pharsi_capture_native.xml" 2>/dev/null || true
  fi
  exit "$maestro_status"
fi

wait_for_device
DOWNLOADS_DIR="${RUNNER_TEMP:-$ROOT_DIR}/e2e-downloads"
rm -rf "$DOWNLOADS_DIR"
mkdir -p "$DOWNLOADS_DIR" "$ARTIFACTS_DIR/diagnostics"
adb pull /sdcard/Download/. "$DOWNLOADS_DIR" >/dev/null 2>&1 || true

if [ -f scripts/verify-diagnostics-artifact.mjs ]; then
  found=0
  for file in "$DOWNLOADS_DIR"/pharsi-diagnostics-*.json; do
    [ -e "$file" ] || continue
    found=1
    node scripts/verify-diagnostics-artifact.mjs "$file"
    cp "$file" "$ARTIFACTS_DIR/diagnostics/"
  done
  if [ "$found" -ne 1 ]; then
    echo "No diagnostics export file found on device" >&2
    exit 1
  fi
fi

collect_maestro_artifacts
echo "Android E2E flows completed"
