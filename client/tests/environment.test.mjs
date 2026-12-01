import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const { loadClientEnvironment } = require('../src/main/environment.cjs');

test('root env file supplies client settings while explicit environment values win', (t) => {
  const directory = mkdtempSync(path.join(tmpdir(), 'company-brain-env-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const envFile = path.join(directory, '.env');
  writeFileSync(envFile, [
    '# shared local configuration',
    'COMPANY_BRAIN_API_URL="https://api.example.test/v1" # API base URL',
    'CLIENT_TEST_API_PORT=18008',
    'DB_PASSWORD=must-stay-private',
    'CUSTOMERS_DISPOSABLE_TEST=1',
    'NODE_OPTIONS=--inspect',
  ].join('\n'));

  const env = {};
  loadClientEnvironment({ envFile, env });
  assert.deepEqual(env, {
    COMPANY_BRAIN_API_URL: 'https://api.example.test/v1',
    CLIENT_TEST_API_PORT: '18008',
  });
  const overridden = { COMPANY_BRAIN_API_URL: 'http://127.0.0.1:19000', CLIENT_TEST_API_PORT: '19001' };
  loadClientEnvironment({ envFile, env: overridden });
  assert.deepEqual(overridden, {
    COMPANY_BRAIN_API_URL: 'http://127.0.0.1:19000', CLIENT_TEST_API_PORT: '19001',
  });
  loadClientEnvironment({ envFile: path.join(directory, 'missing.env'), env });
  assert.equal(env.CLIENT_TEST_API_PORT, '18008');
  assert.throws(() => loadClientEnvironment({ envFile: directory, env }), { code: 'EISDIR' });
});
