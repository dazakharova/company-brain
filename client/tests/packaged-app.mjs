/* global window, document, location */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { chromium } from 'playwright-core';

const require = createRequire(import.meta.url);
const { inspectPackage } = require('../scripts/inspect-package.cjs');
const { executable } = inspectPackage();
const deployed = process.argv.includes('--deployed');
const profile = mkdtempSync(path.join(tmpdir(), 'company-brain-package-'));
// Old settings from the removed screen must not affect upgraded installations.
const oldSettings = JSON.stringify({ apiUrl: 'http://127.0.0.1:1' });
writeFileSync(path.join(profile, 'backend.json'), oldSettings);
let offline = false;
const laptop = { device_id: 'TEST-LT-1', customer_id: 'TEST-CUST-1', manufacturer: 'Test', model: 'Laptop',
  serial_number: 'TEST-001', operating_system: 'Windows 11', site: 'Test office', status: 'active' };
const customer = { customer_id: 'TEST-CUST-1', organisation_name: 'Package verification',
  support_email: 'test@example.test', site: 'Test office', laptops: [laptop] };
const guide = { guide_id: 'TEST-GUIDE-1', title: 'Package test guide', version: '1.0', source_path: 'guides/test.md',
  status: 'published', effective_from: '2026-01-01', effective_until: null, updated: null,
  content_markdown: '# Package test guide\n\n**Formatted content** for package verification.' };
const server = createServer((request, response) => {
  if (offline) { response.writeHead(503).end(); return; }
  const url = new URL(request.url, 'http://localhost');
  const resource = url.pathname.replace(/^\/api\//, '');
  const query = url.searchParams.get('query')?.trim().toLowerCase();
  let result;
  if (resource === 'customers') {
    result = !query || `${customer.customer_id} ${customer.organisation_name}`.toLowerCase().includes(query) ? [customer] : [];
  } else if (resource === `customers/${customer.customer_id}`) { result = customer; }
  else if (resource === 'laptops') { result = !query || laptop.device_id.toLowerCase().includes(query) ? [laptop] : []; }
  else if (resource === `laptops/${laptop.device_id}`) { result = laptop; }
  else if (resource === 'guides') { result = [guide]; }
  else if (resource === `guides/${guide.guide_id}`) { result = guide; }
  response.writeHead(result === undefined ? 404 : 200, { 'Content-Type': 'application/json' }).end(JSON.stringify(result ?? {}));
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const apiUrl = `http://127.0.0.1:${server.address().port}/api`;
const env = { ...process.env };
delete env.COMPANY_BRAIN_API_URL;
if (!deployed) { env.COMPANY_BRAIN_API_URL = apiUrl; }
for (const key of ['NODE_OPTIONS', 'NODE_EXTRA_CA_CERTS', 'ELECTRON_RUN_AS_NODE']) { delete env[key]; }
let browser;
let child;
let diagnostics = '';

async function launch() {
  // CDP is enabled only by this external test runner, never by normal startup.
  child = spawn(executable, ['--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1', `--user-data-dir=${profile}`],
    { cwd: tmpdir(), env, stdio: ['ignore', 'pipe', 'pipe'] });
  const endpoint = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Packaged app did not start: ${diagnostics}`)), 30000);
    child.once('error', (error) => { clearTimeout(timer); reject(error); });
    child.once('exit', (code) => { clearTimeout(timer); reject(new Error(`Packaged app exited (${code}): ${diagnostics}`)); });
    const output = (chunk) => {
      diagnostics += chunk;
      const match = /DevTools listening on (ws:\/\/[^\s]+)/.exec(diagnostics);
      if (match) { clearTimeout(timer); resolve(match[1]); }
    };
    child.stdout.on('data', output);
    child.stderr.on('data', output);
  });
  browser = await chromium.connectOverCDP(endpoint);
  const context = browser.contexts()[0];
  const page = context.pages()[0] || await context.waitForEvent('page');
  page.setDefaultTimeout(20000);
  await page.waitForFunction(() => typeof window.desktop?.customers?.list === 'function');
  await page.locator('nav[aria-label="Main navigation"]').waitFor();
  return page;
}

async function stop() {
  await browser?.close();
  if (child && child.exitCode === null && child.signalCode === null) {
    const exited = once(child, 'exit');
    child.kill();
    const timer = setTimeout(() => child.kill('SIGKILL'), 5000);
    await exited;
    clearTimeout(timer);
  }
  child = undefined;
  browser = undefined;
}

try {
  let page = await launch();
  assert.equal(await page.evaluate(() => typeof window.require), 'undefined');
  assert.equal(await page.evaluate(() => typeof window.desktop.backend), 'undefined');
  assert.equal(await page.locator('nav a').count(), 3);
  assert.equal(await page.locator('a[href="#settings"]').count(), 0);
  console.log('PASS packaged restricted bridge and navigation without backend settings');

  await page.locator('nav a[href="#customers"]').click();
  await page.locator('#customer-rows tr').first().waitFor();
  const customerId = await page.locator('.customer-row-link').first().textContent();
  assert.ok(customerId);
  await page.locator('.customer-row-link').first().click();
  await page.locator('#record-content').waitFor({ state: 'visible' });
  await page.locator('nav a[href="#devices"]').click();
  await page.locator('#laptop-rows tr').first().waitFor();
  const deviceId = await page.locator('.laptop-row-link').first().textContent();
  await page.locator('#laptop-search').fill(deviceId);
  await page.locator('#laptop-search').press('Enter');
  await page.waitForFunction(() => document.querySelector('#laptop-results').getAttribute('aria-busy') === 'false');
  await page.locator('.laptop-row-link').first().click();
  await page.locator('#laptop-details').waitFor({ state: 'visible' });
  await page.locator('#laptop-owner').click();
  await page.locator('#record-content').waitFor({ state: 'visible' });
  await page.locator('nav a[href="#guides"]').click();
  await page.locator('#guide-list a').first().waitFor();
  await page.locator('#guide-list a').first().click();
  await page.locator('#guide-markdown').waitFor({ state: 'visible' });
  assert.ok(await page.locator('#guide-markdown').textContent());
  console.log(`PASS packaged customer, laptop, owner, search, guide and Markdown workflows (${deployed ? 'deployed HTTPS API' : 'local fixture API'})`);

  if (!deployed) {
    offline = true;
    await page.locator('nav a[href="#customers"]').click();
    await page.locator('#customer-error').waitFor({ state: 'visible' });
    offline = false;
    await page.locator('#state-action').click();
    await page.locator('#customer-rows tr').first().waitFor();
    console.log('PASS packaged API failure and retry');
  }
  await page.evaluate(() => { location.hash = '#settings'; });
  await page.waitForFunction(() => document.querySelector('h1')?.textContent === 'Page not found');
  await page.locator('#screen a[href="#customers"]').click();
  await page.locator('#customer-rows tr').first().waitFor();
  const screenshotDir = path.resolve('test-results/packaged');
  mkdirSync(screenshotDir, { recursive: true });
  await page.screenshot({ path: path.join(screenshotDir, `${process.platform}-customers.png`) });
  await stop();
  diagnostics = '';
  page = await launch();
  await page.locator('#customer-rows tr').first().waitFor();
  assert.equal(readFileSync(path.join(profile, 'backend.json'), 'utf8'), oldSettings);
  console.log('PASS packaged restart uses startup configuration and ignores legacy saved settings');
} catch (error) {
  console.error(diagnostics);
  throw error;
} finally {
  await stop();
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
