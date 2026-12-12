const fs = require('node:fs');
const path = require('node:path');

module.exports = async function checkLaptopDetails({ window, run, check, waitFor, search, compose, populate, storedLaptop }) {
  const settled = "document.querySelector('#record-results')?.getAttribute('aria-busy') === 'false'";
  const listSettled = "document.querySelector('#laptop-results')?.getAttribute('aria-busy') === 'false'";
  const navigate = async (hash) => {
    await run(`location.hash = ${JSON.stringify(hash)}`);
    await waitFor(`location.hash === ${JSON.stringify(hash)} && (${settled})`);
  };
  const back = async () => {
    await run("document.querySelector('#record-back').click()");
    await waitFor(listSettled);
  };

  await search('  lT-1042  ');
  await check("document.querySelector('#laptop-rows a').hash === '#devices/LT-1042' && typeof window.desktop.laptops.get === 'function'",
    'laptop row has a native detail link and the isolated bridge exposes get');
  for (const selector of ['th', 'td:nth-child(2)', 'td:nth-child(3)', 'td:nth-child(4)', 'tr']) {
    await run(`document.querySelector('#laptop-rows ${selector}').click()`);
    await waitFor(settled);
    await check(`document.querySelector('h1').textContent === 'LT-1042'
      && [...document.querySelectorAll('#laptop-details dd')].map(cell => cell.textContent).join('|')
        === 'LT-1042|Dell|Latitude 5450|EI-SAMPLE-1042|Windows 11 Pro|Central Office|In repair'
      && document.querySelector('#laptop-owner').textContent === 'West Quay Accounting'
      && document.querySelector('[data-field=customer_id]').textContent === 'CUST-002'
      && document.querySelector('#laptop-owner').hash === '#customers/CUST-002'`,
    `clicking laptop ${selector} opens all agreed API fields and its owning customer`);
    await check("document.activeElement.id === 'screen' && document.querySelector('nav [aria-current=page]').hash === '#devices'",
      'laptop details focus the main content and retain the Devices navigation marker');
    await check("document.querySelector('#record-back').hash === '#devices' && document.querySelector('#record-back span').textContent === 'Back to laptops'",
      'opening a laptop from the laptop list keeps Back to laptops');
    await back();
  }
  await check("document.querySelector('input').value === '  lT-1042  ' && document.querySelectorAll('#laptop-rows tr').length === 1",
    'Back to laptops preserves and reapplies the search');
  await run("document.querySelector('#laptop-rows a').focus()");
  await window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Return' });
  await window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Return' });
  await waitFor(settled);
  await check("document.querySelector('h1').textContent === 'LT-1042'", 'keyboard Enter opens the selected laptop');
  await run('history.back()');
  await waitFor(listSettled);
  await run('history.forward()');
  await waitFor(settled);
  await check("document.querySelector('h1').textContent === 'LT-1042'", 'history Forward restores laptop details');
  await run("document.querySelector('.skip-link').click()");
  await check("!!document.querySelector('#laptop-details') && document.activeElement.id === 'screen'", 'skip link preserves laptop details');

  if (process.argv.includes('--screenshots')) {
    const directory = path.join(__dirname, '../test-results/laptops');
    fs.mkdirSync(directory, { recursive: true });
    for (const [size, width, height] of [['desktop', 1120, 760], ['compact', 640, 480]]) {
      window.setSize(width, height);
      await new Promise((resolve) => setTimeout(resolve, 100));
      fs.writeFileSync(path.join(directory, `detail-${size}.png`), (await window.webContents.capturePage()).toPNG());
      await check('document.documentElement.scrollWidth <= window.innerWidth', `${size} laptop details fit the window`);
    }
    window.setSize(1120, 760);
  }
  await run("document.querySelector('#laptop-owner').click()");
  await waitFor("!!document.querySelector('#customer-details') && (" + settled + ')');
  await check("document.querySelector('h1').textContent === 'West Quay Accounting'", 'owning customer link opens the correct customer');
  await run('history.back()');
  await waitFor("!!document.querySelector('#laptop-details') && (" + settled + ')');
  await check("document.querySelector('#record-back').hash === '#devices'",
    'history Back from the owner preserves the original laptop-list return destination');
  await back();

  for (const hash of ['#devices/UNKNOWN-999', '#devices/lt-1042']) {
    await navigate(hash);
    await check("document.querySelector('#record-message').textContent === 'Laptop not found' && document.querySelector('#record-content').hidden && document.querySelector('#record-retry').hidden",
      'unknown and wrong-case device IDs have a distinct missing state');
    await back();
  }
  for (const hash of ['#devices/%E0%A4%A', '#devices/' + 'a'.repeat(65), '#devices/']) {
    await run(`location.hash = ${JSON.stringify(hash)}`);
    await waitFor("document.querySelector('h1').textContent === 'Page not found'");
    await check("!!document.querySelector('#screen a[href=\"#devices\"]')", 'invalid laptop routes offer a return to the laptop list');
  }

  if (process.env.CUSTOMERS_DISPOSABLE_TEST === '1') {
    await navigate(`#devices/${encodeURIComponent(storedLaptop.device_id)}`);
    await check(`document.querySelector('h1').textContent === ${JSON.stringify(storedLaptop.device_id)}
      && document.querySelector('[data-field=manufacturer]').textContent === ${JSON.stringify(storedLaptop.manufacturer)}
      && document.querySelector('[data-field=serial_number]').textContent === ${JSON.stringify(storedLaptop.serial_number)}
      && document.querySelector('[data-field=site]').textContent === 'Stored laptop site'
      && document.querySelector('#laptop-status').textContent === 'Retired'
      && !document.querySelector('#screen script')`,
    'database-only laptop proves exact Unicode encoding, safe rendering and the device’s own site');
    await navigate('#devices/LT-1041');
    await check("document.querySelector('#laptop-status').textContent === 'Active'", 'active laptop status is readable');

    // The laptop list test restarts the database and re-imports only customers and laptops.
    compose('exec', '-T', 'api', 'python', '-m', 'app.import_data', '/imports', '--only', 'tickets');
    const ticketsSettled = "document.querySelector('#laptop-tickets [data-role=body]').getAttribute('aria-busy') === 'false'";
    await navigate('#devices/LT-1042');
    await waitFor(ticketsSettled);
    await check(`[...document.querySelectorAll('#laptop-ticket-rows th .cb-id')].map((id) => id.textContent).join() === 'HD-230,HD-218'
      && [...document.querySelectorAll('#laptop-ticket-rows .cb-badge')].map((b) => b.textContent).join() === 'Open,Resolved'
      && document.querySelector('#laptop-ticket-rows tr:first-child').textContent.includes('Not resolved yet')
      && document.querySelector('#laptop-ticket-rows tr:last-child td:last-child').textContent.length > 0
      && document.querySelectorAll('#laptop-tickets thead th').length === 4
      && !document.querySelector('#laptop-tickets').textContent.includes('No laptop')`,
    'LT-1042 lists its two imported tickets newest first, with status and resolution, without a Laptop column');
    await navigate('#devices/LT-1033');
    await waitFor(ticketsSettled);
    await check(`document.querySelector('#laptop-tickets [data-role=message]').textContent === 'No support tickets for this laptop.'
      && document.querySelector('#laptop-tickets [data-role=content]').hidden`,
    'a laptop without tickets shows the empty message');

    compose('stop', 'api');
    await navigate('#devices/LT-1042');
    await check("!document.querySelector('#record-error').hidden && document.querySelector('#record-error').textContent === 'Unable to load laptop' && !document.querySelector('#record-retry').hidden && document.querySelector('#record-content').hidden",
      'laptop connection failure clears details and offers retry');
    compose('up', '--wait', '--wait-timeout', '90', 'api');
    await run("document.querySelector('#record-retry').click()");
    await waitFor(settled);
    await check("!document.querySelector('#record-content').hidden && document.querySelector('h1').textContent === 'LT-1042'", 'laptop retry recovers after API restart');

    compose('stop', 'db');
    await navigate('#devices/LT-1033');
    await check("!document.querySelector('#record-error').hidden && document.querySelector('#record-content').hidden", 'laptop database failure is distinct from an unknown device');
    compose('up', '--wait', '--wait-timeout', '90', 'db');
    compose('exec', '-T', 'api', 'python', '-m', 'app.migrate', 'upgrade');
    populate();
    await run("document.querySelector('#record-retry').click()");
    await waitFor(settled);
    await check("!document.querySelector('#record-content').hidden && document.querySelector('h1').textContent === 'LT-1033'", 'laptop retry recovers after database restart');
  }
  await run("location.hash = '#devices'");
  await waitFor(listSettled);

  const checks = await run(`(async () => {
    const { renderLaptopScreen } = await import('./screens/laptop.js');
    const host = document.createElement('div');
    document.body.append(host);
    const checks = [];
    const check = (condition, message) => {
      if (!condition) { throw new Error(message); }
      checks.push(message);
    };
    const wait = () => new Promise(resolve => setTimeout(resolve, 20));
    const laptop = ${JSON.stringify(storedLaptop)};
    let finish, signal, ownerSignal, finishOwner;
    let ownerFails = false;
    const options = {
      deviceId: laptop.device_id,
      laptopService: { get: options => {
        signal = options.signal;
        return new Promise(resolve => { finish = resolve; });
      } },
      customerService: { get: options => {
        ownerSignal = options.signal;
        if (ownerFails) { return Promise.reject(new Error('private owner error')); }
        return new Promise(resolve => { finishOwner = resolve; });
      } },
    };
    let dispose = renderLaptopScreen(host, options);
    check(host.querySelector('#record-results').getAttribute('aria-busy') === 'true'
      && host.querySelector('#record-message').textContent === 'Loading laptop…'
      && host.querySelector('#record-content').hidden, 'laptop loading is visible before a delayed response');
    finish(laptop);
    await wait();
    check(host.querySelector('#record-content').hidden && ownerSignal === signal, 'loading continues until the owning customer arrives');
    finishOwner(null);
    await wait();
    check(!host.querySelector('#record-error').hidden && !host.querySelector('#record-retry').hidden,
      'missing owner is a retryable failure rather than an unknown laptop');
    ownerFails = true;
    host.querySelector('#record-retry').click();
    finish(laptop);
    await wait();
    check(!host.querySelector('#record-error').hidden && !host.textContent.includes('private owner error'),
      'owner connection failures offer retry without exposing network details');
    ownerFails = false;
    host.querySelector('#record-retry').click();
    finish(laptop);
    await wait();
    finishOwner({ organisation_name: '<img src=x onerror=alert(1)>' });
    await wait();
    check(!host.querySelector('#record-content').hidden && !host.querySelector('img')
      && host.querySelector('#laptop-owner').textContent.includes('<img'), 'retry renders the owner name safely');
    dispose();

    dispose = renderLaptopScreen(host, options);
    finish(laptop);
    await wait();
    const oldOwner = finishOwner;
    const oldSignal = ownerSignal;
    dispose();
    dispose = renderLaptopScreen(host, options);
    finish(null);
    await wait();
    oldOwner({ organisation_name: 'Old owner' });
    await wait();
    check(oldSignal.aborted && host.querySelector('#record-message').textContent === 'Laptop not found'
      && host.querySelector('#record-content').hidden, 'late owner response cannot overwrite a newer missing-device page');
    dispose();
    dispose = renderLaptopScreen(host, options);
    dispose();
    host.textContent = 'Another screen';
    finish(null);
    await wait();
    check(signal.aborted && host.textContent === 'Another screen', 'laptop detail cleanup cancels work without changing another screen');

    // Tickets load as their own section after the laptop and its owner.
    const ticketsSettled = () => host.querySelector('#laptop-tickets [data-role=body]').getAttribute('aria-busy') === 'false';
    let ticketCall;
    const ticketOptions = {
      deviceId: 'LT-1042',
      laptopService: {
        get: async () => ({ ...laptop, device_id: 'LT-1042' }),
        tickets: ({ deviceId, signal }) => new Promise((resolve, reject) => { ticketCall = { deviceId, signal, resolve, reject }; }),
      },
      customerService: { get: async () => ({ organisation_name: 'West Quay Accounting' }) },
    };
    dispose = renderLaptopScreen(host, ticketOptions);
    await wait();
    check(!host.querySelector('#record-content').hidden && ticketCall.deviceId === 'LT-1042'
      && host.querySelector('#laptop-tickets [data-role=message]').textContent === 'Loading support tickets…',
    'laptop details show while its tickets are still loading');
    ticketCall.reject(new Error('private network details'));
    await wait();
    check(ticketsSettled() && host.querySelector('#laptop-tickets [data-role=error]').textContent === 'Unable to load support tickets'
      && !host.querySelector('#laptop-tickets [data-role=failure]').hidden && !host.textContent.includes('private network details')
      && !host.querySelector('#laptop-details').closest('[hidden]'),
    'a ticket error offers retry and keeps the laptop details visible');
    host.querySelector('#laptop-tickets [data-role=retry]').click();
    check(!ticketsSettled(), 'ticket retry returns to loading');
    ticketCall.resolve([
      { ticket_id: 'HD-230', customer_id: 'CUST-002', device_id: 'LT-1042', opened_at: '2026-11-20T15:30:00Z',
        title: '<img src=x onerror=alert(1)>', description: 'x', status: 'open', resolution: null },
      { ticket_id: 'HD-218', customer_id: 'CUST-002', device_id: 'LT-1042', opened_at: '2026-11-13T12:05:00Z',
        title: 'Laptop will not start', description: 'x', status: 'resolved', resolution: 'Replaced <b>adapter</b>.' },
    ]);
    await wait();
    const ticketRows = [...host.querySelectorAll('#laptop-ticket-rows tr')];
    check(ticketsSettled() && ticketRows.length === 2 && ticketRows[0].children.length === 4
      && ticketRows[0].textContent.includes('<img') && ticketRows[0].textContent.includes('Open')
      && ticketRows[0].textContent.includes('Not resolved yet') && ticketRows[1].textContent.includes('Resolved')
      && ticketRows[1].textContent.includes('Replaced <b>adapter</b>.') && !host.querySelector('img, #laptop-ticket-rows b'),
    'retry renders tickets in API order as plain text, without a Laptop column');
    host.querySelector('#laptop-tickets [data-role=retry]').click();
    const lateTickets = ticketCall;
    dispose();
    check(lateTickets.signal.aborted, 'leaving the laptop page cancels a pending ticket request');
    ticketOptions.laptopService.tickets = async () => [];
    dispose = renderLaptopScreen(host, ticketOptions);
    await wait();
    check(host.querySelector('#laptop-tickets [data-role=message]').textContent === 'No support tickets for this laptop.'
      && host.querySelector('#laptop-tickets [data-role=content]').hidden, 'an empty ticket list shows the empty message');
    dispose();
    host.remove();
    return checks;
  })()`);
  for (const message of checks) { console.log('PASS ' + message); }
};
