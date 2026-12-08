const fs = require('node:fs');
const path = require('node:path');

module.exports = async function checkCustomerDetails({ window, run, check, waitFor, search, compose }) {
  const settled = "document.querySelector('#record-results')?.getAttribute('aria-busy') === 'false'";
  const listSettled = "document.querySelector('#customer-results')?.getAttribute('aria-busy') === 'false'";
  const navigate = async (hash) => {
    await run(`location.hash = ${JSON.stringify(hash)}`);
    await waitFor(`location.hash === ${JSON.stringify(hash)} && (${settled})`);
  };
  const screenshot = async (name) => {
    if (!process.argv.includes('--screenshots')) { return; }
    const directory = path.join(__dirname, '../test-results/customers');
    fs.mkdirSync(directory, { recursive: true });
    for (const [size, width, height] of [['desktop', 1120, 760], ['compact', 640, 480]]) {
      window.setSize(width, height);
      await new Promise((resolve) => setTimeout(resolve, 100));
      fs.writeFileSync(path.join(directory, `${name}-${size}.png`), (await window.webContents.capturePage()).toPNG());
      await check('document.documentElement.scrollWidth <= window.innerWidth', `${name} ${size} contains overflow`);
    }
    window.setSize(1120, 760);
  };

  await search('  West Quay  ');
  await check("document.querySelector('#customer-rows a').hash === '#customers/CUST-002'",
    'customer row retains a native link for keyboard access');
  await run("document.querySelector('#customer-rows td:nth-child(3)').click()");
  await waitFor(settled);
  await check(`document.querySelector('h1').textContent === 'West Quay Accounting'
    && document.querySelector('#customer-details').textContent.includes('CUST-002')
    && document.querySelector('#customer-details').textContent.includes('it@westquay.example')
    && document.querySelector('#customer-details').textContent.includes('Central Office')`,
  'clicking the support email cell opens the selected customer with all agreed fields');
  await check("document.activeElement === document.querySelector('#screen')", 'opening a record focuses the main content');
  await run("document.querySelector('.skip-link').click()");
  await check("!!document.querySelector('#customer-details') && document.activeElement === document.querySelector('#screen')",
    'skip link preserves the open customer page');
  await screenshot('customer');

  if (process.env.CUSTOMERS_DISPOSABLE_TEST === '1') {
    await check(`document.querySelectorAll('#laptop-rows tr').length === 4
      && [...document.querySelectorAll('#laptop-rows th')].map(cell => cell.textContent).join(',') === 'LT-1041,LT-1042,LT-1043,LT-1044'
      && document.querySelector('#laptop-rows').textContent.includes('In repair')`,
    'associated laptops contain only this customer’s persisted devices, including repair status');
  }
  await check("!document.querySelector('#customer-laptops a') && document.querySelector('nav [aria-current=page]').hash === '#customers'",
    'customer details retain plain-text laptop IDs and the active Customers marker');

  // Both feature branches share the router and query state. Exercise the paths
  // across their screens so a merge cannot silently replace either workflow.
  const laptopSettled = "document.querySelector('#laptop-results')?.getAttribute('aria-busy') === 'false'";
  await run("document.querySelector('nav a[href=\"#devices\"]').click()");
  await waitFor(laptopSettled);
  await run("document.querySelector('#laptop-search').value = 'lt-1042'; document.querySelector('form').requestSubmit()");
  await waitFor(laptopSettled);
  await check("document.querySelector('nav [aria-current=page]').hash === '#devices' && document.querySelector('#laptop-rows th').textContent === 'LT-1042'",
    'Devices navigation and laptop search work when leaving customer details');
  await run("document.querySelector('nav a[href=\"#customers\"]').click()");
  await waitFor(listSettled);
  await check("document.querySelector('#customer-search').value === '  West Quay  '",
    'the customer search survives switching from details to Devices and back');
  await run("document.querySelector('#customer-rows tr').click()");
  await waitFor(settled);
  await run("document.querySelector('nav a[href=\"#devices\"]').click()");
  await waitFor(laptopSettled);
  await check("document.querySelector('#laptop-search').value === 'lt-1042' && document.querySelectorAll('#laptop-rows tr').length === 1",
    'the laptop search survives reopening a customer detail page');
  await run("document.querySelector('#clear-search').click()");
  await waitFor(laptopSettled);
  await run("document.querySelector('nav a[href=\"#customers\"]').click()");
  await waitFor(listSettled);
  await run("document.querySelector('#customer-rows tr').click()");
  await waitFor(settled);
  await run('history.back()');
  await waitFor(listSettled);
  await check("document.querySelector('input').value === '  West Quay  '", 'history Back returns to the preserved customer search');
  await run('history.forward()');
  await waitFor(settled);
  await check("document.querySelector('h1').textContent === 'West Quay Accounting'", 'history Forward restores the customer page');
  await run("document.querySelector('#record-back').click()");
  await waitFor(listSettled);
  await check(`document.querySelector('input').value === '  West Quay  '
    && document.querySelectorAll('#customer-rows tr').length === 1`,
  'returning from a customer preserves and reapplies the list search');

  // Test the row background and every cell, not just its embedded native link.
  for (const selector of ['#customer-rows tr', '#customer-rows th', '#customer-rows td:nth-child(2)', '#customer-rows td:nth-child(4)']) {
    await run(`document.querySelector(${JSON.stringify(selector)}).click()`);
    await waitFor(settled);
    await check("document.querySelector('h1').textContent === 'West Quay Accounting'", `clicking ${selector} opens the customer`);
    await run("document.querySelector('#record-back').click()");
    await waitFor(listSettled);
  }
  await run("document.querySelector('#customer-rows a').focus()");
  await window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Return' });
  await window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Return' });
  await waitFor(settled);
  await check("document.querySelector('h1').textContent === 'West Quay Accounting'", 'keyboard Enter opens the focused customer');
  await run("document.querySelector('#record-back').click()");
  await waitFor(listSettled);

  await navigate('#customers/UNKNOWN-999');
  await check("document.querySelector('#record-message').textContent === 'Customer not found' && document.querySelector('#record-retry').hidden && document.querySelector('#record-content').hidden",
    'unknown customer has a distinct missing-record state without stale details');
  await run("location.hash = '#customers/%E0%A4%A'");
  await waitFor("document.querySelector('h1').textContent === 'Page not found'");
  await check("!!document.querySelector('#screen a[href=\"#customers\"]')", 'malformed routes have a working recovery link');
  if (process.env.CUSTOMERS_DISPOSABLE_TEST === '1') {
    await navigate('#customers/LIVE-907');
    await check(`!document.querySelector('#no-laptops').hidden && document.querySelector('#customer-laptops').hidden
      && document.querySelector('h1').textContent === 'Östergård & <script>stored</script>'
      && !document.querySelector('#screen script')`,
    'customer without laptops retains its information and safely renders stored text');

    compose('stop', 'api');
    await navigate('#customers/CUST-002');
    await check("!document.querySelector('#record-error').hidden && document.querySelector('#record-error').textContent === 'Unable to load customer' && !document.querySelector('#record-retry').hidden && document.querySelector('#record-content').hidden",
      'customer connection error offers retry and does not appear as an empty laptop list');
    compose('up', '--wait', '--wait-timeout', '90', 'api');
    await run("document.querySelector('#record-retry').click()");
    await waitFor(settled);
    await check("!document.querySelector('#record-content').hidden && document.querySelectorAll('#laptop-rows tr').length === 4",
      'customer retry retrieves the same customer and laptops after API recovery');
  }
  await run("location.hash = '#customers'");
  await waitFor(listSettled);
};
