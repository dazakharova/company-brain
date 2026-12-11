const CUSTOMER_FIELDS = ['customer_id', 'organisation_name', 'support_email', 'site'];
const AGREEMENT_FIELDS = ['agreement_id', 'customer_id', 'title', 'support_plan'];
const TICKET_FIELDS = ['ticket_id', 'customer_id', 'title', 'description'];
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const { apiEndpoint, getRecord, isLaptop, registerDetailIPC } = require('./records.cjs');

const isText = (value) => typeof value === 'string' && value.length > 0;
const isOptionalText = (value) => value === null || isText(value);

function isAgreement(agreement, customerId) {
  return agreement && agreement.customer_id === customerId
    && AGREEMENT_FIELDS.every((field) => isText(agreement[field]))
    && DATE.test(agreement.valid_from) && DATE.test(agreement.valid_until)
    && agreement.valid_from <= agreement.valid_until
    && typeof agreement.is_current === 'boolean';
}

function isTicket(ticket, customerId) {
  return ticket && ticket.customer_id === customerId
    && TICKET_FIELDS.every((field) => isText(ticket[field]))
    && isText(ticket.opened_at) && !Number.isNaN(Date.parse(ticket.opened_at))
    && ['open', 'resolved'].includes(ticket.status)
    && isOptionalText(ticket.device_id) && isOptionalText(ticket.resolution);
}

function customersEndpoint(baseUrl) {
  return apiEndpoint('customers', baseUrl);
}

function createCustomersClient({ baseUrl, fetchImpl = fetch, timeoutMs = 10000 } = {}) {
  const endpoint = customersEndpoint(baseUrl);
  return {
    get: ({ customerId, signal }) => getRecord(endpoint, customerId, {
      fetchImpl, timeoutMs, signal,
      validate: (customer) => customer && customer.customer_id === customerId
        && CUSTOMER_FIELDS.every((field) => typeof customer[field] === 'string')
        && Array.isArray(customer.laptops)
        && customer.laptops.every((laptop) => isLaptop(laptop) && laptop.customer_id === customerId),
    }),
    // Both return null for an unknown customer (HTTP 404), like get().
    agreements: ({ customerId, signal }) => getRecord(endpoint, customerId, {
      fetchImpl, timeoutMs, signal, suffix: '/agreements',
      validate: (agreements) => Array.isArray(agreements)
        && agreements.every((agreement) => isAgreement(agreement, customerId)),
    }),
    tickets: ({ customerId, signal }) => getRecord(endpoint, customerId, {
      fetchImpl, timeoutMs, signal, suffix: '/tickets',
      validate: (tickets) => Array.isArray(tickets)
        && tickets.every((ticket) => isTicket(ticket, customerId)),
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
        throw new Error(`Customer API returned HTTP ${response.status}`);
      }
      const customers = await response.json();
      if (!Array.isArray(customers) || customers.some((customer) => !customer
        || CUSTOMER_FIELDS.some((field) => typeof customer[field] !== 'string'))) {
        throw new Error('Customer API returned invalid records');
      }
      return customers;
    },
  };
}

function registerCustomersIPC(webContents, client = createCustomersClient()) {
  registerDetailIPC(webContents, 'customers', (id, signal) => client.get({ customerId: id, signal }));
  registerDetailIPC(webContents, 'customer-agreements',
    (id, signal) => client.agreements({ customerId: id, signal }));
  registerDetailIPC(webContents, 'customer-tickets',
    (id, signal) => client.tickets({ customerId: id, signal }));
  const requests = new Map();
  const cancelAll = () => {
    for (const controller of requests.values()) {
      controller.abort();
    }
    requests.clear();
  };
  webContents.ipc.handle('customers:list', async (event, query, requestId) => {
    if (event.senderFrame !== webContents.mainFrame || typeof query !== 'string'
      || !Number.isSafeInteger(requestId) || requests.has(requestId)) {
      throw new Error('Invalid customer request');
    }
    const controller = new AbortController();
    requests.set(requestId, controller);
    try {
      return await client.list({ query, signal: controller.signal });
    } catch {
      // Avoid exposing internal network details through IPC errors.
      throw new Error('Unable to load customers');
    } finally {
      if (requests.get(requestId) === controller) {
        requests.delete(requestId);
      }
    }
  });
  webContents.ipc.on('customers:cancel', (event, requestId) => {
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

module.exports = { createCustomersClient, customersEndpoint, registerCustomersIPC };
