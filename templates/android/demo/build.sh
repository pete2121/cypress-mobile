#!/usr/bin/env bash
set -Eeuo pipefail
sdk="${1:?Android SDK directory required}"
tools="${sdk}/build-tools/${2:?Build tools version required}"
out="${3:?APK output path required}"
android_jar="${sdk}/platforms/android-34/android.jar"
src="$(cd "$(dirname "$0")" && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/classes" "$tmp/dex" "$(dirname "$out")"
javac -source 8 -target 8 -classpath "$android_jar" -d "$tmp/classes" "$src/MainActivity.java"
jar cf "$tmp/classes.jar" -C "$tmp/classes" .
"$tools/d8" --min-api 23 --lib "$android_jar" --output "$tmp/dex" "$tmp/classes.jar"
"$tools/aapt2" link -I "$android_jar" --manifest "$src/AndroidManifest.xml" -o "$tmp/unsigned.apk"
zip -q -j "$tmp/unsigned.apk" "$tmp/dex/classes.dex"
"$tools/zipalign" -f -p 4 "$tmp/unsigned.apk" "$tmp/aligned.apk"
# Ephemeral debug-test signing key, never for production use.
keytool -genkeypair -keystore "$tmp/demo.jks" -storepass android -keypass android \
  -alias androiddebugkey -dname "CN=Cypress Mobile Demo" -keyalg RSA -keysize 2048 -validity 3650 -noprompt
"$tools/apksigner" sign --ks "$tmp/demo.jks" --ks-pass pass:android --key-pass pass:android --out "$out" "$tmp/aligned.apk"
"$tools/apksigner" verify --verbose "$out"
