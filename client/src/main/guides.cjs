const { apiEndpoint } = require('./records.cjs');

const date = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
function isMetadata(guide) {
  return guide && ['guide_id', 'title', 'version', 'source_path'].every(
    (field) => typeof guide[field] === 'string' && guide[field].length > 0,
  ) && ['published', 'archived'].includes(guide.status) && date(guide.effective_from)
    && (guide.effective_until === null || date(guide.effective_until))
    && (guide.updated === null || date(guide.updated));
}

function createGuidesClient({ baseUrl, fetchImpl = fetch, timeoutMs = 10000 } = {}) {
  const endpoint = apiEndpoint('guides', baseUrl);
  async function request(operation, { query = '', guideId, sourcePath, onDate, signal } = {}) {
    const url = new URL(endpoint);
    if (operation === 'get') {
      url.pathname += `/${encodeURIComponent(guideId)}`;
    } else if (operation === 'byPath') {
      url.pathname += '/by-path';
      url.searchParams.set('source_path', sourcePath);
    } else if (query.trim()) {
      url.searchParams.set('query', query.trim());
    }
    url.searchParams.set('on_date', onDate);
    const response = await fetchImpl(url, {
      headers: { Accept: 'application/json' }, redirect: 'error',
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs),
    });
    if (operation !== 'list' && response.status === 404) { return null; }
    if (!response.ok) { throw new Error(`Guide API returned HTTP ${response.status}`); }
    const result = await response.json();
    const valid = operation === 'list'
      ? Array.isArray(result) && result.every(isMetadata)
      : isMetadata(result) && typeof result.content_markdown === 'string'
        && (operation === 'get' ? result.guide_id === guideId : result.source_path === sourcePath);
    if (!valid) { throw new Error('Guide API returned invalid records'); }
    return result;
  }
  return {
    list: (options) => request('list', options),
    get: (options) => request('get', options),
    byPath: (options) => request('byPath', options),
  };
}

function registerGuidesIPC(webContents, client = createGuidesClient()) {
  const requests = new Map();
  for (const [operation, field, limit] of [['list', 'query', null], ['get', 'guideId', 64], ['byPath', 'sourcePath', 512]]) {
    webContents.ipc.handle(`guides:${operation}`, async (event, options, requestId) => {
      if (event.senderFrame !== webContents.mainFrame || !options || !date(options.onDate)
        || typeof options[field] !== 'string' || (limit && (!options[field].length || [...options[field]].length > limit))
        || !Number.isSafeInteger(requestId) || requests.has(requestId)) {
        throw new Error('Invalid guide request');
      }
      const controller = new AbortController();
      requests.set(requestId, controller);
      try {
        return await client[operation]({ [field]: options[field], onDate: options.onDate, signal: controller.signal });
      } catch {
        throw new Error('Unable to load guides');
      } finally {
        if (requests.get(requestId) === controller) { requests.delete(requestId); }
      }
    });
  }
  webContents.ipc.on('guides:cancel', (event, requestId) => {
    if (event.senderFrame === webContents.mainFrame) { requests.get(requestId)?.abort(); }
  });
  const cancelAll = () => {
    for (const controller of requests.values()) { controller.abort(); }
    requests.clear();
  };
  webContents.on('did-start-navigation', (_event, _url, _inPlace, isMainFrame) => {
    if (isMainFrame) { cancelAll(); }
  });
  webContents.once('destroyed', cancelAll);
}

module.exports = { createGuidesClient, registerGuidesIPC };
