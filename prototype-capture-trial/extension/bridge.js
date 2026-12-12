// PROTOTYPE. Connects the script on the YouTube page with the extension: settings, popup and saving.
(() => {
  const root = chrome.runtime.getURL('');
  const firefox = root.startsWith('moz-extension:');
  const origin = root.slice(0, -1);
  let state = null, frame = null;
  const toPage = msg => window.postMessage(msg, location.origin);

  const saver = () => frame ??= new Promise(resolve => {
    const f = document.createElement('iframe');
    f.src = root + 'saver.html';
    f.style.display = 'none';
    f.onload = () => resolve(f);
    document.documentElement.append(f);
  });

  const sendSettings = async () => {
    const { video = true, audio = false, badge = true } = await chrome.storage.local.get(['video', 'audio', 'badge']);
    toPage({ trial: 'settings', video, audio, badge });
  };
  chrome.storage.onChanged.addListener(sendSettings);

  addEventListener('message', async e => {
    const m = e.data;
    if (e.source === window) {
      if (m?.trial === 'hello') sendSettings();
      else if (m?.trial === 'state') state = m.state;
      else if (m?.trial === 'save') {
        if (!firefox) return (await saver()).contentWindow.postMessage(m, origin);
        const copy = { trial: 'save', id: m.id, name: m.name, ext: m.ext, blob: m.blob };
        chrome.runtime.sendMessage(copy)
          .then(r => toPage({ trial: 'saved', id: copy.id, ...r }))
          .catch(err => toPage({ trial: 'saved', id: copy.id, error: err.message }));
      }
    } else if (!firefox && e.origin === origin && m?.trial === 'saved') toPage({ ...m });
  });

  // The popup asks for the current state and sends button presses.
  chrome.runtime.onMessage.addListener((m, sender, reply) => {
    if (m?.popup === 'state') reply(state);
    else if (m?.popup) { toPage({ trial: 'command', command: m.popup }); reply(true); }
  });
})();
