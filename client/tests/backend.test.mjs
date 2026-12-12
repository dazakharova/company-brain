import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const { DEPLOYED_API_URL, backendApiUrl, createBackendTransport } = require('../src/main/backend.cjs');

test('packaged and development defaults support a validated launch-time API override', () => {
  assert.equal(backendApiUrl({ isPackaged: true, env: {} }), DEPLOYED_API_URL);
  assert.equal(backendApiUrl({ isPackaged: false, env: {} }), 'http://127.0.0.1:8000');
  for (const isPackaged of [true, false]) {
    for (const apiUrl of ['https://api.example.test/v1/', 'http://127.0.0.1:19000']) {
      assert.equal(backendApiUrl({ isPackaged, env: { COMPANY_BRAIN_API_URL: apiUrl } }), apiUrl);
    }
  }
  for (const value of ['file:///tmp/api', 'https://user:password@api.test', 'https://api.test?key=secret', 'https://api.test#x', '', {}]) {
    assert.throws(() => backendApiUrl({ isPackaged: true, env: { COMPANY_BRAIN_API_URL: value } }));
  }
});

test('extra certificate trust is applied only to the exact deployed HTTPS origin', async (t) => {
  const calls = [];
  const transport = createBackendTransport({
    certificateFile: path.resolve('../deploy/proxy/company-brain.crt'),
    fetchImpl: (url, options) => { calls.push({ url, options }); return Promise.resolve('ok'); },
  });
  t.after(() => transport.close());
  for (const origin of [DEPLOYED_API_URL, 'https://vamk.net:33002', 'https://other.test', 'http://vamk.net:33001']) {
    await transport.fetchImpl(`${origin}/customers`, { redirect: 'error' });
  }
  assert.ok(calls[0].options.dispatcher);
  assert.equal(calls[0].options.redirect, 'error');
  assert.ok(calls.slice(1).every(({ options }) => !Object.hasOwn(options, 'dispatcher')));
});

