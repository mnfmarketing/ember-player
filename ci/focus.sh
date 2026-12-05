# Ember-34: the new app icon (navy, headphones, flame, open book).
say() { echo "== $*" | tee -a "$OUT/focus.txt"; }

say "App list: the new icon"
adb shell input keyevent KEYCODE_HOME; sleep 3
adb shell input swipe 540 1900 540 500 400; sleep 3
shot f01-app-list 2
long_press_text "Ember" >/dev/null 2>&1 || true
shot f02-icon-shortcuts 2
adb shell input keyevent KEYCODE_BACK; sleep 1

say "Home screen: put Ember on it and look"
adb shell input keyevent KEYCODE_HOME; sleep 2
shot f03-home 2

say "Opening Ember: the splash uses the new icon"
adb shell am force-stop $PKG; sleep 1
adb shell monkey -p $PKG -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1
adb exec-out screencap -p > "$OUT/f04-splash.png"
shot f05-opened 4
