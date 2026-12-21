#!/usr/bin/env bash
set -euo pipefail

APP_URL="${1:-}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

if ! command -v java >/dev/null 2>&1; then
  echo "Error: JDK 17 is not installed. Please install JDK 17 first."
  exit 1
fi

if ! command -v gradle >/dev/null 2>&1; then
  echo "Error: Gradle is not installed. Install Gradle 8.9+ or open this folder in Android Studio."
  exit 1
fi

if [ -n "$APP_URL" ]; then
  if [[ ! "$APP_URL" =~ ^https:// ]]; then
    echo "Error: App URL must start with https://"
    exit 1
  fi
  APP_URL_ENV="$APP_URL" node -e '
    const fs = require("fs");
    const u = new URL(process.env.APP_URL_ENV.trim());
    const homeUrl = u.origin + (u.pathname === "/" ? "/" : u.pathname);
    const host = u.hostname;
    const gPath = "app/build.gradle";
    const mPath = "app/src/main/AndroidManifest.xml";
    fs.writeFileSync(gPath, fs.readFileSync(gPath, "utf8").replace(/https:\/\/businesshisab\.pages\.dev\//g, homeUrl), "utf8");
    fs.writeFileSync(mPath, fs.readFileSync(mPath, "utf8").replace(/businesshisab\.pages\.dev/g, host), "utf8");
    console.log("Configured APP_HOME_URL:", homeUrl);
  '
fi

gradle --no-daemon assembleDebug

mkdir -p "$SCRIPT_DIR/output"
cp "$SCRIPT_DIR/app/build/outputs/apk/debug/app-debug.apk" "$SCRIPT_DIR/output/SeraBusinessHub-debug.apk"

echo ""
echo "APK built successfully:"
echo "  $SCRIPT_DIR/output/SeraBusinessHub-debug.apk"
