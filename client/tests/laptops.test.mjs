import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test from 'node:test';
import { createRequire } from 'node:module';
import { createLaptopsService } from '../src/renderer/services/laptops.js';

const require = createRequire(import.meta.url);
const { createLaptopsClient, laptopsEndpoint, registerLaptopsIPC } = require('../src/main/laptops.cjs');
const laptop = {
  device_id: 'LT-1042', customer_id: 'CUST-002', manufacturer: 'Dell',
  model: 'Latitude 5450', serial_number: 'EI-SAMPLE-1042',
  operating_system: 'Windows 11 Pro', site: 'Central Office', status: 'in_repair',
};

test('laptop HTTP transport preserves all fields and handles encoding, failures and cancellation', async (t) => {
  const received = [];
  const server = createServer((request, response) => {
    const url = new URL(request.url, 'http://localhost');
    received.push(url);
    const query = url.searchParams.get('query');
    if (query === 'slow') { return; }
    response.setHeader('Content-Type', 'application/json');
    if (query === 'unavailable') {
      response.writeHead(503).end('{"detail":"Database unavailable"}');
    } else if (query === 'redirect') {
      response.writeHead(302, { Location: '/elsewhere' }).end();
    } else if (query === 'invalid') {
      response.end('{"unexpected":true}');
    } else if (query === 'bad-record') {
      response.end('[{"device_id":"INCOMPLETE"}]');
    } else if (query === 'bad-status') {
      response.end(JSON.stringify([{ ...laptop, status: 'unknown' }]));
    } else if (query === 'bad-field') {
      response.end(JSON.stringify([{ ...laptop, customer_id: null }]));
    } else if (query === 'bad-json') {
      response.end('not json');
    } else if (query === 'empty') {
      response.end('[]');
    } else {
      response.end(JSON.stringify([laptop]));
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const baseUrl = `http://127.0.0.1:${server.address().port}/api/`;
  const client = createLaptopsClient({ baseUrl });
  assert.deepEqual(await client.list(), [laptop]);
  assert.equal(received[0].pathname, '/api/laptops');
  assert.equal(received[0].search, '');
  const query = "ÖST-100%_! & + ? #'";
  await client.list({ query: `  ${query}  ` });
  assert.equal(received[1].searchParams.get('query'), query);
  assert.equal([...received[1].searchParams].length, 1);
  await client.list({ query: '  \t ' });
  assert.equal(received[2].search, '');
  assert.deepEqual(await client.list({ query: 'empty' }), []);
  for (const query of ['unavailable', 'redirect', 'invalid', 'bad-record', 'bad-status', 'bad-field', 'bad-json']) {
    await assert.rejects(client.list({ query }));
  }
  const controller = new AbortController();
  const pending = client.list({ query: 'slow', signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  await assert.rejects(createLaptopsClient({ baseUrl, timeoutMs: 30 }).list({ query: 'slow' }),
    { name: 'TimeoutError' });
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  await assert.rejects(client.list());
});

test('laptop endpoint accepts proxy prefixes and rejects unsafe API URLs', () => {
  assert.equal(laptopsEndpoint('https://api.example.test/v1/').href,
    'https://api.example.test/v1/laptops');
  for (const value of ['file:///tmp/api', 'ftp://example.test', 'http://user:pass@localhost',
    'http://localhost?query=x', 'http://localhost#fragment', '', 'not a URL']) {
    assert.throws(() => laptopsEndpoint(value));
  }
});

test('laptop renderer bridge cancels requests and cleans up abort listeners', async () => {
  const calls = [];
  const cancelled = [];
  let finish;
  const service = createLaptopsService({
    list: (query, id) => { calls.push({ query, id }); return new Promise((resolve) => { finish = resolve; }); },
    cancel: (id) => cancelled.push(id),
  });
  const controller = new AbortController();
  const pending = service.list({ query: '  lt-1042  ', signal: controller.signal });
  assert.equal(calls[0].query, 'lt-1042');
  controller.abort();
  finish([laptop]);
  await assert.rejects(pending, { name: 'AbortError' });
  assert.deepEqual(cancelled, [calls[0].id]);
  await assert.rejects(service.list({ signal: controller.signal }), { name: 'AbortError' });
  assert.equal(calls.length, 1);
  const completedController = new AbortController();
  const completed = service.list({ signal: completedController.signal });
  finish([laptop]);
  assert.deepEqual(await completed, [laptop]);
  completedController.abort();
  assert.equal(cancelled.length, 1);
  assert.notEqual(calls[0].id, calls[1].id);
});

test('laptop IPC restricts frames and arguments, cancels work and hides internal errors', async () => {
  const handlers = {};
  const listeners = {};
  const mainFrame = {};
  const calls = [];
  registerLaptopsIPC({
    mainFrame,
    ipc: {
      handle: (name, handler) => { handlers[name] = handler; },
      on: (name, handler) => { listeners[name] = handler; },
    },
    on: (name, handler) => { listeners[name] = handler; },
    once: (name, handler) => { listeners[name] = handler; },
  }, {
    list: (options) => new Promise((resolve, reject) => { calls.push({ ...options, resolve, reject }); }),
  });
  const list = handlers['laptops:list'];
  const event = { senderFrame: mainFrame };
  await assert.rejects(list({ senderFrame: {} }, '', 1), /Invalid laptop request/);
  for (const [query, id] of [[null, 1], ['', '1'], ['', NaN]]) {
    await assert.rejects(list(event, query, id), /Invalid laptop request/);
  }
  assert.equal(calls.length, 0);
  const pending = list(event, 'lt-1042', 1);
  await assert.rejects(list(event, '', 1), /Invalid laptop request/);
  listeners['laptops:cancel']({ senderFrame: {} }, 1);
  assert.equal(calls[0].signal.aborted, false);
  listeners['laptops:cancel'](event, 1);
  assert.equal(calls[0].signal.aborted, true);
  calls[0].reject(new Error('secret database host'));
  await assert.rejects(pending, { message: 'Unable to load laptops' });
  const completed = list(event, '', 2);
  calls[1].resolve([laptop]);
  assert.deepEqual(await completed, [laptop]);
  const navigating = list(event, '', 3);
  listeners['did-start-navigation']({}, '', false, false);
  assert.equal(calls[2].signal.aborted, false);
  listeners['did-start-navigation']({}, '', false, true);
  assert.equal(calls[2].signal.aborted, true);
  calls[2].resolve([]);
  await navigating;
  const closing = list(event, '', 4);
  listeners.destroyed();
  assert.equal(calls[3].signal.aborted, true);
  calls[3].resolve([]);
  await closing;
});
