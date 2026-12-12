// PROTOTYPE. Chromium: writes into the chosen folder. Firefox: saves into Downloads.
const isFirefox = chrome.runtime.getURL('').startsWith('moz-extension:');
if (!isFirefox) importScripts('common.js', 'fs.js'); // Firefox loads its scripts from the manifest

chrome.runtime.onMessage.addListener((m, sender, reply) => {
  if (m?.trial !== 'save') return;
  (isFirefox ? saveFile(m) : writeToFolder(m)).then(reply, err => reply({ error: err.message }));
  return true;
});
