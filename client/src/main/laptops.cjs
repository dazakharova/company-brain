const { apiEndpoint, getRecord, isLaptop, isTicket, registerDetailIPC } = require('./records.cjs');

function laptopsEndpoint(baseUrl) {
  return apiEndpoint('laptops', baseUrl);
}

function createLaptopsClient({ baseUrl, fetchImpl = fetch, timeoutMs = 10000 } = {}) {
  const endpoint = laptopsEndpoint(baseUrl);
  return {
    get: ({ deviceId, signal }) => getRecord(endpoint, deviceId, {
      fetchImpl, timeoutMs, signal,
      validate: (laptop) => isLaptop(laptop) && laptop.device_id === deviceId,
    }),
    // Only tickets linked to exactly this laptop; null for an unknown laptop (HTTP 404).
    tickets: ({ deviceId, signal }) => getRecord(endpoint, deviceId, {
      fetchImpl, timeoutMs, signal, suffix: '/tickets',
      validate: (tickets) => Array.isArray(tickets)
        && tickets.every((ticket) => isTicket(ticket, { device_id: deviceId })),
    }),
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
      if (!Array.isArray(laptops) || !laptops.every(isLaptop)) {
        throw new Error('Laptop API returned invalid records');
      }
      return laptops;
    },
  };
}

function registerLaptopsIPC(webContents, client = createLaptopsClient()) {
  registerDetailIPC(webContents, 'laptops', (id, signal) => client.get({ deviceId: id, signal }));
  registerDetailIPC(webContents, 'laptop-tickets', (id, signal) => client.tickets({ deviceId: id, signal }));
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
