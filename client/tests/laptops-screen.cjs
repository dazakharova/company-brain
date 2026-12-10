const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const checkLaptopDetails = require('./laptop-details-screen.cjs');

// Reuse the production window and API. Database changes and outages are restricted
// to the integration runner's disposable stack; test:ui remains read-only.
async function checkLaptops({ window, run, check, waitFor, compose }) {
  const disposable = process.env.CUSTOMERS_DISPOSABLE_TEST === '1';
  const storedLaptop = {
    device_id: "LIVE-ÖST-%_!&+?'907", customer_id: 'CUST-002',
    manufacturer: 'Stored & <script>device</script>', model: 'Live model',
    serial_number: 'DATABASE-ONLY-907', operating_system: 'Stored OS',
    site: 'Stored laptop site', status: 'retired',
  };
  const populate = () => {
    compose('exec', '-T', 'api', 'python', '-m', 'app.import_data', '/imports', '--only', 'customers', 'laptops');
    compose('exec', '-T', 'api', 'python', '-c', [
      'from app.database import connect_database',
      'c=connect_database()',
      `c.cursor().execute("INSERT INTO laptops (device_id, customer_id, manufacturer, model, serial_number, operating_system, site, status) VALUES (%s,%s,%s,%s,%s,%s,%s,%s)", tuple(${JSON.stringify(storedLaptop)}.values()))`,
      'c.close()',
    ].join('; '));
  };
  if (disposable) { populate(); }

  const settled = "document.querySelector('#laptop-results')?.getAttribute('aria-busy') === 'false'";
  const rows = "document.querySelectorAll('#laptop-rows tr')";
  const search = async (query, typing = false) => {
    const loading = await run(`document.querySelector('#laptop-search').value = ${JSON.stringify(query)};
      ${typing ? "document.querySelector('#laptop-search').dispatchEvent(new Event('input', { bubbles: true }))" : "document.querySelector('form').requestSubmit()"};
      !(${settled}) && document.querySelector('#state-title').textContent === '${query.trim() ? 'Searching' : 'Loading'} laptops…'`);
    assert.ok(loading, 'laptop search immediately shows loading and clears stale rows');
    await waitFor(settled);
  };
  const clear = async () => {
    await run("document.querySelector('#clear-search').click()");
    await waitFor(settled);
  };
  await run("document.querySelector('a[href=\"#devices\"]').click()");
  await waitFor(settled);
  const count = await run(`${rows}.length`);
  assert.equal(count, disposable ? 13 : 12, 'laptop listing retrieves imported API records');
  await check("document.querySelector('h1').textContent === 'Laptops' && document.querySelector('nav [aria-current=page]').hash === '#devices'",
    'Devices navigation opens Laptops with the active design marker');
  await check("typeof window.require === 'undefined' && typeof window.desktop.laptops.list === 'function'",
    'laptops use the sandboxed preload bridge');
  await check("Array.from(document.querySelectorAll('thead th'), th => th.textContent).join('|') === 'Device ID|Laptop|Customer|Status'",
    'laptop list follows the four-column design concept');
  await check(`${rows}[0].querySelector('th').scope === 'row' && document.querySelector('.table-scroll').tabIndex === 0`,
    'laptop table has semantic row headers and keyboard scrolling');
  await check("Array.from(document.querySelectorAll('.cb-badge'), badge => badge.textContent).includes('Active') && document.body.textContent.includes('In repair') && document.body.textContent.includes('Retired')",
    'all laptop statuses have readable labels');
  await run("document.querySelector('.skip-link').click()");
  await check("document.activeElement.id === 'screen' && document.querySelector('h1').textContent === 'Laptops'",
    'skip link focuses the current laptop screen without changing views');
  await search('  lT-1042  ');
  await check(`${rows}.length === 1 && ${rows}[0].textContent.includes('LT-1042') && ${rows}[0].textContent.includes('Dell Latitude 5450') && ${rows}[0].textContent.includes('West Quay Accounting') && ${rows}[0].textContent.includes('In repair')`,
    'device ID search retrieves the correct laptop, owning customer and status');
  await search('lt-104', true);
  await check(`${rows}.length === 4`, 'typing a partial device ID returns all four matching laptops');
  await run(`document.querySelector('#laptop-search').value = 'LT-1042';
    document.querySelector('form').requestSubmit();
    document.querySelector('#laptop-search').value = 'LT-1033';
    document.querySelector('form').requestSubmit()`);
  await waitFor(settled);
  await check(`${rows}.length === 1 && ${rows}[0].textContent.includes('LT-1033') && ${rows}[0].textContent.includes('Retired')`,
    'rapid device searches retain the newest API result');
  await clear();
  await check(`${rows}.length === ${count} && document.querySelector('input').value === '' && document.activeElement.id === 'laptop-search'`,
    'clear button restores every laptop and search focus');
  await search('  \t  ');
  await check(`${rows}.length === ${count}`, 'whitespace-only search restores the full laptop list');
  for (const query of ['CUST-002', 'Dell', 'West Quay Accounting', '<img src=x onerror=alert(1)>']) {
    await search(query);
    await check(`${rows}.length === 0 && document.querySelector('#state-title').textContent === 'No matching laptops' && !document.querySelector('img')`,
      `device search treats ${JSON.stringify(query)} as literal ID text`);
  }
  await run("document.querySelector('#state-action').click()");
  await waitFor(settled);
  await check(`${rows}.length === ${count} && document.querySelector('input').value === '' && document.activeElement.id === 'laptop-search'`,
    'no-results Clear search action restores the laptop list');

  if (disposable) {
    await search("  öST-%_!&+?'  ");
    await check(`${rows}.length === 1 && ${rows}[0].textContent.includes(${JSON.stringify(storedLaptop.device_id)}) && ${rows}[0].textContent.includes('Stored & <script>device</script> Live model') && !document.querySelector('script:not([src])')`,
      'database-only laptop proves real storage, Unicode encoding and safe rendering');
    await search('%_');
    await check(`${rows}.length === 1`, 'wildcards in device IDs are literal through the complete workflow');

    compose('stop', 'api');
    await search('lt-1042');
    await check(`${rows}.length === 0 && !document.querySelector('#laptop-error').hidden && document.querySelector('#laptop-error').textContent === 'Unable to load laptops' && document.querySelector('input').value === 'lt-1042'`,
      'API outage removes stale laptops, shows connection error and preserves query');
    compose('up', '--wait', '--wait-timeout', '90', 'api');
    await run("document.querySelector('#state-action').click()");
    await waitFor(settled);
    await check(`${rows}.length === 1 && ${rows}[0].textContent.includes('LT-1042')`,
      'retry repeats the device search after the API recovers');

    compose('stop', 'db');
    await search('lt-1033');
    await check(`${rows}.length === 0 && !document.querySelector('#laptop-error').hidden`,
      'database outage (HTTP 503) is an error rather than no matching laptops');
    compose('up', '--wait', '--wait-timeout', '90', 'db');
    compose('exec', '-T', 'api', 'python', '-m', 'app.migrate', 'upgrade');
    populate();
    await run("document.querySelector('#state-action').click()");
    await waitFor(settled);
    await check(`${rows}.length === 1 && ${rows}[0].textContent.includes('LT-1033')`,
      'retry recovers the device search after database restart');

    compose('exec', '-T', 'api', 'python', '-c',
      'from app.database import connect_database; c=connect_database(); c.cursor().execute("DELETE FROM laptops"); c.close()');
    await clear();
    await check("document.querySelector('#state-title').textContent === 'No laptops yet' && document.querySelector('#state-action').textContent === 'Refresh'",
      'an empty laptop database offers Refresh');
    populate();
    await run("document.querySelector('#state-action').click()");
    await waitFor(settled);
    await check(`${rows}.length === ${count}`, 'Refresh retrieves newly stored laptops');
  }

  await search('lt-1042', true);
  await run("document.querySelector('#laptop-search').value = 'lt-103'; document.querySelector('#laptop-search').dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('a[href=\"#customers\"]').click()");
  await waitFor("document.querySelector('#customer-results')?.getAttribute('aria-busy') === 'false'");
  await run("document.querySelector('a[href=\"#devices\"]').click()");
  await waitFor(settled);
  await check(`${rows}.length === 4 && document.querySelector('#laptop-search').value === 'lt-103'`,
    'navigation cancels pending laptop work and preserves the latest typed query');
  await clear();

  if (process.argv.includes('--screenshots')) {
    const directory = path.join(__dirname, '../test-results/laptops');
    fs.mkdirSync(directory, { recursive: true });
    for (const [name, width, height] of [['desktop', 1120, 760], ['compact', 640, 480]]) {
      window.setSize(width, height);
      await new Promise((resolve) => setTimeout(resolve, 100));
      fs.writeFileSync(path.join(directory, `${name}.png`), (await window.webContents.capturePage()).toPNG());
      await check('document.documentElement.scrollWidth <= window.innerWidth', `${name} laptop layout contains table overflow`);
      await check(`document.querySelector('.rail').getBoundingClientRect().width === ${width < 960 ? 64 : 184}`,
        `${name} laptop layout uses the design navigation width`);
      await check(`document.querySelector('.table-scroll').scrollWidth ${width < 960 ? '>' : '<='} document.querySelector('.table-scroll').clientWidth`,
        `${name} laptop table remains reachable within its own scroll region`);
    }
  }

  await checkLaptopDetails({ window, run, check, waitFor, search, compose, populate, storedLaptop });

  const raceChecks = await run(`(async () => {
    const { renderLaptopsScreen } = await import('./screens/laptops.js');
    const host = document.createElement('div');
    document.body.append(host);
    const checks = [];
    const check = (condition, message) => {
      if (!condition) { throw new Error(message); }
      checks.push(message);
    };
    const wait = () => new Promise(resolve => setTimeout(resolve, 20));
    const laptop = ${JSON.stringify(storedLaptop)};
    let old, latest, oldSignal;
    let dispose = renderLaptopsScreen(host, {
      customerService: { list: async () => [] },
      laptopService: { list: ({ query, signal }) => new Promise(resolve => {
        if (query) { latest = resolve; } else { old = resolve; oldSignal = signal; }
      }) },
    });
    check(host.querySelector('#laptop-results').getAttribute('aria-busy') === 'true' && host.querySelector('#state-title').textContent === 'Loading laptops…',
      'initial laptop request exposes a loading state');
    host.querySelector('input').value = 'New';
    host.querySelector('form').requestSubmit();
    latest([{ ...laptop, device_id: 'NEW' }]);
    await wait();
    old([{ ...laptop, device_id: 'OLD' }]);
    await wait();
    check(oldSignal.aborted && host.querySelectorAll('tbody tr').length === 1 && host.querySelector('tbody th').textContent === 'NEW',
      'an obsolete laptop response cannot overwrite the latest result');
    check(!host.querySelector('script') && host.querySelector('tbody').textContent.includes('<script>'),
      'laptop API values are rendered safely as text');
    check(host.querySelector('tbody').textContent.includes(laptop.customer_id),
      'a missing owner name retains the API customer ID');
    dispose();

    let pendingSignal;
    dispose = renderLaptopsScreen(host, {
      customerService: { list: async () => { throw new Error('lookup unavailable'); } },
      laptopService: { list: ({ signal }) => { pendingSignal = signal; return new Promise(() => {}); } },
    });
    await wait();
    check(pendingSignal.aborted && !host.querySelector('#laptop-error').hidden,
      'customer lookup failure shows an error and cancels the paired laptop request');
    dispose();

    let finish, signal;
    dispose = renderLaptopsScreen(host, {
      customerService: { list: async () => [] },
      laptopService: { list: options => { signal = options.signal; return new Promise(resolve => { finish = resolve; }); } },
    });
    dispose();
    host.textContent = 'Another screen';
    finish([]);
    await wait();
    check(signal.aborted && host.textContent === 'Another screen',
      'laptop cleanup cancels work without changing another screen');
    host.remove();
    return checks;
  })()`);
  for (const message of raceChecks) { console.log('PASS ' + message); }
}

module.exports = { checkLaptops };
