const { apiEndpoint, getRecord, isTicket, registerDetailIPC } = require('./records.cjs');

function createTicketsClient({ baseUrl, fetchImpl = fetch, timeoutMs = 10000 } = {}) {
  const endpoint = apiEndpoint('tickets', baseUrl);
  return {
    get: ({ ticketId, signal }) => getRecord(endpoint, ticketId, {
      fetchImpl, timeoutMs, signal,
      validate: (ticket) => isTicket(ticket, { ticket_id: ticketId }),
    }),
  };
}

function registerTicketsIPC(webContents, client = createTicketsClient()) {
  registerDetailIPC(webContents, 'tickets', (ticketId, signal) => client.get({ ticketId, signal }));
}

module.exports = { createTicketsClient, registerTicketsIPC };
