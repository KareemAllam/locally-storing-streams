// PROTOTYPE. The page where a folder is chosen. It is a full tab because the popup closes when a file window opens.
const $ = id => document.getElementById(id);
const say = text => { $('status').textContent = text; };

async function refresh() {
  const dir = await getFolder();
  const access = dir ? await dir.queryPermission({ mode: 'readwrite' }) : null;
  $('current').textContent = dir ? `${dir.name}${access === 'granted' ? '' : ' (needs access)'}` : 'Downloads';
  $('again').hidden = !dir || access === 'granted';
  $('downloads').hidden = !dir;
}

$('choose').onclick = async () => {
  if (!window.showDirectoryPicker) return say('This browser cannot save to other folders. Brave blocks this unless you enable it.');
  try {
    const dir = await window.showDirectoryPicker({ mode: 'readwrite' });
    await setFolder(dir);
    say(`Done. New saves go to "${dir.name}".`);
  } catch (e) {
    say(e.name === 'AbortError' ? 'No folder was chosen.' : `Could not open the folder: ${e.message}`);
  }
  refresh();
};
$('again').onclick = async () => {
  await (await getFolder()).requestPermission({ mode: 'readwrite' });
  say('');
  refresh();
};
$('downloads').onclick = async () => { await setFolder(null); say(''); refresh(); };
refresh();
