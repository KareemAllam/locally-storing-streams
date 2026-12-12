// PROTOTYPE. Writes into Downloads/<folder>, replacing the earlier version of the same file.
addEventListener('message', async e => {
  const m = e.data;
  if (e.origin !== 'https://www.youtube.com' || m?.trial !== 'save') return;
  const reply = extra => e.source.postMessage({ trial: 'saved', id: m.id, ...extra }, e.origin);
  try {
    if (!['webm', 'mkv', 'mka'].includes(m.ext)) throw new Error('unexpected file type');
    const { folder = DEFAULT_FOLDER, sizes = {} } = await chrome.storage.local.get(['folder', 'sizes']);
    const dir = cleanFolder(folder);
    const name = cleanPart(String(m.name).replace(/[\\/]/g, ' '));
    let path = `${dir ? dir + '/' : ''}${name}.${m.ext}`;
    // Never replace a clearly bigger file, for example after the stored data was cleared.
    if (sizes[path] > m.blob.size * 1.05) path = path.replace(/\.(\w+)$/, ' (new).$1');
    // Without a type, Chrome can rename the file to .txt.
    const type = { webm: 'video/webm', mkv: 'video/x-matroska', mka: 'audio/x-matroska' }[m.ext];
    const url = URL.createObjectURL(new Blob([m.blob], { type }));
    await chrome.downloads.download({ url, filename: path, conflictAction: 'overwrite', saveAs: false });
    setTimeout(() => URL.revokeObjectURL(url), 600000);
    await chrome.storage.local.set({ sizes: { ...sizes, [path]: m.blob.size } });
    reply({ path: `Downloads/${path}` });
  } catch (err) { reply({ error: err.message }); }
});
