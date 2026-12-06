# Ember-35: the player bar and slide-up player (unfolded), the player in the reader (tap the
# middle to show or hide it, like Kindle), and finished books leaving Home's top card.
say() { echo "== $*" | tee -a "$OUT/focus.txt"; }
adb shell input keyevent KEYCODE_BACK; sleep 2

say "Folded: reading. The bars and mini player hide after a moment"
open_route "read/demo-0"; sleep 12
shot f01-folded-reading 1
say "Tap the middle: bars and mini player show"
adb shell input tap 540 1100; sleep 2
shot f02-folded-reading-player 1
say "Tap again: all hidden"
adb shell input tap 540 1100; sleep 2
shot f03-folded-reading-hidden 1
adb shell input keyevent KEYCODE_BACK; sleep 2

say "Unfolded: the bar along the bottom"
adb shell wm size 1968x2184
adb shell wm density 380
sleep 4
open_route home; shot f04-unfolded-home-bar 5
open_route library; shot f05-unfolded-library-bar 4
say "Tap the bar: the player slides up"
adb shell input tap 500 2040; sleep 3
shot f06-unfolded-sheet 1
adb shell input keyevent KEYCODE_BACK; sleep 2
shot f07-unfolded-sheet-closed 1
say "The player route opens the sheet too"
open_route player; shot f08-unfolded-sheet-route 4
adb shell input keyevent KEYCODE_BACK; sleep 2
say "A book's page beside the library keeps the bar"
tap_text "Frankenstein"; shot f09-unfolded-book-page-bar 4
adb shell input keyevent KEYCODE_BACK; sleep 2

say "Unfolded: reading"
open_route "read/demo-0"; sleep 12
shot f10-unfolded-reading 1
adb shell input tap 984 1000; sleep 2
shot f11-unfolded-reading-player 1
adb shell input tap 984 1000; sleep 2
shot f12-unfolded-reading-hidden 1
adb shell input keyevent KEYCODE_BACK; sleep 2

say "A finished book leaves Home's top card"
adb shell input keyevent KEYCODE_MEDIA_PAUSE; sleep 2
open_route home; shot f13-home-before-finished 4
open_route library; sleep 3
long_press_text "Pride and Prejudice"; sleep 3
tap_text "Mark as finished"; sleep 3
open_route home; shot f14-home-after-finished 4
adb shell wm size reset
adb shell wm density reset
sleep 3
open_route home; shot f15-folded-home-after-finished 4
