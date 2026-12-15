#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
root="$(cd ../../.. && pwd)"
tools="${ANDROID_BUILD_TOOLS:-${ANDROID_HOME:-}/build-tools/35.0.0}"
platform="${ANDROID_PLATFORM:-${ANDROID_HOME:-}/platforms/android-35/android.jar}"
test -f "$platform" && test -x "$tools/d8" || { echo 'Configure o Android SDK 35.' >&2; exit 1; }
mkdir -p build "$root/release"
tmp="$(mktemp -d "$PWD/build/apk.XXXXXXXX")"
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/res/drawable-nodpi" "$tmp/classes" "$tmp/dex"
cp "$root/public/icon-192.png" "$tmp/res/drawable-nodpi/icon.png"
cp "$root/public/santa-scan-logo.png" "$tmp/res/drawable-nodpi/logo.png"
"$tools/aapt2" compile --dir "$tmp/res" -o "$tmp/res.zip"
"$tools/aapt2" link -I "$platform" --manifest AndroidManifest.xml --java "$tmp" -o "$tmp/app.apk" "$tmp/res.zip"
java -m jdk.compiler/com.sun.tools.javac.Main -source 8 -target 8 -Xlint:-options -encoding UTF-8 -bootclasspath "$tools/core-lambda-stubs.jar:$platform" -d "$tmp/classes" "$tmp/br/com/santaprint/scan/ricoh/R.java" src/br/com/santaprint/scan/*.java
"$tools/d8" --min-api 17 --lib "$platform" --output "$tmp/dex" "$tmp"/classes/br/com/santaprint/scan/*.class "$tmp"/classes/br/com/santaprint/scan/ricoh/*.class
(cd "$tmp/dex" && "$tools/aapt" add "$tmp/app.apk" classes.dex >/dev/null)
"$tools/zipalign" -f -p 4 "$tmp/app.apk" "$tmp/aligned.apk"
export TEST_PASSWORD
TEST_PASSWORD="$(openssl rand -hex 24)"
keytool -genkeypair -noprompt -keystore "$tmp/test.p12" -storepass:env TEST_PASSWORD -keypass:env TEST_PASSWORD \
  -alias teste -keyalg RSA -keysize 3072 -validity 3650 -dname 'CN=Santa Scan Teste' 2>/dev/null
out="$root/release/SantaScan-Ricoh-MP501-0.1.0-teste.apk"
"$tools/apksigner" sign --ks "$tmp/test.p12" --ks-pass env:TEST_PASSWORD --ks-key-alias teste \
  --v1-signing-enabled true --v2-signing-enabled true --v3-signing-enabled true --v4-signing-enabled false --out "$out" "$tmp/aligned.apk"
"$tools/zipalign" -c -p 4 "$out"
"$tools/apksigner" verify --min-sdk-version 17 --verbose --print-certs "$out"
"$tools/aapt" dump badging "$out" | sed -n "1,20p"
