// PROTOTYPE, Chromium only. The folder the user chose, remembered in the extension's own storage.
const idb = req => new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });
async function kv(mode) {
  const open = indexedDB.open('video-keeper', 1);
  open.onupgradeneeded = () => open.result.createObjectStore('kv');
  return (await idb(open)).transaction('kv', mode).objectStore('kv');
}
const getFolder = async () => idb((await kv('readonly')).get('folder'));
const setFolder = async handle => idb(handle ? (await kv('readwrite')).put(handle, 'folder') : (await kv('readwrite')).delete('folder'));

// Writes into the chosen folder. Returns { useDownloads } when there is no folder or no access.
async function writeToFolder(m) {
  const dir = await getFolder();
  if (!dir) return { useDownloads: true };
  if ((await dir.queryPermission({ mode: 'readwrite' })) !== 'granted') {
    return { useDownloads: true, warning: `No access to "${dir.name}". Open Choose folder. Saved to Downloads instead.` };
  }
  try {
    if (!['webm', 'mkv', 'mka'].includes(m.ext)) throw new Error('unexpected file type');
    const name = cleanPart(String(m.name).replace(/[\\/]/g, ' '));
    let target = `${name}.${m.ext}`;
    // Never replace a clearly bigger file, for example after the stored data was cleared.
    const old = await dir.getFileHandle(target).then(h => h.getFile()).catch(() => null);
    if (old && old.size > m.blob.size * 1.05) target = `${name} (new).${m.ext}`;
    const out = await (await dir.getFileHandle(target, { create: true })).createWritable();
    await out.write(m.blob);
    await out.close();
    return { path: `${dir.name}/${target}` };
  } catch (err) { return { error: err.message }; }
}
