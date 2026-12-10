function isSupportedExternalLink(value) {
  if (typeof value !== 'string' || /\s/u.test(value)
    || Array.from(value).some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)) { return false; }
  try {
    const url = new URL(value);
    return (['http:', 'https:'].includes(url.protocol) && !!url.hostname && !url.username && !url.password)
      || (url.protocol === 'mailto:' && !!url.pathname && !/%0[ad]/i.test(value));
  } catch { return false; }
}

function registerExternalLinksIPC(webContents, openExternal) {
  webContents.ipc.handle('guides:openExternal', async (event, url) => {
    if (event.senderFrame !== webContents.mainFrame || !isSupportedExternalLink(url)) {
      throw new Error('Unsupported external link');
    }
    try { await openExternal(url); } catch { throw new Error('Unable to open external link'); }
  });
}

module.exports = { isSupportedExternalLink, registerExternalLinksIPC };
