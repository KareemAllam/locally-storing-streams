const input = document.getElementById('folder');
chrome.storage.local.get('folder').then(({ folder = DEFAULT_FOLDER }) => { input.value = folder; });
document.getElementById('save').onclick = async () => {
  input.value = cleanFolder(input.value);
  await chrome.storage.local.set({ folder: input.value });
  document.getElementById('status').textContent = `Saved. New files go to Downloads/${input.value}`;
};
