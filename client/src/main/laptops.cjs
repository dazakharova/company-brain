const LAPTOP_FIELDS = ['device_id', 'customer_id', 'manufacturer', 'model',
  'serial_number', 'operating_system', 'site', 'status'];
const LAPTOP_STATUSES = ['active', 'in_repair', 'retired'];

function laptopsEndpoint(baseUrl = process.env.COMPANY_BRAIN_API_URL ?? 'http://127.0.0.1:8000') {
  const url = new URL(baseUrl);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password
    || url.search || url.hash) {
    throw new Error('COMPANY_BRAIN_API_URL must be an HTTP(S) base URL without credentials, query, or fragment.');
  }
  url.pathname = `${url.pathname.replace(/\/$/, '')}/laptops`;
  return url;
}

function createLaptopsClient({ baseUrl, fetchImpl = fetch, timeoutMs = 10000 } = {}) {
  const endpoint = laptopsEndpoint(baseUrl);
  return {
    async list({ query = '', signal } = {}) {
      const url = new URL(endpoint);
      if (query.trim()) {
        url.searchParams.set('query', query.trim());
      }
      const response = await fetchImpl(url, {
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs),
        headers: { Accept: 'application/json' },
        redirect: 'error',
      });
      if (!response.ok) {
        throw new Error(`Laptop API returned HTTP ${response.status}`);
      }
      const laptops = await response.json();
      if (!Array.isArray(laptops) || laptops.some((laptop) => !laptop
        || LAPTOP_FIELDS.some((field) => typeof laptop[field] !== 'string')
        || !LAPTOP_STATUSES.includes(laptop.status))) {
        throw new Error('Laptop API returned invalid records');
      }
      return laptops;
    },
  };
}

function registerLaptopsIPC(webContents, client = createLaptopsClient()) {
  const requests = new Map();
  const cancelAll = () => {
    for (const controller of requests.values()) {
      controller.abort();
    }
    requests.clear();
  };
  webContents.ipc.handle('laptops:list', async (event, query, requestId) => {
    if (event.senderFrame !== webContents.mainFrame || typeof query !== 'string'
      || !Number.isSafeInteger(requestId) || requests.has(requestId)) {
      throw new Error('Invalid laptop request');
    }
    const controller = new AbortController();
    requests.set(requestId, controller);
    try {
      return await client.list({ query, signal: controller.signal });
    } catch {
      // Avoid exposing internal network details through IPC errors.
      throw new Error('Unable to load laptops');
    } finally {
      if (requests.get(requestId) === controller) {
        requests.delete(requestId);
      }
    }
  });
  webContents.ipc.on('laptops:cancel', (event, requestId) => {
    if (event.senderFrame === webContents.mainFrame) {
      requests.get(requestId)?.abort();
    }
  });
  webContents.on('did-start-navigation', (_event, _url, _inPlace, isMainFrame) => {
    if (isMainFrame) {
      cancelAll();
    }
  });
  webContents.once('destroyed', cancelAll);
}

module.exports = { createLaptopsClient, laptopsEndpoint, registerLaptopsIPC };
