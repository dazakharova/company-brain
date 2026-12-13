import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import test from 'node:test';
import { createTicketsService } from '../src/renderer/services/tickets.js';

const require = createRequire(import.meta.url);
const { createTicketsClient, registerTicketsIPC } = require('../src/main/tickets.cjs');
const { registerDetailIPC } = require('../src/main/records.cjs');
const ticket = {
  ticket_id: 'HD-230', customer_id: 'CUST-002', device_id: 'LT-1042',
  opened_at: '2026-11-20T15:30:00Z', title: 'Laptop fails', description: 'Will not start.',
  status: 'open', resolution: null,
};

test('ticket details encode exact IDs, accept account-only tickets and distinguish missing from failed requests', async () => {
  let status = 200;
  let body = ticket;
  let received;
  const client = createTicketsClient({
    baseUrl: 'https://api.example/api/',
    fetchImpl: async (url, options) => {
      received = { url: String(url), options };
      return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
    },
  });
  assert.deepEqual(await client.get({ ticketId: ticket.ticket_id }), ticket);
  assert.equal(received.url, 'https://api.example/api/tickets/HD-230');
  assert.equal(received.options.redirect, 'error');
  const ticketId = ' Öst & %_+?#/ ';
  body = { ...ticket, ticket_id: ticketId, device_id: null, status: 'resolved', resolution: 'Fixed MFA.' };
  assert.deepEqual(await client.get({ ticketId }), body);
  assert.equal(received.url, `https://api.example/api/tickets/${encodeURIComponent(ticketId)}`);
  status = 404;
  assert.equal(await client.get({ ticketId: 'missing' }), null);
  for (status of [302, 422, 500, 503]) {
    await assert.rejects(client.get({ ticketId }));
  }
  status = 200;
  for (body of [null, [], {}, 'invalid json', { ...ticket, ticket_id: 'OTHER' },
    { ...ticket, status: 'closed' }, { ...ticket, opened_at: 'yesterday' },
    { ...ticket, device_id: 123 }, { ...ticket, resolution: 123 },
    ...Object.keys(ticket).map((field) => ({ ...ticket, [field]: undefined }))]) {
    await assert.rejects(client.get({ ticketId: ticket.ticket_id }));
  }
});

test('ticket service and IPC use the dedicated channel, validate requests and cancel pending work', async () => {
  const webContents = new EventEmitter();
  const handlers = new Map();
  webContents.mainFrame = {};
  webContents.ipc = new EventEmitter();
  webContents.ipc.handle = (name, handler) => handlers.set(name, handler);
  let request;
  registerTicketsIPC(webContents, { get: ({ ticketId, signal }) => {
    if (ticketId === 'error') { throw new Error('private database details'); }
    return new Promise((resolve) => { request = { ticketId, signal, resolve }; });
  } });
  let otherRequest;
  registerDetailIPC(webContents, 'another-record', (_id, signal) => new Promise((resolve) => {
    otherRequest = { signal, resolve };
  }));
  assert.equal(webContents.listenerCount('did-start-navigation'), 1);
  assert.equal(webContents.listenerCount('destroyed'), 1);
  const event = { senderFrame: webContents.mainFrame };
  const get = handlers.get('tickets:get');
  for (const id of ['', 'a'.repeat(65), null, 123]) {
    await assert.rejects(get(event, id, 1), /Invalid detail request/);
  }
  await assert.rejects(get({ senderFrame: {} }, ticket.ticket_id, 1), /Invalid detail request/);
  await assert.rejects(get(event, 'error', 1), /^Error: Unable to load record$/);
  const service = createTicketsService({
    get: (id, requestId) => get(event, id, requestId),
    cancel: (requestId) => webContents.ipc.emit('tickets:cancel', event, requestId),
  });
  const controller = new AbortController();
  const pending = service.get({ ticketId: ' Exact ID ', signal: controller.signal });
  assert.equal(request.ticketId, ' Exact ID ');
  controller.abort();
  assert.equal(request.signal.aborted, true);
  request.resolve(ticket);
  await assert.rejects(pending, { name: 'AbortError' });
  await assert.rejects(service.get({ ticketId: ticket.ticket_id, signal: controller.signal }), { name: 'AbortError' });
  const missing = service.get({ ticketId: 'unknown' });
  request.resolve(null);
  assert.equal(await missing, null);
  const navigating = service.get({ ticketId: ticket.ticket_id });
  const otherPending = handlers.get('another-record:get')(event, 'other', 1);
  webContents.emit('did-start-navigation', {}, '', true, true);
  assert.equal(request.signal.aborted, true);
  assert.equal(otherRequest.signal.aborted, true);
  request.resolve(ticket);
  otherRequest.resolve(null);
  assert.deepEqual(await navigating, ticket);
  assert.equal(await otherPending, null);
});
