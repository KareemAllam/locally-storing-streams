# PROTOTYPE: capture trial (throwaway)

Question: does copying what YouTube's player feeds its buffer give a usable saved copy? (issue #4)

## Install

1. Open `chrome://extensions` (or `edge://extensions`, `brave://extensions`).
2. Turn on **Developer mode**, choose **Load unpacked**, and pick the `extension` folder.
3. Open or reload YouTube. A green panel appears at the bottom left.

## Runs

Use a short video (3 to 5 minutes). Tick **Video** (one file with picture and sound), **Audio**
(sound only), or both. Reload the page between runs. After each run press **Save files**, then
**Save log**, and allow multiple downloads.

1. Clean: watch from start to end, touching nothing.
2. Messy: skip ahead, go back, change quality halfway.
3. Ad: a video that shows an ad.

## Report back

For each run: the `log.json` file, whether the saved file played with picture and sound in step,
and what happened where you skipped. Remove the extension when you have finished.
