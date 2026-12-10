// Run against the disposable real API/database via test:integration, or against
// a separately seeded API via test:ui. The complete workflow uses the production
// service; targeted screen race/cleanup checks run separately at the end.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { app } = require('electron');
const { createWindow } = require('../src/main/window.cjs');
const checkCustomerDetails = require('./customer-details-screen.cjs');
const { checkLaptops } = require('./laptops-screen.cjs');
const { checkGuides } = require('./guides-screen.cjs');

app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'company-brain-customers-')));
const timeout = setTimeout(() => {
  console.error('Client UI checks timed out.');
  app.exit(1);
}, 240000);
const compose = (...args) => execFileSync('docker', [
  'compose', '-f', 'compose.client-test.yaml', ...args,
], { cwd: path.join(__dirname, '../..'), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

app.whenReady().then(async () => {
  const window = await createWindow({ show: false });
  const run = (code) => window.webContents.executeJavaScript(code);
  const check = async (condition, message) => {
    assert.ok(await run(condition), message);
    console.log(`PASS ${message}`);
  };
  const waitFor = async (condition) => {
    const deadline = Date.now() + 15000;
    while (!await run(condition)) {
      if (Date.now() > deadline) {
        throw new Error(`Timed out: ${condition}\n${await run('document.body.innerText')}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  };
  const settled = "document.querySelector('#customer-results').getAttribute('aria-busy') === 'false'";
  const rows = "document.querySelectorAll('tbody tr')";
  const search = async (query, typing = false) => {
    const loading = await run(`document.querySelector('input').value = ${JSON.stringify(query)};
      ${typing ? "document.querySelector('input').dispatchEvent(new Event('input', { bubbles: true }))" : "document.querySelector('form').requestSubmit()"};
      !(${settled}) && document.querySelector('#state-title').textContent.includes('${query.trim() ? 'Searching' : 'Loading'}')`);
    assert.ok(loading, 'search immediately displays loading state');
    await waitFor(settled);
  };

  await waitFor(settled);
  await check(`${rows}.length >= 3`, 'actual app loads records from FastAPI');
  await check("document.querySelector('nav[aria-label=\"Main navigation\"] [aria-current=page]').getAttribute('aria-label') === 'Customers'",
    'design shell marks Customers as the active navigation item');
  await check("document.querySelectorAll('.rail button:disabled').length === 0 && !!document.querySelector('nav a[href=\"#guides\"]')",
    'navigation includes the available Support guides section');
  await run("document.querySelector('.skip-link').click()");
  await check("document.activeElement === document.querySelector('#screen')", 'skip link focuses the main content');
  await check("typeof window.require === 'undefined' && typeof window.desktop.customers.list === 'function'",
    'sandboxed renderer uses the isolated customer bridge');
  await check("document.body.textContent.includes('it@westquay.example') && document.body.textContent.includes('Central Office')",
    'API records include support email and site');
  await search('  wEsT qUaY  ');
  await check(`${rows}.length === 1 && ${rows}[0].textContent.includes('CUST-002')`, 'organisation search ignores case and whitespace');
  await search('cust-003', true);
  await check(`${rows}.length === 1 && ${rows}[0].textContent.includes('Harbour Room Events')`, 'typing searches customer IDs');
  await search('cust-00');
  await check(`${rows}.length === 3`, 'partial customer ID search returns all matches');
  await run(`document.querySelector('input').value = 'West Quay';
    document.querySelector('form').requestSubmit();
    document.querySelector('input').value = 'cust-003';
    document.querySelector('form').requestSubmit()`);
  await waitFor(settled);
  await check(`${rows}.length === 1 && ${rows}[0].textContent.includes('CUST-003')`,
    'rapid searches cancel obsolete requests and retain the newest API result');
  await search('<img src=x onerror=alert(1)>');
  await check(`${rows}.length === 0 && document.querySelector('#state-title').textContent === 'No matching customers' && !document.querySelector('img')`,
    'no-results state handles unmatched input safely');
  await run("document.querySelector('#state-action').click()");
  await waitFor(settled);
  await check(`${rows}.length >= 3 && document.querySelector('input').value === '' && document.activeElement === document.querySelector('input')`,
    'clear search restores listing and search focus');
  await search('it@westquay.example');
  await check(`${rows}.length === 0`, 'support email is not searched');

  await checkCustomerDetails({ window, run, check, waitFor, search, compose });

  if (process.env.CUSTOMERS_DISPOSABLE_TEST === '1') {
    await search('live-907');
    await check(`${rows}.length === 1 && ${rows}[0].textContent.includes('Östergård & <script>stored</script>') && !document.querySelector('script:not([src])')`,
      'record inserted only in MariaDB appears as safe text through the complete workflow');
    await search('ÖSTERGÅRD & <script>');
    await check(`${rows}.length === 1 && ${rows}[0].textContent.includes('LIVE-907')`, 'Unicode and special characters survive HTTP query encoding');

    compose('stop', 'api');
    await search('West Quay');
    await check(`${rows}.length === 0 && !document.querySelector('#customer-error').hidden && document.querySelector('#customer-error').textContent === 'Unable to load customers'`,
      'API unavailable replaces stale rows with connection error');
    await check("document.querySelector('input').value === 'West Quay'", 'connection error preserves the search');
    compose('up', '--wait', '--wait-timeout', '90', 'api');
    await run("document.querySelector('#state-action').click()");
    await waitFor(settled);
    await check(`${rows}.length === 1 && ${rows}[0].textContent.includes('CUST-002')`, 'retry recovers the same search after API restart');

    compose('stop', 'db');
    await run("location.hash = '#customers/CUST-002'");
    await waitFor("document.querySelector('#record-results')?.getAttribute('aria-busy') === 'false'");
    await check("!document.querySelector('#record-error').hidden && document.querySelector('#record-content').hidden",
      'customer database failure (HTTP 503) is distinct from missing or laptop-free customers');
    await run("location.hash = '#customers'");
    await waitFor(settled);
    await search('cust-003');
    await check(`${rows}.length === 0 && !document.querySelector('#customer-error').hidden`, 'real database failure (HTTP 503) displays an error');
    compose('up', '--wait', '--wait-timeout', '90', 'db');
    // The test database uses tmpfs: reinitialise and seed after its restart.
    compose('exec', '-T', 'api', 'python', '-m', 'app.seed');
    await run("document.querySelector('#state-action').click()");
    await waitFor(settled);
    await check(`${rows}.length === 1 && ${rows}[0].textContent.includes('CUST-003')`, 'retry recovers after database restart');

    compose('exec', '-T', 'api', 'python', '-c',
      'from app.database import connect_database; c=connect_database(); c.cursor().execute("DELETE FROM customers"); c.close()');
    await search('');
    await check("document.querySelector('#state-title').textContent === 'No customers yet'", 'empty real database has its own state');
    compose('exec', '-T', 'api', 'python', '-m', 'app.seed');
    await run("document.querySelector('#state-action').click()");
    await waitFor(settled);
    await check(`${rows}.length === 3`, 'refresh retrieves newly seeded database records');
  }

  await run("document.querySelector('#clear-search').click()");
  await waitFor(settled);
  if (process.argv.includes('--screenshots')) {
    const screenshotDir = path.join(__dirname, '../test-results/customers');
    fs.mkdirSync(screenshotDir, { recursive: true });
    for (const [name, width, height] of [['desktop', 1120, 760], ['compact', 640, 480]]) {
      window.setSize(width, height);
      await new Promise((resolve) => setTimeout(resolve, 100));
      fs.writeFileSync(path.join(screenshotDir, `${name}.png`), (await window.webContents.capturePage()).toPNG());
      await check('document.documentElement.scrollWidth <= window.innerWidth', `${name} layout contains table overflow`);
      await check(`document.querySelector('.rail').getBoundingClientRect().width === ${width < 960 ? 64 : 184}`,
        `${name} layout uses the design concept navigation width`);
      await check(`getComputedStyle(document.querySelector('.nav-link span')).display ${width < 960 ? '===' : '!=='} 'none'`,
        `${name} layout uses ${width < 960 ? 'accessible icon navigation' : 'visible navigation labels'}`);
    }
  }
  await checkLaptops({ window, run, check, waitFor, compose });
  await checkGuides({ window, run, check, waitFor, compose });
  const raceChecks = await run(`(async () => {
    const { renderCustomersScreen } = await import('./screens/customers.js');
    const host = document.querySelector('#screen');
    const checks = [];
    const check = (condition, message) => {
      if (!condition) { throw new Error(message); }
      checks.push(message);
    };
    const waitFor = async (predicate) => {
      const deadline = Date.now() + 3000;
      while (!predicate()) {
        if (Date.now() > deadline) { throw new Error('Timed out waiting for screen'); }
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    };
    const rows = () => host.querySelectorAll('tbody tr');
    const settled = () => host.querySelector('#customer-results').getAttribute('aria-busy') === 'false';
    const submit = (query) => {
      host.querySelector('input').value = query;
      host.querySelector('form').requestSubmit();
    };
    let dispose;
    let resolveOld;
    let resolveNew;
    let firstSignal;
    dispose = renderCustomersScreen(host, {
      customerService: { list: ({ query, signal }) => new Promise((resolve) => {
        if (query) { resolveNew = resolve; } else { resolveOld = resolve; firstSignal = signal; }
      }) },
    });
    submit('New');
    resolveNew([{ customer_id: 'NEW', organisation_name: '<script>bad()</script>', support_email: 'test@example.test', site: 'New site' }]);
    await waitFor(settled);
    resolveOld([{ customer_id: 'OLD', organisation_name: 'Old result', support_email: '', site: '' }]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    check(firstSignal.aborted && rows().length === 1 && rows()[0].textContent.includes('NEW'),
      'an older response cannot overwrite a newer search');
    check(!host.querySelector('script') && rows()[0].textContent.includes('<script>'),
      'server content is rendered as text');
    dispose();

    let resolveDisposed;
    let disposedSignal;
    dispose = renderCustomersScreen(host, { customerService: { list: ({ signal }) => {
      disposedSignal = signal;
      return new Promise((resolve) => { resolveDisposed = resolve; });
    } } });
    dispose();
    host.textContent = 'Another screen';
    resolveDisposed([]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    check(disposedSignal.aborted && host.textContent === 'Another screen', 'cleanup cancels work without changing another screen');

    const { renderCustomerScreen } = await import('./screens/customer.js');
    const recordSettled = () => host.querySelector('#record-results').getAttribute('aria-busy') === 'false';
    let finishRecord;
    let rejectRecord;
    let recordSignal;
    const customerService = { get: ({ signal }) => {
      recordSignal = signal;
      return new Promise((resolve, reject) => { finishRecord = resolve; rejectRecord = reject; });
    } };
    dispose = renderCustomerScreen(host, { customerId: 'NEW', customerService });
    check(!recordSettled() && host.querySelector('#record-message').textContent === 'Loading customer…'
      && host.querySelector('#record-content').hidden, 'customer loading is visible before a delayed response');
    rejectRecord(new Error('private network details'));
    await waitFor(recordSettled);
    check(!host.querySelector('#record-error').hidden && !host.querySelector('#record-retry').hidden
      && !host.textContent.includes('private network details'), 'detail errors offer retry without leaking transport errors');
    host.querySelector('#record-retry').click();
    check(!recordSettled(), 'retry immediately returns to the loading state');
    finishRecord({ customer_id: 'NEW', organisation_name: '<img src=x onerror=alert(1)>',
      support_email: 'safe@example.test', site: 'New site', laptops: [] });
    await waitFor(recordSettled);
    check(!host.querySelector('#no-laptops').hidden && !host.querySelector('img')
      && host.querySelector('h1').textContent.includes('<img'), 'retry renders a laptop-free customer safely');
    dispose();

    dispose = renderCustomerScreen(host, { customerId: 'OLD', customerService });
    const finishOld = finishRecord;
    const oldSignal = recordSignal;
    dispose();
    dispose = renderCustomerScreen(host, { customerId: 'NEW', customerService });
    finishRecord(null);
    await waitFor(recordSettled);
    finishOld({ customer_id: 'OLD', organisation_name: 'Old customer', laptops: [] });
    await new Promise((resolve) => setTimeout(resolve, 20));
    check(oldSignal.aborted && host.querySelector('#record-message').textContent === 'Customer not found'
      && host.querySelector('#record-content').hidden, 'late customer response cannot replace a different customer’s missing state');
    dispose();

    return checks;
  })()`);
  for (const message of raceChecks) { console.log('PASS ' + message); }
  clearTimeout(timeout);
  window.destroy();
  app.quit();
}).catch((error) => {
  console.error(error);
  app.exit(1);
});
