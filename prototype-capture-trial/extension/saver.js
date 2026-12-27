// PROTOTYPE, Chromium only: a hidden extension page that receives finished files from the YouTube page.
addEventListener('message', async e => {
  if (!['https://www.youtube.com', 'https://databaseschool.com'].includes(e.origin) || e.data?.trial !== 'save') return;
  e.source.postMessage({ trial: 'saved', id: e.data.id, ...await saveFile(e.data) }, e.origin);
});
