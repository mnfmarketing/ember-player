# Ember-33: Add an ebook (Books +), with the audiobook it goes with suggested.
say() { echo "== $*" | tee -a "$OUT/focus.txt"; }
adb push ci/fixtures/pride.epub /sdcard/Download/Pride-and-Prejudice.epub > /dev/null
adb push ci/fixtures/lantern.epub /sdcard/Download/Lantern-Thief.epub > /dev/null

pick() {
  # The system file picker: the file if it's showing (it remembers the last folder), else open Downloads first.
  sleep 4
  shot "$2-picker" 1
  if tap_text "$1*" | grep -q "could not find"; then
    tap_text "Show roots"; sleep 2
    tap_text "last:Downloads"; sleep 3
    shot "$2-downloads" 1
    tap_text "$1*"
  fi
  sleep 6
}

say "Books + › Add an ebook: one that matches an audiobook"
open_route library; sleep 3
tap_text "Add books"; sleep 2
shot f01-add-menu 1
tap_text "Add an ebook"
pick "Pride-and-Prejudice" f02
shot f03-match-suggested 2
say "Attach it to the audiobook"
tap_text "Pride and Prejudice*"; sleep 5
shot f04-attached-book-page 2

say "One that matches nothing: its own book"
open_route library; sleep 3
tap_text "Add books"; sleep 2
tap_text "Add an ebook"
pick "Lantern-Thief" f05
shot f06-no-match 2
tap_text "Add as its own book"; sleep 5
shot f07-own-book 2
tap_text "Start reading"; sleep 12
shot f08-reading 2
adb shell input keyevent KEYCODE_BACK; sleep 2

say "Add the ebook from a book's long-press sheet"
open_route "book/demo-1"; sleep 3
shot f09-book-add-ebook-button 2
