const LAPTOP_FIELDS = ['device_id', 'customer_id', 'manufacturer', 'model',
  'serial_number', 'operating_system', 'site', 'status'];

function apiEndpoint(resource, baseUrl = process.env.COMPANY_BRAIN_API_URL ?? 'http://127.0.0.1:8000') {
  const url = new URL(baseUrl);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password
    || url.search || url.hash) {
    throw new Error('COMPANY_BRAIN_API_URL must be an HTTP(S) base URL without credentials, query, or fragment.');
  }
  url.pathname = `${url.pathname.replace(/\/$/, '')}/${resource}`;
  return url;
}

const TICKET_FIELDS = ['ticket_id', 'customer_id', 'title', 'description'];
const isText = (value) => typeof value === 'string' && value.length > 0;
const isOptionalText = (value) => value === null || isText(value);

function isLaptop(laptop) {
  return laptop && LAPTOP_FIELDS.every((field) => typeof laptop[field] === 'string')
    && ['active', 'in_repair', 'retired'].includes(laptop.status);
}

/** owner is the exact field the list was requested by, e.g. { device_id: 'LT-1042' }. */
function isTicket(ticket, owner) {
  return ticket && Object.entries(owner).every(([field, id]) => ticket[field] === id)
    && TICKET_FIELDS.every((field) => isText(ticket[field]))
    && isText(ticket.opened_at) && !Number.isNaN(Date.parse(ticket.opened_at))
    && ['open', 'resolved'].includes(ticket.status)
    && isOptionalText(ticket.device_id) && isOptionalText(ticket.resolution);
}

// null crosses the isolated bridge intact, unlike custom properties on errors.
// suffix names a fixed sub-resource such as "/tickets"; it never comes from IPC.
async function getRecord(endpoint, id, { fetchImpl, timeoutMs, signal, validate, suffix = '' }) {
  const url = new URL(endpoint);
  url.pathname += `/${encodeURIComponent(id)}${suffix}`;
  const response = await fetchImpl(url, {
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs),
    headers: { Accept: 'application/json' },
    redirect: 'error',
  });
  if (response.status === 404) {
    return null;
  }
  if (!response.ok) {
    throw new Error(`Record API returned HTTP ${response.status}`);
  }
  const record = await response.json();
  if (!validate(record)) {
    throw new Error('Record API returned invalid details');
  }
  return record;
}

// Detail resources share window lifecycle listeners as more record types are added.
const detailRequests = new WeakMap();

function registerDetailIPC(webContents, resource, get) {
  const requests = new Map();
  let resources = detailRequests.get(webContents);
  if (!resources) {
    resources = new Set();
    detailRequests.set(webContents, resources);
    const cancelAll = () => {
      for (const requests of resources) {
        for (const controller of requests.values()) {
          controller.abort();
        }
        requests.clear();
      }
    };
    webContents.on('did-start-navigation', (_event, _url, _inPlace, isMainFrame) => {
      if (isMainFrame) {
        cancelAll();
      }
    });
    webContents.once('destroyed', cancelAll);
  }
  resources.add(requests);
  webContents.ipc.handle(`${resource}:get`, async (event, id, requestId) => {
    if (event.senderFrame !== webContents.mainFrame || typeof id !== 'string'
      || !id.length || [...id].length > 64 || !Number.isSafeInteger(requestId)
      || requests.has(requestId)) {
      throw new Error('Invalid detail request');
    }
    const controller = new AbortController();
    requests.set(requestId, controller);
    try {
      return await get(id, controller.signal);
    } catch {
      throw new Error('Unable to load record');
    } finally {
      if (requests.get(requestId) === controller) {
        requests.delete(requestId);
      }
    }
  });
  webContents.ipc.on(`${resource}:cancel`, (event, requestId) => {
    if (event.senderFrame === webContents.mainFrame) {
      requests.get(requestId)?.abort();
    }
  });
}

module.exports = { apiEndpoint, getRecord, isLaptop, isText, isTicket, registerDetailIPC };
