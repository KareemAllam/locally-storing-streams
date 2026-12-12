// PROTOTYPE. Writes into Downloads/<folder>, replacing the earlier version of the same file.
// Chromium only: hides the download pop-up while one of our files is written.
const downloadUi = async enabled => { try { await chrome.downloads.setUiOptions?.({ enabled }); } catch {} };

// Waits for the write to end, then takes it off the browser's download list. The file stays.
async function finishQuietly(id) {
  for (let i = 0; i < 1200; i++) {
    const [item] = await chrome.downloads.search({ id });
    if (item?.state === 'interrupted') throw new Error(`download stopped: ${item.error}`);
    if (item?.state === 'complete') return chrome.downloads.erase({ id });
    await new Promise(r => setTimeout(r, 250));
  }
}

async function saveFile(m) {
  try {
    // Without a type, the browser can rename the file to .txt.
    const type = { webm: 'video/webm', mkv: 'video/x-matroska', mka: 'audio/x-matroska' }[m.ext];
    if (!type) throw new Error('unexpected file type');
    const { folder = DEFAULT_FOLDER, sizes = {} } = await chrome.storage.local.get(['folder', 'sizes']);
    const dir = cleanFolder(folder);
    const name = cleanPart(String(m.name).replace(/[\\/]/g, ' '));
    let path = `${dir ? dir + '/' : ''}${name}.${m.ext}`;
    // Never replace a clearly bigger file, for example after the stored data was cleared.
    if (sizes[path] > m.blob.size * 1.05) path = path.replace(/\.(\w+)$/, ' (new).$1');
    const url = URL.createObjectURL(new Blob([m.blob], { type }));
    await downloadUi(false);
    try {
      const id = await chrome.downloads.download({ url, filename: path, conflictAction: 'overwrite', saveAs: false });
      await finishQuietly(id);
    } finally {
      await downloadUi(true);
    }
    setTimeout(() => URL.revokeObjectURL(url), 600000);
    await chrome.storage.local.set({ sizes: { ...sizes, [path]: m.blob.size } });
    return { path: `Downloads/${path}` };
  } catch (err) { return { error: err.message }; }
}
