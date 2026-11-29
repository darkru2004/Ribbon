#!/usr/bin/env bash
set -euo pipefail

if [[ $# != 3 ]]; then
    echo "Usage: $0 ICON.png SIGNING_KEYSTORE OUTPUT.apk" >&2
    exit 2
fi

source_dir=$(cd "$(dirname "$0")" && pwd)
build_tools="${RIBBON_BUILD_TOOLS:-${ANDROID_HOME:?Set ANDROID_HOME}/build-tools/35.0.0}"
android_jar="${RIBBON_ANDROID_JAR:-${ANDROID_HOME:?Set ANDROID_HOME}/platforms/android-35/android.jar}"
icon=$1
keystore=$2
output=$3
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

cp -R "$source_dir/res" "$work/res"
for entry in mdpi:48 hdpi:72 xhdpi:96 xxhdpi:144 xxxhdpi:192; do
    density=${entry%:*}
    size=${entry#*:}
    mkdir -p "$work/res/drawable-$density"
    convert "$icon" -auto-orient -resize "${size}x${size}" -gravity center \
        -background none -extent "${size}x${size}" "PNG32:$work/res/drawable-$density/ribbon_icon.png"
done
"$build_tools/aapt2" compile --dir "$work/res" -o "$work/resources.zip"
"$build_tools/aapt2" link -I "$android_jar" --manifest "$source_dir/AndroidManifest.xml" \
    -o "$work/resources.apk" "$work/resources.zip"

mkdir -p "$work/classes" "$work/dex"
sources=("$source_dir/src/kr/ribbonatelier/app/"*.java)
javac -source 17 -target 17 -classpath "$android_jar" -d "$work/classes" "${sources[@]}"
jar_tool=$(command -v jar || true)
if [[ -n "$jar_tool" ]]; then
    "$jar_tool" -cf "$work/classes.jar" -C "$work/classes" .
else
    (cd "$work/classes" && zip -qr "$work/classes.jar" .)
fi
"$build_tools/d8" --min-api 23 --lib "$android_jar" --output "$work/dex" "$work/classes.jar"
zip -qj "$work/resources.apk" "$work/dex/classes.dex"
"$build_tools/zipalign" -f 4 "$work/resources.apk" "$work/aligned.apk"
"$build_tools/apksigner" sign --ks "$keystore" --ks-key-alias ribbon \
    --out "$output" "$work/aligned.apk"
"$build_tools/apksigner" verify --verbose "$output"
