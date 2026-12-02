# Ember-31: Settings › Playback › When other apps play sound.
say() { echo "== $*" | tee -a "$OUT/focus.txt"; }
say "The new setting"
open_route "settings/playback"; sleep 3
shot f01-playback-settings 1
say "Keep playing, then play a sound from another app: Ember should still be playing"
tap_text "Keep playing"; sleep 2
shot f02-keep-playing 1
open_route "player"; sleep 3
adb shell cmd media_session dispatch play > /dev/null 2>&1 || true
adb shell dumpsys audio | grep -A6 "Audio Focus stack" | tee -a "$OUT/focus.txt"
adb shell dumpsys media_session | grep -E "state=PlaybackState" | head -3 | tee -a "$OUT/focus.txt"
