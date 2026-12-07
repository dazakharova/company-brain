import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import test from 'node:test';
import { createCustomersService } from '../src/renderer/services/customers.js';

const require = createRequire(import.meta.url);
const { createCustomersClient, registerCustomersIPC } = require('../src/main/customers.cjs');
const laptop = {
  device_id: 'LT-1042', customer_id: 'CUST-002', manufacturer: 'Dell', model: 'Latitude 5450',
  serial_number: 'EI-SAMPLE-1042', operating_system: 'Windows 11 Pro', site: 'Repair workshop', status: 'in_repair',
};
const customer = {
  customer_id: 'CUST-002', organisation_name: 'West Quay Accounting',
  support_email: 'it@westquay.example', site: 'Central Office', laptops: [laptop],
};

test('detail HTTP requests encode exact IDs, distinguish 404, and reject failures and corrupt associations', async (t) => {
  let status = 200;
  let body = customer;
  const received = [];
  const server = createServer((request, response) => {
    received.push(request.url);
    if (status === 'slow') { return; }
    response.writeHead(status, { 'Content-Type': 'application/json' });
    response.end(typeof body === 'string' ? body : JSON.stringify(body));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const baseUrl = `http://127.0.0.1:${server.address().port}/api/`;
  const customers = createCustomersClient({ baseUrl });
  assert.deepEqual(await customers.get({ customerId: 'CUST-002' }), customer);
  assert.equal(received.at(-1), '/api/customers/CUST-002');
  body = { ...customer, laptops: [] };
  assert.deepEqual((await customers.get({ customerId: 'CUST-002' })).laptops, []);
  const id = ' Öst & %_+?#/ ';
  body = { ...customer, customer_id: id, laptops: [] };
  await customers.get({ customerId: id });
  assert.equal(received.at(-1), `/api/customers/${encodeURIComponent(id)}`);
  status = 404;
  assert.equal(await customers.get({ customerId: 'unknown' }), null);
  for (status of [422, 500, 503]) {
    await assert.rejects(customers.get({ customerId: 'CUST-002' }));
  }
  status = 200;
  for (body of [null, [], {}, 'invalid json', { ...customer, customer_id: 'OTHER' },
    { ...customer, laptops: null }, { ...customer, laptops: [{}] },
    { ...customer, laptops: [{ ...laptop, customer_id: 'OTHER' }] },
    { ...customer, laptops: [{ ...laptop, status: 'unknown' }] }]) {
    await assert.rejects(customers.get({ customerId: 'CUST-002' }));
  }
  status = 'slow';
  const controller = new AbortController();
  const pending = customers.get({ customerId: 'CUST-002', signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  await assert.rejects(createCustomersClient({ baseUrl, timeoutMs: 30 }).get({ customerId: 'CUST-002' }),
    { name: 'TimeoutError' });
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  await assert.rejects(customers.get({ customerId: 'CUST-002' }));
});

test('detail services preserve IDs and cancel requests independently of list operations', async () => {
  const cancelled = [];
  const calls = [];
  let finish;
  const bridge = {
    get: (id, requestId) => {
      calls.push({ id, requestId });
      return new Promise((resolve) => { finish = resolve; });
    },
    list: async (_query, requestId) => { calls.push({ requestId }); return []; },
    cancel: (id) => cancelled.push(id),
  };
  const customers = createCustomersService(bridge);
  await customers.list();
  const controller = new AbortController();
  const pending = customers.get({ customerId: ' Exact ID ', signal: controller.signal });
  assert.equal(calls.at(-1).id, ' Exact ID ');
  controller.abort();
  finish(customer);
  await assert.rejects(pending, { name: 'AbortError' });
  assert.deepEqual(cancelled, [calls.at(-1).requestId]);
  await assert.rejects(customers.get({ customerId: 'x', signal: controller.signal }), { name: 'AbortError' });
  const completedController = new AbortController();
  const completed = customers.get({ customerId: 'CUST-002', signal: completedController.signal });
  finish(null);
  assert.equal(await completed, null);
  completedController.abort();
  assert.equal(cancelled.length, 1);
  assert.equal(new Set(calls.map((call) => call.requestId)).size, calls.length);
});

test('detail IPC rejects invalid arguments, conceals network details, and cancels on navigation', async () => {
  const webContents = new EventEmitter();
  const handlers = new Map();
  webContents.mainFrame = {};
  webContents.ipc = new EventEmitter();
  webContents.ipc.handle = (name, handler) => handlers.set(name, handler);
  let signal;
  let finish;
  registerCustomersIPC(webContents, {
    get: async ({ customerId, signal: requestSignal }) => {
      signal = requestSignal;
      if (customerId === 'error') { throw new Error('private connection details'); }
      return new Promise((resolve) => { finish = resolve; });
    },
  });
  const get = handlers.get('customers:get');
  const event = { senderFrame: webContents.mainFrame };
  for (const id of ['', 'a'.repeat(65), null, 123]) {
    await assert.rejects(get(event, id, 1), /Invalid detail request/);
  }
  await assert.rejects(get({ senderFrame: {} }, 'CUST-002', 1), /Invalid detail request/);
  await assert.rejects(get(event, 'CUST-002', '1'), /Invalid detail request/);
  await assert.rejects(get(event, 'error', 1), /^Error: Unable to load record$/);
  const pending = get(event, 'CUST-002', 2);
  await assert.rejects(get(event, 'CUST-002', 2), /Invalid detail request/);
  webContents.ipc.emit('customers:cancel', { senderFrame: {} }, 2);
  assert.equal(signal.aborted, false);
  webContents.ipc.emit('customers:cancel', event, 2);
  assert.equal(signal.aborted, true);
  finish(null);
  assert.equal(await pending, null);
  const navigating = get(event, 'CUST-002', 3);
  webContents.emit('did-start-navigation', {}, '', true, true);
  assert.equal(signal.aborted, true);
  finish(null);
  await navigating;
  const destroyed = get(event, 'CUST-002', 4);
  webContents.emit('destroyed');
  assert.equal(signal.aborted, true);
  finish(null);
  await destroyed;
});
