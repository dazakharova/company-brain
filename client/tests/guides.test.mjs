import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import test from 'node:test';
import { createGuidesService } from '../src/renderer/services/guides.js';
import { guideRoute, parseGuideRoute, resolveGuideLink } from '../src/renderer/guide-links.js';

const require = createRequire(import.meta.url);
const { createGuidesClient, registerGuidesIPC } = require('../src/main/guides.cjs');
const { isSupportedExternalLink, registerExternalLinksIPC } = require('../src/main/external-links.cjs');
const onDate = '2026-11-20';
const guide = {
  guide_id: 'GUIDE-101', title: 'Loan device policy', version: '2.0', status: 'published',
  effective_from: '2026-11-16', effective_until: null, updated: null,
  source_path: 'guides/current/loan-device-policy-v2.md', content_markdown: '# Loan device policy',
};

test('guide HTTP transport searches and retrieves exact IDs/paths at a consistent date', async (t) => {
  const received = [];
  let status = 200;
  let body = [guide];
  const server = createServer((request, response) => {
    received.push(new URL(request.url, 'http://localhost'));
    if (status === 'slow') { return; }
    response.writeHead(status, { 'Content-Type': 'application/json' });
    response.end(typeof body === 'string' ? body : JSON.stringify(body));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const baseUrl = `http://127.0.0.1:${server.address().port}/api/`;
  const client = createGuidesClient({ baseUrl });
  const query = 'Office B & Öst %_+?#';
  assert.deepEqual(await client.list({ query: ` ${query} `, onDate }), [guide]);
  assert.equal(received.at(-1).pathname, '/api/guides');
  assert.equal(received.at(-1).searchParams.get('query'), query);
  body = guide;
  assert.deepEqual(await client.get({ guideId: guide.guide_id, onDate }), guide);
  assert.equal(received.at(-1).pathname, '/api/guides/GUIDE-101');
  const sourcePath = 'guides/Öst & %_+?#.md';
  body = { ...guide, source_path: sourcePath };
  await client.byPath({ sourcePath, onDate });
  assert.equal(received.at(-1).pathname, '/api/guides/by-path');
  assert.equal(received.at(-1).searchParams.get('source_path'), sourcePath);
  assert.ok(received.every((url) => url.searchParams.get('on_date') === onDate));
  const archived = { ...guide, status: 'archived', version: '1.0', source_path: 'guides/archive/loan-device-policy-v1.md' };
  body = [archived];
  assert.deepEqual(await client.list({ query: 'Office A', onDate: '2026-11-12' }), [archived]);
  body = archived;
  assert.deepEqual(await client.get({ guideId: archived.guide_id, onDate: '2026-11-12' }), archived);
  assert.deepEqual(await client.byPath({ sourcePath: archived.source_path, onDate: '2026-11-12' }), archived);
  const guideId = 'Öst & %_+?#/';
  body = { ...guide, guide_id: guideId };
  await client.get({ guideId, onDate });
  assert.equal(received.at(-1).pathname, `/api/guides/${encodeURIComponent(guideId)}`);
  status = 404;
  assert.equal(await client.get({ guideId: 'missing', onDate }), null);
  assert.equal(await client.byPath({ sourcePath: 'missing.md', onDate }), null);
  await assert.rejects(client.list({ onDate }));
  for (status of [422, 500, 503]) { await assert.rejects(client.get({ guideId: guide.guide_id, onDate })); }
  status = 200;
  for (body of [null, {}, 'bad json', [{ ...guide, status: 'draft' }], [{ ...guide, status: 'unknown' }], [{ ...guide, updated: false }]]) {
    await assert.rejects(client.list({ onDate }));
  }
  for (body of [{ ...guide, guide_id: 'OTHER' }, { ...guide, content_markdown: null }]) {
    await assert.rejects(client.get({ guideId: guide.guide_id, onDate }));
  }
  body = guide;
  await assert.rejects(client.byPath({ sourcePath: 'OTHER', onDate }));
  status = 'slow';
  const controller = new AbortController();
  const pending = client.list({ onDate, signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  await assert.rejects(createGuidesClient({ baseUrl, timeoutMs: 30 }).get({ guideId: guide.guide_id, onDate }), { name: 'TimeoutError' });
});

test('guide service retains the selection date across search, reader and relative link retrieval', async () => {
  const calls = [];
  const cancelled = [];
  let finish;
  const bridge = Object.fromEntries(['list', 'get', 'byPath'].map((operation) => [operation, (options, requestId) => {
    calls.push({ operation, options, requestId });
    return new Promise((resolve) => { finish = resolve; });
  }]));
  bridge.cancel = (id) => cancelled.push(id);
  bridge.openExternal = async (url) => calls.push({ url });
  const service = createGuidesService(bridge, onDate);
  const listing = service.list({ query: ' Office B ' }); finish([]); await listing;
  const record = service.get({ guideId: guide.guide_id }); finish(guide); await record;
  const controller = new AbortController();
  const linked = service.byPath({ sourcePath: guide.source_path, signal: controller.signal });
  controller.abort(); finish(guide);
  await assert.rejects(linked, { name: 'AbortError' });
  assert.deepEqual(calls.map((call) => call.options.onDate), [onDate, onDate, onDate]);
  assert.equal(calls[0].options.query, 'Office B');
  assert.equal(calls[2].options.sourcePath, guide.source_path);
  assert.deepEqual(cancelled, [calls[2].requestId]);
  assert.equal(new Set(calls.map((call) => call.requestId)).size, 3);
  await service.openExternal('https://example.test/');
  assert.equal(calls.at(-1).url, 'https://example.test/');
});

test('guide service accepts the selected date for searches and retains it for reader and links', async () => {
  const calls = [];
  const bridge = Object.fromEntries(['list', 'get', 'byPath'].map((operation) => [operation, async (options) => {
    calls.push({ operation, ...options });
    return operation === 'list' ? [] : guide;
  }]));
  const initialService = createGuidesService(bridge, onDate);
  await initialService.list({ query: 'Office A', onDate: '2026-11-12' });
  const selectedService = createGuidesService(bridge, '2026-11-12');
  await selectedService.get({ guideId: guide.guide_id });
  await selectedService.byPath({ sourcePath: guide.source_path });
  assert.deepEqual(calls.map((call) => call.onDate), Array(3).fill('2026-11-12'));
  await selectedService.list({ onDate });
  assert.equal(calls.at(-1).onDate, onDate);
});

test('guide links resolve decoded relative paths, preserve headings and reject unsafe destinations', () => {
  const sourcePath = guide.source_path;
  for (const href of ['after-hours-support.md#check-the-agreement', './after-hours-support.md?ignored=1#check-the-agreement',
    '../current/after-hours-support.md#check-the-agreement', '%2e%2e%2fcurrent%2fafter-hours-support.md#check-the-agreement']) {
    assert.deepEqual(resolveGuideLink(href, sourcePath), {
      kind: 'guide', sourcePath: 'guides/current/after-hours-support.md', heading: 'check-the-agreement',
    });
  }
  assert.deepEqual(resolveGuideLink('Öst%20%26.md#Ol%C3%A1', sourcePath), { kind: 'guide', sourcePath: 'guides/current/Öst &.md', heading: 'Olá' });
  assert.deepEqual(resolveGuideLink('#pickup-and-return', sourcePath), { kind: 'heading', heading: 'pickup-and-return' });
  for (const href of ['javascript:alert(1)', 'data:text/html,test', 'file:///tmp/test.md', '//example.test/test',
    'https://user:password@example.test', 'mailto:a@example.test?body=%0d%0abcc:evil', '../../../escape.md', '/absolute.md',
    'bad%escape.md', 'a\\b.md', 'bad%00.md', '', null]) {
    assert.equal(resolveGuideLink(href, sourcePath).kind, 'unsupported', String(href));
  }
  for (const url of ['https://example.test/a?b=1#c', 'http://example.test', 'mailto:desk@example.test?subject=Support']) {
    assert.deepEqual(resolveGuideLink(url, sourcePath), { kind: 'external', url });
    assert.equal(isSupportedExternalLink(url), true);
  }
  const route = guideRoute('path', 'guides/Öst &?#.md', 'check & confirm');
  assert.deepEqual(parseGuideRoute(route), { kind: 'path', value: 'guides/Öst &?#.md', heading: 'check & confirm' });
  for (const route of ['#guides', '#guides/id/%zz', '#guides/id/', `#guides/id/${'x'.repeat(65)}`]) {
    assert.equal(parseGuideRoute(route), null);
  }
});

test('guide IPC restricts frames, validates inputs, cancels and conceals internal errors', async () => {
  const webContents = new EventEmitter();
  webContents.mainFrame = {};
  webContents.ipc = new EventEmitter();
  const handlers = new Map();
  webContents.ipc.handle = (name, handler) => handlers.set(name, handler);
  let signal;
  let finish;
  const client = Object.fromEntries(['list', 'get', 'byPath'].map((operation) => [operation, (options) => {
    signal = options.signal;
    if (options.query === 'error') { throw new Error('private database details'); }
    return new Promise((resolve) => { finish = resolve; });
  }]));
  registerGuidesIPC(webContents, client);
  const event = { senderFrame: webContents.mainFrame };
  const list = handlers.get('guides:list');
  const options = { query: '', onDate };
  for (const invalid of [null, {}, { ...options, query: 1 }, { ...options, onDate: 'yesterday' }]) {
    await assert.rejects(list(event, invalid, 1), /Invalid guide request/);
  }
  await assert.rejects(list({ senderFrame: {} }, options, 1), /Invalid guide request/);
  await assert.rejects(list(event, options, '1'), /Invalid guide request/);
  await assert.rejects(handlers.get('guides:get')(event, { guideId: 'x'.repeat(65), onDate }, 1), /Invalid guide request/);
  await assert.rejects(handlers.get('guides:byPath')(event, { sourcePath: '', onDate }, 1), /Invalid guide request/);
  await assert.rejects(list(event, { query: 'error', onDate }, 1), /^Error: Unable to load guides$/);
  const pending = list(event, options, 2);
  await assert.rejects(list(event, options, 2), /Invalid guide request/);
  webContents.ipc.emit('guides:cancel', { senderFrame: {} }, 2); assert.equal(signal.aborted, false);
  webContents.ipc.emit('guides:cancel', event, 2); assert.equal(signal.aborted, true);
  finish([]); await pending;
  const navigating = handlers.get('guides:byPath')(event, { sourcePath: guide.source_path, onDate }, 3);
  webContents.emit('did-start-navigation', {}, '', true, true); assert.equal(signal.aborted, true);
  finish(guide); await navigating;
  const destroyed = handlers.get('guides:get')(event, { guideId: guide.guide_id, onDate }, 4);
  webContents.emit('destroyed'); assert.equal(signal.aborted, true);
  finish(guide); await destroyed;

  const opened = [];
  registerExternalLinksIPC(webContents, async (url) => opened.push(url));
  const open = handlers.get('guides:openExternal');
  for (const url of ['javascript:alert(1)', 'file:///tmp/test', 'data:text/html,bad', 'ftp://example.test',
    'https://user:password@example.test', '//example.test', 'https://example.test/\n', 'mailto:?body=bad', null]) {
    await assert.rejects(open(event, url), /Unsupported external link/);
  }
  await assert.rejects(open({ senderFrame: {} }, 'https://example.test'), /Unsupported external link/);
  await open(event, 'https://example.test');
  await open(event, 'mailto:desk@example.test');
  assert.deepEqual(opened, ['https://example.test', 'mailto:desk@example.test']);
});
