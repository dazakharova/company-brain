import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test from 'node:test';
import { createRequire } from 'node:module';
import { createCustomersService } from '../src/renderer/services/customers.js';

const require = createRequire(import.meta.url);
const { createCustomersClient, customersEndpoint } = require('../src/main/customers.cjs');

// Exercise the real HTTP adapter, including errors the API must not hide as [].
test('HTTP transport encodes searches, validates responses, and bounds requests', async (t) => {
  const received = [];
  const server = createServer((request, response) => {
    const url = new URL(request.url, 'http://localhost');
    received.push(url);
    const query = url.searchParams.get('query');
    if (query === 'slow') { return; }
    response.setHeader('Content-Type', 'application/json');
    if (query === 'unavailable') {
      response.writeHead(503).end('{"detail":"Database unavailable"}');
    } else if (query === 'invalid') {
      response.end('{"unexpected":true}');
    } else if (query === 'bad-record') {
      response.end('[{"customer_id":"INCOMPLETE"}]');
    } else if (query === 'bad-json') {
      response.end('not json');
    } else {
      response.end('[]');
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const client = createCustomersClient({ baseUrl: `http://127.0.0.1:${server.address().port}/api/` });
  assert.deepEqual(await client.list(), []);
  assert.equal(received[0].pathname, '/api/customers');
  assert.equal(received[0].search, '');
  const query = "Östergård & 100%_ + ? #'";
  await client.list({ query: `  ${query}  ` });
  assert.equal(received[1].searchParams.get('query'), query);
  assert.equal([...received[1].searchParams].length, 1);
  for (const query of ['unavailable', 'invalid', 'bad-record', 'bad-json']) {
    await assert.rejects(client.list({ query }));
  }
  const controller = new AbortController();
  const pending = client.list({ query: 'slow', signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  await assert.rejects(createCustomersClient({
    baseUrl: `http://127.0.0.1:${server.address().port}`, timeoutMs: 30,
  }).list({ query: 'slow' }), { name: 'TimeoutError' });
});

test('API configuration supports environments and rejects unsafe URLs', () => {
  assert.equal(customersEndpoint('https://api.example.test/v1/').href,
    'https://api.example.test/v1/customers');
  for (const value of ['file:///tmp/api', 'ftp://example.test', 'http://user:pass@localhost',
    'http://localhost?query=x', 'http://localhost#fragment', '', 'not a URL']) {
    assert.throws(() => customersEndpoint(value));
  }
});

test('renderer bridge forwards queries, cancels work, and removes abort listeners', async () => {
  const cancelled = [];
  const calls = [];
  let finish;
  const service = createCustomersService({
    list: (query, id) => { calls.push({ query, id }); return new Promise((resolve) => { finish = resolve; }); },
    cancel: (id) => cancelled.push(id),
  });
  const controller = new AbortController();
  const pending = service.list({ query: '  cust-003  ', signal: controller.signal });
  assert.equal(calls[0].query, 'cust-003');
  controller.abort();
  finish([]);
  await assert.rejects(pending, { name: 'AbortError' });
  assert.deepEqual(cancelled, [calls[0].id]);
  await assert.rejects(service.list({ signal: controller.signal }), { name: 'AbortError' });
  assert.equal(calls.length, 1);
  const completedController = new AbortController();
  const completed = service.list({ signal: completedController.signal });
  finish([]);
  assert.deepEqual(await completed, []);
  completedController.abort();
  assert.equal(cancelled.length, 1);
  assert.notEqual(calls[0].id, calls[1].id);
});
