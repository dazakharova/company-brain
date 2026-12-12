import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, access, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { removePackageTestDirectory } from './helpers/package-cleanup.mjs';

test('package cleanup removes the temporary profile and nested viewer files', async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), 'company-brain-cleanup-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await mkdir(path.join(directory, 'temp'));
  await writeFile(path.join(directory, 'temp', 'viewer.tmp'), 'test');
  await removePackageTestDirectory(directory);
  await assert.rejects(access(directory), { code: 'ENOENT' });
  await removePackageTestDirectory(directory); // An already removed directory is harmless.
});

test('a persistent Windows temp-file lock warns after bounded asynchronous retries', async () => {
  const warnings = [];
  let received;
  const directory = path.join(tmpdir(), 'company-brain-package-test');
  await removePackageTestDirectory(directory, {
    platform: 'win32',
    remove: async (target, options) => {
      received = { target, options };
      throw Object.assign(new Error('resource busy or locked'), { code: 'EBUSY' });
    },
    warn: (message) => warnings.push(message),
  });
  assert.equal(received.target, directory);
  assert.equal(received.options.recursive, true);
  assert.equal(received.options.force, true);
  assert.ok(received.options.maxRetries > 0 && received.options.maxRetries <= 10);
  assert.ok(received.options.retryDelay > 0);
  assert.equal(warnings.length, 1);
  assert.ok(warnings[0].includes(directory));
  assert.match(warnings[0], /EBUSY/);
});

test('Windows access-denied and nonempty-directory lock errors are recoverable', async () => {
  for (const code of ['EPERM', 'ENOTEMPTY']) {
    const warnings = [];
    await removePackageTestDirectory('test-profile', {
      platform: 'win32',
      remove: async () => { throw Object.assign(new Error('locked'), { code }); },
      warn: (message) => warnings.push(message),
    });
    assert.equal(warnings.length, 1, code);
  }
});

test('unexpected filesystem errors and non-Windows errors still fail cleanup', async () => {
  for (const [platform, code] of [['win32', 'EIO'], ['win32', 'EACCES'], ['darwin', 'EBUSY'], ['linux', 'EPERM']]) {
    const error = Object.assign(new Error('unexpected filesystem error'), { code });
    await assert.rejects(removePackageTestDirectory('test-profile', {
      platform,
      remove: async () => { throw error; },
      warn: () => assert.fail('Unexpected errors must not be reduced to warnings'),
    }), (received) => received === error);
  }
});
