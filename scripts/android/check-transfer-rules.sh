#!/usr/bin/env bash
# Checks in a finished APK that a phone transfer or cloud backup copies nothing
# from the app: the merged manifest and the compiled rule files, not the source.
#
# Usage: scripts/android/check-transfer-rules.sh <app.apk>
set -euo pipefail

APK="${1:?usage: check-transfer-rules.sh <app.apk>}"
SDK="${ANDROID_HOME:-$HOME/Android/Sdk}"
AAPT="$(ls -d "$SDK"/build-tools/*/aapt2 | sort -V | tail -1)"
DOMAINS="root file database sharedpref external device_root device_file device_database device_sharedpref"

fail() { echo "TRANSFER RULES MISSING — $1" >&2; exit 1; }

manifest="$("$AAPT" dump xmltree --file AndroidManifest.xml "$APK")"
resources="$("$AAPT" dump resources "$APK")"
grep -q 'android:allowBackup.*=false' <<<"$manifest" || fail "allowBackup is not false"
grep -q 'transferguard.TransferGuardProvider' <<<"$manifest" || fail "no TransferGuardProvider"

# Prints the compiled XML a manifest attribute points at (resource names are
# shortened in release builds, so follow the id).
rules_for() {
  local id file
  id="$(grep -oP "android:$1\(0x[0-9a-f]+\)=@\K0x[0-9a-f]+" <<<"$manifest" | head -1)"
  [ -n "$id" ] || fail "the manifest has no $1"
  file="$(grep -A3 "resource $id " <<<"$resources" | grep -oP '\(file\) \K\S+' | head -1)"
  [ -n "$file" ] || fail "$1 points at no file"
  "$AAPT" dump xmltree --file "$file" "$APK"
}

# Every domain must be excluded once per section, and nothing included.
check() {
  local rules="$1" sections="$2" domain count
  if grep -q 'E: include' <<<"$rules"; then fail "a rule file includes data"; fi
  for domain in $DOMAINS; do
    count="$(grep -c "domain=\"$domain\"" <<<"$rules" || true)"
    [ "$count" = "$sections" ] || fail "$domain is excluded $count of $sections times"
  done
}

extraction="$(rules_for dataExtractionRules)"
grep -q 'E: device-transfer' <<<"$extraction" || fail "no device-transfer section"
grep -q 'E: cloud-backup' <<<"$extraction" || fail "no cloud-backup section"
check "$extraction" 2
check "$(rules_for fullBackupContent)" 1

echo "TRANSFER RULES OK — $APK"
