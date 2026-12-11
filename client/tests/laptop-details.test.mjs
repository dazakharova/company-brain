import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import test from 'node:test';
import { createLaptopsService } from '../src/renderer/services/laptops.js';

const require = createRequire(import.meta.url);
const { createLaptopsClient, registerLaptopsIPC } = require('../src/main/laptops.cjs');
const laptop = {
  device_id: 'LT-1042', customer_id: 'CUST-002', manufacturer: 'Dell', model: 'Latitude 5450',
  serial_number: 'EI-SAMPLE-1042', operating_system: 'Windows 11 Pro', site: 'Repair workshop', status: 'in_repair',
};

test('laptop details use exact encoded IDs and distinguish missing devices from invalid responses and outages', async (t) => {
  let status = 200;
  let body = laptop;
  const received = [];
  const server = createServer((request, response) => {
    received.push(request.url);
    if (status === 'slow') { return; }
    response.writeHead(status, { 'Content-Type': 'application/json', Location: '/elsewhere' });
    response.end(typeof body === 'string' ? body : JSON.stringify(body));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const baseUrl = `http://127.0.0.1:${server.address().port}/api/`;
  const client = createLaptopsClient({ baseUrl });
  assert.deepEqual(await client.get({ deviceId: laptop.device_id }), laptop);
  assert.equal(received.at(-1), '/api/laptops/LT-1042');
  const id = ' Öst & %_+?#/ ';
  body = { ...laptop, device_id: id };
  assert.deepEqual(await client.get({ deviceId: id }), body);
  assert.equal(received.at(-1), `/api/laptops/${encodeURIComponent(id)}`);
  status = 404;
  assert.equal(await client.get({ deviceId: 'unknown' }), null);
  for (status of [302, 422, 500, 503]) {
    await assert.rejects(client.get({ deviceId: laptop.device_id }));
  }
  status = 200;
  for (body of [null, [], {}, 'invalid json', { ...laptop, device_id: 'OTHER' },
    { ...laptop, customer_id: null }, { ...laptop, status: 'unknown' },
    ...Object.keys(laptop).map((field) => ({ ...laptop, [field]: undefined }))]) {
    await assert.rejects(client.get({ deviceId: laptop.device_id }));
  }
  status = 'slow';
  const controller = new AbortController();
  const pending = client.get({ deviceId: laptop.device_id, signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  await assert.rejects(createLaptopsClient({ baseUrl, timeoutMs: 30 }).get({ deviceId: laptop.device_id }),
    { name: 'TimeoutError' });
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  await assert.rejects(client.get({ deviceId: laptop.device_id }));
});

test('laptop detail bridge preserves IDs, cancels and cleans up independently of list requests', async () => {
  const calls = [];
  const cancelled = [];
  let finish;
  const service = createLaptopsService({
    get: (id, requestId) => {
      calls.push({ id, requestId });
      return new Promise((resolve) => { finish = resolve; });
    },
    list: async (_query, requestId) => { calls.push({ requestId }); return []; },
    cancel: (id) => cancelled.push(id),
  });
  await service.list();
  const controller = new AbortController();
  const pending = service.get({ deviceId: ' Exact ID ', signal: controller.signal });
  assert.equal(calls.at(-1).id, ' Exact ID ');
  controller.abort();
  finish(laptop);
  await assert.rejects(pending, { name: 'AbortError' });
  assert.deepEqual(cancelled, [calls.at(-1).requestId]);
  await assert.rejects(service.get({ deviceId: 'x', signal: controller.signal }), { name: 'AbortError' });
  const completedController = new AbortController();
  const completed = service.get({ deviceId: laptop.device_id, signal: completedController.signal });
  finish(null);
  assert.equal(await completed, null);
  completedController.abort();
  assert.equal(cancelled.length, 1);
  assert.equal(new Set(calls.map((call) => call.requestId)).size, calls.length);
});

test('laptop detail IPC validates frames and arguments, sanitizes errors, and cancels work', async () => {
  const webContents = new EventEmitter();
  const handlers = new Map();
  webContents.mainFrame = {};
  webContents.ipc = new EventEmitter();
  webContents.ipc.handle = (name, handler) => handlers.set(name, handler);
  let signal;
  let finish;
  registerLaptopsIPC(webContents, {
    get: async ({ deviceId, signal: requestSignal }) => {
      signal = requestSignal;
      if (deviceId === 'error') { throw new Error('private connection details'); }
      return new Promise((resolve) => { finish = resolve; });
    },
  });
  const get = handlers.get('laptops:get');
  const event = { senderFrame: webContents.mainFrame };
  for (const id of ['', 'a'.repeat(65), null, 123]) {
    await assert.rejects(get(event, id, 1), /Invalid detail request/);
  }
  await assert.rejects(get({ senderFrame: {} }, laptop.device_id, 1), /Invalid detail request/);
  await assert.rejects(get(event, laptop.device_id, '1'), /Invalid detail request/);
  await assert.rejects(get(event, 'error', 1), /^Error: Unable to load record$/);
  const pending = get(event, laptop.device_id, 2);
  await assert.rejects(get(event, laptop.device_id, 2), /Invalid detail request/);
  webContents.ipc.emit('laptops:cancel', { senderFrame: {} }, 2);
  assert.equal(signal.aborted, false);
  webContents.ipc.emit('laptops:cancel', event, 2);
  assert.equal(signal.aborted, true);
  finish(null);
  assert.equal(await pending, null);
  const navigating = get(event, laptop.device_id, 3);
  webContents.emit('did-start-navigation', {}, '', true, true);
  assert.equal(signal.aborted, true);
  finish(laptop);
  assert.deepEqual(await navigating, laptop);
  const destroyed = get(event, laptop.device_id, 4);
  webContents.emit('destroyed');
  assert.equal(signal.aborted, true);
  finish(null);
  await destroyed;
});

const ticket = {
  ticket_id: 'HD-230', customer_id: 'CUST-002', device_id: 'LT-1042', opened_at: '2026-11-20T15:30:00Z',
  title: 'Laptop fails on Friday evening', description: 'x', status: 'open', resolution: null,
};

test('laptop tickets use the encoded sub-resource, map 404 to null, and accept only this laptop’s tickets', async (t) => {
  let status = 200;
  let body = [ticket];
  const received = [];
  const server = createServer((request, response) => {
    received.push(request.url);
    response.writeHead(status, { 'Content-Type': 'application/json', Location: '/elsewhere' });
    response.end(typeof body === 'string' ? body : JSON.stringify(body));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const client = createLaptopsClient({ baseUrl: `http://127.0.0.1:${server.address().port}/api/` });
  assert.deepEqual(await client.tickets({ deviceId: 'LT-1042' }), [ticket]);
  assert.equal(received.at(-1), '/api/laptops/LT-1042/tickets');
  const id = ' Öst & %_+?#/ ';
  body = [];
  assert.deepEqual(await client.tickets({ deviceId: id }), []);
  assert.equal(received.at(-1), `/api/laptops/${encodeURIComponent(id)}/tickets`);
  status = 404;
  assert.equal(await client.tickets({ deviceId: 'unknown' }), null);
  for (status of [302, 500]) {
    await assert.rejects(client.tickets({ deviceId: 'LT-1042' }));
  }
  status = 200;
  for (body of [null, {}, 'invalid json', [{ ...ticket, device_id: 'LT-1043' }], [{ ...ticket, device_id: null }],
    [{ ...ticket, status: 'closed' }], [{ ...ticket, opened_at: 'yesterday' }], [{ ...ticket, title: '' }]]) {
    await assert.rejects(client.tickets({ deviceId: 'LT-1042' }));
  }
});

test('laptop ticket IPC and service use their own channel and cancel separately', async () => {
  const webContents = new EventEmitter();
  const handlers = new Map();
  webContents.mainFrame = {};
  webContents.ipc = new EventEmitter();
  webContents.ipc.handle = (name, handler) => handlers.set(name, handler);
  registerLaptopsIPC(webContents, {
    tickets: async ({ deviceId }) => {
      if (deviceId === 'error') { throw new Error('db password'); }
      return [ticket];
    },
  });
  const event = { senderFrame: webContents.mainFrame };
  assert.deepEqual(await handlers.get('laptop-tickets:get')(event, 'LT-1042', 1), [ticket]);
  await assert.rejects(handlers.get('laptop-tickets:get')(event, 'error', 2), /^Error: Unable to load record$/);
  await assert.rejects(handlers.get('laptop-tickets:get')({ senderFrame: {} }, 'LT-1042', 3), /Invalid detail request/);

  const calls = [];
  const cancelled = [];
  let finish;
  const service = createLaptopsService({ cancel: () => cancelled.push('laptops') }, {
    get: (id, requestId) => { calls.push({ id, requestId }); return new Promise((resolve) => { finish = resolve; }); },
    cancel: (requestId) => cancelled.push(requestId),
  });
  const done = service.tickets({ deviceId: ' LT-1042 ' });
  finish([ticket]);
  assert.deepEqual(await done, [ticket]);
  const controller = new AbortController();
  const pending = service.tickets({ deviceId: 'LT-1042', signal: controller.signal });
  controller.abort();
  finish([]);
  await assert.rejects(pending, { name: 'AbortError' });
  assert.deepEqual(calls.map(({ id }) => id), [' LT-1042 ', 'LT-1042']);
  assert.deepEqual(cancelled, [calls[1].requestId]);
});
