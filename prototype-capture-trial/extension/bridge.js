// PROTOTYPE. Passes finished files from the YouTube page to a hidden extension page that can save them.
(() => {
  const origin = chrome.runtime.getURL('').slice(0, -1);
  let frame = null;
  const saver = () => frame ??= new Promise(resolve => {
    const f = document.createElement('iframe');
    f.src = chrome.runtime.getURL('saver.html');
    f.style.display = 'none';
    f.onload = () => resolve(f);
    document.documentElement.append(f);
  });
  addEventListener('message', async e => {
    if (e.source === window && e.data?.trial === 'save') (await saver()).contentWindow.postMessage(e.data, origin);
    else if (e.origin === origin && e.data?.trial === 'saved') window.postMessage(e.data, location.origin);
  });
})();
