# PROTOTYPE: Video Keeper capture trial (throwaway)

Question: does copying what YouTube's player is given produce a usable saved copy? (issue #4)

## Install

**Chrome, Edge, Brave, Opera:** open the extensions page, turn on **Developer mode**,
choose **Load unpacked** and pick the `extension` folder. Pin it to the toolbar.

**Firefox 128 or later:** open `about:debugging#/runtime/this-firefox`, choose
**Load Temporary Add-on** and pick `extension/manifest.json`. Firefox removes temporary
add-ons when it closes. If nothing is captured, open `about:addons`, select the add-on and
allow it to access youtube.com under **Permissions**.

Reload any open YouTube tab afterwards.

## Use

Watch as usual. Click the toolbar icon to see the status, choose Video and/or Audio, and set the
folder inside Downloads. Turn off your browser's "always ask where to save" download setting.

## Report back

The browser used, and whether saving, jumping around and reload-then-continue worked. If
something fails, say what the popup shows and use **Download debug log**.
