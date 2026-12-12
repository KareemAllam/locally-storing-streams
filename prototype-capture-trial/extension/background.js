// PROTOTYPE, Firefox only: saves files sent by bridge.js. Chromium loads this file too but never uses it.
if (typeof saveFile === 'function') {
  chrome.runtime.onMessage.addListener((m, sender, reply) => {
    if (m?.trial !== 'save') return;
    saveFile(m).then(reply);
    return true;
  });
}
