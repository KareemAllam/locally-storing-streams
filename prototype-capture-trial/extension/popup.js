// PROTOTYPE. The toolbar popup.
const $ = id => document.getElementById(id);
const show = (id, text) => { $(id).textContent = text; };
$('version').textContent = `v${chrome.runtime.getManifest().version}`;

chrome.storage.local.get(['video', 'audio', 'badge', 'folder']).then(s => {
  $('video').checked = s.video ?? true;
  $('audio').checked = s.audio ?? false;
  $('badge').checked = s.badge ?? true;
  $('folder').value = s.folder ?? DEFAULT_FOLDER;
});
for (const id of ['video', 'audio', 'badge']) $(id).onchange = () => chrome.storage.local.set({ [id]: $(id).checked });
$('folder').onchange = () => {
  $('folder').value = cleanFolder($('folder').value);
  chrome.storage.local.set({ folder: $('folder').value });
};

const ask = async what => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return chrome.tabs.sendMessage(tab.id, { popup: what });
};

let armed = 0;
$('save').onclick = () => ask('save');
$('log').onclick = () => ask('log');
$('forget').onclick = () => {
  if (Date.now() - armed > 4000) { armed = Date.now(); show('forget', 'Click again to forget'); return; }
  armed = 0;
  ask('forget');
};

async function refresh() {
  const s = await ask('state').catch(() => null);
  if (!armed || Date.now() - armed > 4000) show('forget', 'Forget video');
  for (const id of ['save', 'forget', 'log']) $(id).disabled = !s;
  let dot = '', line, detail = '';
  if (!s) line = 'Open or reload a YouTube video.';
  else {
    if (s.error) [dot, line] = ['bad', s.error];
    else if (!$('video').checked && !$('audio').checked) line = 'Off. Turn on Video or Audio.';
    else if (s.ad) [dot, line] = ['busy', 'Ad playing. Not captured.'];
    else if (s.saving || s.waiting) [dot, line] = ['busy', s.saving ? 'Saving…' : 'Capturing…'];
    else if (s.savedAt) [dot, line] = ['ok', `Saved at ${s.savedAt} (${s.savedMB} MB)`];
    else line = s.videoId ? 'Nothing captured yet.' : 'No video on this page.';
    detail = s.savedTo;
  }
  show('title', (s?.videoId && s.title) || 'Video Keeper');
  $('dot').className = dot;
  show('line', line);
  show('detail', detail);
}
refresh();
setInterval(refresh, 1000);
