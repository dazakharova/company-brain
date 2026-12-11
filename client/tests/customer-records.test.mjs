import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createCustomerRecordsService } from '../src/renderer/services/customer-records.js';
import { agreementValidity } from '../src/renderer/screens/customer.js';

const require = createRequire(import.meta.url);
const { createCustomersClient, registerCustomersIPC } = require('../src/main/customers.cjs');
const { createAgreementsClient, createPdfOpener, pdfFileName, registerAgreementsIPC } = require('../src/main/agreements.cjs');

const agreement = {
  agreement_id: 'AGR-002-2026B', customer_id: 'CUST-002', title: 'Premium IT support',
  support_plan: 'Premium', valid_from: '2026-10-01', valid_until: '2027-09-30', is_current: true,
};
const ticket = {
  ticket_id: 'HD-230', customer_id: 'CUST-002', device_id: 'LT-1042', opened_at: '2026-11-20T16:45:00Z',
  title: 'Laptop fails on Friday evening', description: 'Does not start.', status: 'open', resolution: null,
};
const pdf = Buffer.from('%PDF-1.7\nsample agreement\n%%EOF\n');

async function startServer(t, handler) {
  const received = [];
  const server = createServer((request, response) => {
    received.push(request.url);
    handler(request, response);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { received, baseUrl: `http://127.0.0.1:${server.address().port}/api/` };
}

function fakeWebContents() {
  const webContents = new EventEmitter();
  const handlers = new Map();
  webContents.mainFrame = {};
  webContents.ipc = new EventEmitter();
  webContents.ipc.handle = (name, handler) => handlers.set(name, handler);
  return { webContents, handlers, event: { senderFrame: webContents.mainFrame } };
}

test('customer agreements and tickets use encoded sub-resource paths, map 404 to null, and reject corrupt records', async (t) => {
  let status = 200;
  let body = [agreement];
  const { received, baseUrl } = await startServer(t, (_request, response) => {
    if (status === 'slow') { return; }
    response.writeHead(status, { 'Content-Type': 'application/json' });
    response.end(typeof body === 'string' ? body : JSON.stringify(body));
  });
  const customers = createCustomersClient({ baseUrl });
  assert.deepEqual(await customers.agreements({ customerId: 'CUST-002' }), [agreement]);
  assert.equal(received.at(-1), '/api/customers/CUST-002/agreements');
  body = [ticket, { ...ticket, ticket_id: 'HD-214', device_id: null, status: 'resolved', resolution: 'Replaced dock.' }];
  assert.deepEqual(await customers.tickets({ customerId: 'CUST-002' }), body);
  assert.equal(received.at(-1), '/api/customers/CUST-002/tickets');
  body = [];
  assert.deepEqual(await customers.tickets({ customerId: ' Ö/?# ' }), []);
  assert.equal(received.at(-1), `/api/customers/${encodeURIComponent(' Ö/?# ')}/tickets`);

  status = 404;
  assert.equal(await customers.agreements({ customerId: 'UNKNOWN' }), null);
  assert.equal(await customers.tickets({ customerId: 'UNKNOWN' }), null);
  for (status of [422, 500, 503]) {
    await assert.rejects(customers.agreements({ customerId: 'CUST-002' }));
    await assert.rejects(customers.tickets({ customerId: 'CUST-002' }));
  }
  status = 200;
  for (body of [null, {}, 'invalid json', [{}], [{ ...agreement, customer_id: 'OTHER' }],
    [{ ...agreement, is_current: 'true' }], [{ ...agreement, valid_from: '1 Oct 2026' }],
    [{ ...agreement, valid_from: '2028-01-01' }], [{ ...agreement, title: '' }]]) {
    await assert.rejects(customers.agreements({ customerId: 'CUST-002' }));
  }
  for (body of [null, {}, [{}], [{ ...ticket, customer_id: 'OTHER' }], [{ ...ticket, status: 'closed' }],
    [{ ...ticket, opened_at: 'yesterday' }], [{ ...ticket, device_id: 1042 }], [{ ...ticket, resolution: '' }]]) {
    await assert.rejects(customers.tickets({ customerId: 'CUST-002' }));
  }
  status = 'slow';
  const controller = new AbortController();
  const pending = customers.tickets({ customerId: 'CUST-002', signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
});

test('agreement PDF download accepts only a real PDF from the configured API without redirects', async (t) => {
  let reply = (response) => response.writeHead(200, { 'Content-Type': 'application/pdf' }).end(pdf);
  const { received, baseUrl } = await startServer(t, (_request, response) => reply(response));
  const client = createAgreementsClient({ baseUrl, maxBytes: 64 });
  assert.deepEqual(await client.pdf({ agreementId: 'AGR-002-2026B' }), pdf);
  assert.equal(received.at(-1), '/api/agreements/AGR-002-2026B/pdf');
  await client.pdf({ agreementId: '../x?y' });
  assert.equal(received.at(-1), `/api/agreements/${encodeURIComponent('../x?y')}/pdf`);
  const failures = [
    (response) => response.writeHead(404, { 'Content-Type': 'application/json' }).end('{"detail":"Agreement not found"}'),
    (response) => response.writeHead(503).end(),
    (response) => response.writeHead(302, { Location: 'https://elsewhere.example/x.pdf' }).end(),
    (response) => response.writeHead(200, { 'Content-Type': 'text/html' }).end(pdf),
    (response) => response.writeHead(200, { 'Content-Type': 'application/pdf' }).end('<html>not a pdf</html>'),
    (response) => response.writeHead(200, { 'Content-Type': 'application/pdf' }).end(Buffer.concat([pdf, Buffer.alloc(64)])),
    (response) => {
      // Too large even without a Content-Length header (chunked transfer).
      response.writeHead(200, { 'Content-Type': 'application/pdf', 'Transfer-Encoding': 'chunked' });
      response.write(pdf);
      response.end(Buffer.alloc(64));
    },
  ];
  for (reply of failures) {
    await assert.rejects(client.pdf({ agreementId: 'AGR-002-2026B' }));
  }
  reply = () => {};
  await assert.rejects(createAgreementsClient({ baseUrl, timeoutMs: 30 }).pdf({ agreementId: 'AGR-002-2026B' }),
    { name: 'TimeoutError' });
});

const shortHash = (id) => createHash('sha256').update(id, 'utf8').digest('hex').slice(0, 8);

test('PDF opener writes private temporary files and removes them on cleanup', async (t) => {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'company-brain-opener-test-'));
  t.after(() => rm(tempRoot, { recursive: true, force: true }));
  const opened = [];
  let viewerError = '';
  const opener = createPdfOpener({ tempRoot, openPath: async (file) => { opened.push(file); return viewerError; } });
  await opener.open('AGR-002-2026B', pdf);
  const [folder] = await readdir(tempRoot);
  const directory = path.join(tempRoot, folder);
  assert.equal(opened[0], path.join(directory, `agreement-AGR-002-2026B-${shortHash('AGR-002-2026B')}.pdf`));
  assert.deepEqual(await readFile(opened[0]), pdf);
  if (process.platform !== 'win32') {
    assert.equal((await stat(directory)).mode & 0o777, 0o700);
    assert.equal((await stat(opened[0])).mode & 0o777, 0o600);
  }
  await opener.open('AGR-002-2026B', pdf);
  assert.deepEqual(await readdir(tempRoot), [folder], 'one folder per session, reused');
  viewerError = 'No application knows how to open this file';
  await assert.rejects(opener.open('AGR-001-2026', pdf), /PDF viewer/);
  opener.cleanup();
  assert.deepEqual(await readdir(tempRoot), []);
  opener.cleanup();
});

test('PDF file names are readable, unique per ID, and cannot leave the temporary folder', () => {
  assert.equal(pdfFileName('AGR 2026'), `agreement-AGR_2026-${shortHash('AGR 2026')}.pdf`);
  assert.equal(pdfFileName('AGR-Östergård-1'), `agreement-AGR-_sterg_rd-1-${shortHash('AGR-Östergård-1')}.pdf`);
  // Same readable part, different IDs: the hash keeps the files apart.
  assert.notEqual(pdfFileName('AGR 2026'), pdfFileName('AGR_2026'));
  assert.notEqual(pdfFileName('AGR-Ö'), pdfFileName('AGR-Ä'));
  const long = pdfFileName('x'.repeat(64));
  assert.equal(long, `agreement-${'x'.repeat(40)}-${shortHash('x'.repeat(64))}.pdf`);
  for (const id of ['../AGR', '..', '.hidden', 'a/b', 'a\\b', 'C:\\x', 'a\u0000b', '😀 emoji']) {
    const name = pdfFileName(id);
    assert.match(name, /^agreement-[A-Za-z0-9._-]{1,40}-[0-9a-f]{8}\.pdf$/, id);
    assert.equal(path.basename(name), name, id);
  }
});

test('agreement IDs with spaces and umlauts open their PDF with the original ID in the API request', async (t) => {
  const { received, baseUrl } = await startServer(t,
    (_request, response) => response.writeHead(200, { 'Content-Type': 'application/pdf' }).end(pdf));
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'company-brain-opener-test-'));
  t.after(() => rm(tempRoot, { recursive: true, force: true }));
  const opened = [];
  const opener = createPdfOpener({ tempRoot, openPath: async (file) => { opened.push(file); return ''; } });
  t.after(() => opener.cleanup());
  const { webContents, handlers, event } = fakeWebContents();
  registerAgreementsIPC(webContents, createAgreementsClient({ baseUrl }), opener);
  const open = handlers.get('agreement-pdf:get');
  assert.equal(await open(event, 'AGR 2026', 1), true);
  assert.equal(await open(event, 'AGR-Östergård-1', 2), true);
  assert.deepEqual(received, ['/api/agreements/AGR%202026/pdf',
    `/api/agreements/${encodeURIComponent('AGR-Östergård-1')}/pdf`]);
  assert.deepEqual(opened.map((file) => path.basename(file)), [pdfFileName('AGR 2026'), pdfFileName('AGR-Östergård-1')]);
  for (const file of opened) {
    assert.deepEqual(await readFile(file), pdf);
  }
});

test('agreement PDF IPC validates requests, opens only downloaded files, and conceals failures', async () => {
  const { webContents, handlers, event } = fakeWebContents();
  const opened = [];
  let finish;
  let signal;
  registerAgreementsIPC(webContents, {
    pdf: ({ agreementId, signal: requestSignal }) => {
      signal = requestSignal;
      if (agreementId === 'error') { return Promise.reject(new Error('https://internal-host:8000 refused')); }
      return new Promise((resolve) => { finish = resolve; });
    },
  }, { open: async (id, bytes) => { opened.push({ id, bytes }); } });
  const open = handlers.get('agreement-pdf:get');
  for (const id of ['', 'a'.repeat(65), null, 7]) {
    await assert.rejects(open(event, id, 1), /Invalid detail request/);
  }
  await assert.rejects(open({ senderFrame: {} }, 'AGR-002-2026B', 1), /Invalid detail request/);
  await assert.rejects(open(event, 'error', 1), /^Error: Unable to load record$/);
  const pending = open(event, 'AGR-002-2026B', 2);
  finish(pdf);
  assert.equal(await pending, true);
  assert.deepEqual(opened, [{ id: 'AGR-002-2026B', bytes: pdf }]);
  const cancelled = open(event, 'AGR-001-2026', 3);
  webContents.ipc.emit('agreement-pdf:cancel', event, 3);
  assert.equal(signal.aborted, true);
  finish(pdf);
  await assert.rejects(cancelled, /Unable to load record/);
  assert.equal(opened.length, 1, 'a cancelled download is never opened');
});

test('customer IPC exposes agreements and tickets with the same restrictions as details', async () => {
  const { webContents, handlers, event } = fakeWebContents();
  const calls = [];
  registerCustomersIPC(webContents, {
    agreements: async (options) => { calls.push(['agreements', options.customerId]); return [agreement]; },
    tickets: async (options) => { calls.push(['tickets', options.customerId]); throw new Error('db password'); },
  });
  assert.deepEqual(await handlers.get('customer-agreements:get')(event, 'CUST-002', 1), [agreement]);
  await assert.rejects(handlers.get('customer-tickets:get')(event, 'CUST-002', 1), /^Error: Unable to load record$/);
  await assert.rejects(handlers.get('customer-tickets:get')({ senderFrame: {} }, 'CUST-002', 2), /Invalid detail request/);
  assert.deepEqual(calls, [['agreements', 'CUST-002'], ['tickets', 'CUST-002']]);
});

test('customer records service passes exact IDs and cancels each bridge separately', async () => {
  const cancelled = [];
  const calls = [];
  let finish;
  const bridge = (name, operation) => ({
    [operation]: (id, requestId) => { calls.push({ name, id, requestId }); return new Promise((resolve) => { finish = resolve; }); },
    cancel: (requestId) => cancelled.push({ name, requestId }),
  });
  const service = createCustomerRecordsService({
    customerAgreements: bridge('agreements', 'get'),
    customerTickets: bridge('tickets', 'get'),
    agreementPdf: bridge('pdf', 'open'),
  });
  const agreements = service.agreements({ customerId: ' CUST-002 ' });
  finish([agreement]);
  assert.deepEqual(await agreements, [agreement]);
  const controller = new AbortController();
  const tickets = service.tickets({ customerId: 'CUST-002', signal: controller.signal });
  controller.abort();
  finish([]);
  await assert.rejects(tickets, { name: 'AbortError' });
  const opening = service.openAgreementPdf({ agreementId: 'AGR-002-2026B' });
  finish(true);
  assert.equal(await opening, true);
  assert.deepEqual(calls.map(({ name, id }) => [name, id]),
    [['agreements', ' CUST-002 '], ['tickets', 'CUST-002'], ['pdf', 'AGR-002-2026B']]);
  assert.deepEqual(cancelled, [{ name: 'tickets', requestId: calls[1].requestId }]);
});

test('agreement validity labels follow the API flag and the UTC date', () => {
  const today = '2026-12-10';
  assert.deepEqual(agreementValidity(agreement, today), ['Current', 'success']);
  assert.deepEqual(agreementValidity({ ...agreement, is_current: false, valid_until: '2026-09-30' }, today), ['Expired', '']);
  assert.deepEqual(agreementValidity({ ...agreement, is_current: false, valid_from: '2027-01-01' }, today), ['Upcoming', '']);
  assert.deepEqual(agreementValidity({ ...agreement, is_current: false }, today), ['Not current', '']);
});
