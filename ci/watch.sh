#!/usr/bin/env bash
# Galaxy Watch app on a Wear OS emulator: installs it and screenshots its screens.
# There's no phone paired here, so the main screens use the app's demo mode.
set -x
APK="$1"
PKG=app.ember.audiobooks
ACT=$PKG/app.ember.wear.MainActivity
OUT=watch-out
mkdir -p "$OUT"
exec > >(tee "$OUT/run.txt") 2>&1
ADB_BIN="$(command -v adb)"
adb() { timeout 90 "$ADB_BIN" "$@"; }
shot() {
  sleep "${2:-4}"
  adb exec-out screencap -p > "$OUT/$1.png"
}
adb logcat -c
adb install -r "$APK" || exit 1
adb shell input keyevent KEYCODE_WAKEUP
adb shell am start -S -n "$ACT" --ez demo true
shot w1-now-playing 14
adb shell am start -S -n "$ACT" --ez demo true --es screen sleep
shot w2-sleep-timer 6
# Your books (from the phone; demo list here), a book, a saved book, storage.
adb shell am start -S -n "$ACT" --ez demo true --es screen home
shot w5-books 6
adb shell input swipe 220 360 220 120 300
shot w5b-books-more 3
adb shell am start -S -n "$ACT" --ez demo true --es screen book:demo-2
shot w6-book-on-phone 6
adb shell am start -S -n "$ACT" --ez demo true --es screen book:demo-watch
shot w7-book-saved 6
adb shell am start -S -n "$ACT" --ez demo true --es screen storage
shot w8-storage 6
# The watch's own player: plays the saved demo book here.
adb shell am start -S -n "$ACT" --ez demo true --es screen watch
shot w9-watch-player 8
adb shell dumpsys media_session | grep -E "package=app.ember|state=PlaybackState" | head -6 | tee "$OUT/watch-player.txt"
sleep 6
adb shell dumpsys media_session | grep -E "state=PlaybackState" | head -2 | tee -a "$OUT/watch-player.txt"
adb shell am start -n "$ACT" --ez demo true --es screen chapters
shot w10-chapters 5
adb shell am start -n "$ACT" --ez demo true --es screen speed
shot w11-speed 5
# Stop the watch player before the phone checks.
adb shell am force-stop $PKG
# Without a phone: it should say so rather than hang.
adb shell am start -S -n "$ACT"
shot w3-no-phone 12
# The tile: add it beside the watch face and show it (no phone here, so it says so).
adb shell am broadcast -a com.google.android.wearable.app.DEBUG_SURFACE --es operation add-tile --ecn component $PKG/app.ember.wear.EmberTileService || true
sleep 3
adb shell am broadcast -a com.google.android.wearable.app.DEBUG_SYSUI --es operation show-tile --ei index 0 || true
shot w4-tile 8
# The new icon in the watch's app list.
adb shell input keyevent KEYCODE_HOME; sleep 3
adb shell input keyevent KEYCODE_HOME; sleep 3
adb shell input swipe 225 400 225 100 300
shot w12-app-list 5
adb shell dumpsys window | grep -E "mCurrentFocus" > "$OUT/focus.txt" || true
adb logcat -d > "$OUT/logcat.txt"
grep -E "FATAL EXCEPTION|AndroidRuntime: (FATAL|Process)" -A 25 "$OUT/logcat.txt" > "$OUT/crashes.txt" || true
ls -la "$OUT"
