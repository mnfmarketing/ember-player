# Ember-32: the ebook reader.
say() { echo "== $*" | tee -a "$OUT/focus.txt"; }
webview() { adb shell dumpsys webviewupdate | grep -iE "current webview package|version" | head -3 | tee -a "$OUT/focus.txt"; }
webview

say "Home: Keep reading"
open_route home; sleep 3
adb shell input swipe 540 1600 540 700 400; sleep 2
shot f01-home-keep-reading 2

say "Books: the Ebooks filter"
open_route library; sleep 3
tap_text "Ebooks"; sleep 2
shot f02-library-ebooks 2
tap_text "Ebooks"; sleep 1

say "A book that is only an ebook"
open_route "book/demo-ebook-mobi"; sleep 3
shot f03-ebook-page 2

say "An audiobook with its ebook: the Read button"
open_route "book/demo-0"; sleep 3
shot f04-audiobook-read-button 2

say "Reading the EPUB"
open_route "read/demo-0"; sleep 12
shot f05-reader-epub 2
adb shell input tap 960 1200; sleep 3
shot f06-reader-next-page 1
adb shell input tap 540 1200; sleep 2
shot f07-reader-bars 1
tap_text "Text and page settings"; sleep 2
shot f08-reader-text-settings 1
adb shell input keyevent KEYCODE_BACK; sleep 2
adb shell input keyevent KEYCODE_BACK; sleep 2

say "Other formats"
for b in mobi fb2 cbz pdf; do
  open_route "read/demo-ebook-$b"; sleep 12
  shot f10-reader-$b 2
  adb shell input keyevent KEYCODE_BACK; sleep 2
done

say "The place is remembered: open the EPUB again"
open_route "read/demo-0"; sleep 12
shot f15-reader-epub-again 2
adb shell input keyevent KEYCODE_BACK; sleep 2
open_route "book/demo-0"; sleep 3
shot f16-audiobook-after-reading 2

say "Reader console messages"
adb logcat -d | grep -iE "chromium|Console|ember-reader" | tail -60 > "$OUT/reader-console.txt" || true
