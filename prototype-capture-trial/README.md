# PROTOTYPE: capture trial (throwaway)

Question: does copying what YouTube's player feeds its buffer give a usable saved copy? (issue #4)

## Install

1. Open `chrome://extensions` (or `edge://extensions`, `brave://extensions`).
2. Turn on **Developer mode**, choose **Load unpacked**, and pick the `extension` folder.
3. Open or reload YouTube. A green panel appears at the bottom left.

## Runs

1. Files go to `Downloads/YouTube copies`. To change the folder name, open the extension's
   **Details** > **Extension options**. In Chrome's Downloads settings, turn off
   **Ask where to save each file before downloading**.
2. Tick **Video** (picture and sound), **Audio** (sound only), or both.
3. Watch. Files are written 10 seconds after loading pauses, and once a minute during long loads.
   **Save now** writes straight away.

What is copied is stored in the browser, so watching another part of the same video later adds to
the same file. Parts never loaded are skipped over. A change of quality gives a separate part file.
Clearing YouTube's site data removes the stored copy data, not the saved files.

## Report back

Which of these worked: jumping around, reload then watch another part, automatic saving. If
something fails, send what the panel shows and press **Save log**. Remove the extension when done.
