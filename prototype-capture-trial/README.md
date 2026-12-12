# PROTOTYPE: Video Keeper capture trial (throwaway)

Question: does copying what YouTube's player is given produce a usable saved copy? (issue #4)

## Install

**Chrome, Edge, Brave, Opera (version 148 or later):** open the extensions page, turn on
**Developer mode**, choose **Load unpacked** and pick the `extension` folder. Pin it to the toolbar.

**Firefox 128 or later:** open `about:debugging#/runtime/this-firefox`, choose
**Load Temporary Add-on** and pick `extension/manifest.json`. Firefox removes temporary
add-ons when it closes. If nothing is captured, open `about:addons`, select the add-on and
allow it to access youtube.com under **Permissions**.

Reload any open YouTube tab afterwards.

## Use

Click the toolbar icon to see the status and to set:

- **Video** and/or **Audio**.
- **Save every N minutes of watching.** Pauses, loading and ads are not counted. A save also
  happens when a video ends or you switch to another one.
- **Where to save.** A folder inside Downloads, or (Chromium only) **Choose another folder…**.

**Save now** writes straight away. Turn off your browser's "always ask where to save" setting.

## Report back

The browser used and anything that did not work. Say what the popup shows and use
**Download debug log**.
