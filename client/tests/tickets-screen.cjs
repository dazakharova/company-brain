// Exercise the real window, preload, IPC and renderer against a local HTTP fixture.
const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { app } = require('electron');
const { createWindow } = require('../src/main/window.cjs');

const customer = { customer_id: 'CUST-002', organisation_name: 'West Quay Accounting', support_email: 'it@example.test', site: 'Office' };
const laptop = { device_id: 'LT-1042', customer_id: customer.customer_id, manufacturer: 'Dell', model: 'Latitude',
  serial_number: 'SN-1042', operating_system: 'Windows 11', site: 'Office', status: 'active' };
const ticket = { ticket_id: 'HD/ Öst %?#', customer_id: customer.customer_id, device_id: laptop.device_id,
  opened_at: '2026-11-20T15:30:00Z', title: 'Laptop <b>fails</b>', description: 'Will not start.\nTried another charger.', status: 'open', resolution: null };
const accountTicket = { ...ticket, ticket_id: 'HD-210', device_id: null, title: 'Account access', status: 'resolved',
  description: '<img src=x onerror=alert(1)>\nAccount locked.', resolution: 'Reset <b>MFA</b>.\nConfirmed access.' };
const tickets = new Map([ticket, accountTicket].map((record) => [record.ticket_id, record]));
let mode = 'normal';
let pending;
const received = [];
const reply = (response, status, body) => {
  response.writeHead(status, { 'Content-Type': 'application/json' });
  response.end(JSON.stringify(body));
};
const server = createServer((request, response) => {
  const url = new URL(request.url, 'http://localhost');
  received.push(url.pathname);
  const parts = url.pathname.split('/').slice(1).map(decodeURIComponent);
  if (parts[0] === 'tickets') {
    if (mode === 'error') { reply(response, 503, { detail: 'Database unavailable' }); return; }
    if (mode === 'delay') { pending = response; return; }
    reply(response, tickets.has(parts[1]) ? 200 : 404, tickets.get(parts[1]) ?? { detail: 'Ticket not found' });
  } else if (parts[0] === 'customers') {
    reply(response, 200, parts.length === 1 ? [customer]
      : parts[2] === 'tickets' ? [ticket, accountTicket]
        : parts[2] === 'agreements' ? [] : { ...customer, laptops: [laptop] });
  } else if (parts[0] === 'laptops') {
    reply(response, 200, parts.length === 1 ? [laptop] : parts[2] === 'tickets' ? [ticket] : laptop);
  } else {
    reply(response, 404, {});
  }
});

const timeout = setTimeout(() => { console.error('Ticket UI checks timed out'); app.exit(1); }, 60000);
app.whenReady().then(async () => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  process.env.COMPANY_BRAIN_API_URL = `http://127.0.0.1:${server.address().port}`;
  const window = await createWindow({ show: false });
  const run = (code) => window.webContents.executeJavaScript(code);
  const waitFor = async (condition) => {
    const deadline = Date.now() + 5000;
    while (!await run(condition)) {
      if (Date.now() > deadline) { throw new Error(`Timed out: ${condition}\n${await run('document.body.innerText')}`); }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  };
  const check = async (condition, message) => {
    assert.ok(await run(condition), message);
    console.log(`PASS ${message}`);
  };
  const settled = "document.querySelector('#record-results')?.getAttribute('aria-busy') === 'false'";
  const ticketReady = `!!document.querySelector('#ticket-details') && !document.querySelector('#record-content').hidden && (${settled})`;
  const customerReady = "!!document.querySelector('#ticket-rows tr')";
  const laptopReady = "!!document.querySelector('#laptop-ticket-rows tr')";
  const navigate = async (hash, condition = settled) => {
    await run(`location.hash = ${JSON.stringify(hash)}`);
    await waitFor(`location.hash === ${JSON.stringify(hash)} && (${condition})`);
  };
  const clickBack = async (condition) => {
    await run("document.querySelector('#record-back').click()");
    await waitFor(condition);
  };
  const ticketHash = `#tickets/${encodeURIComponent(ticket.ticket_id)}`;

  await navigate('#customers/CUST-002', customerReady);
  await check("document.querySelector('#ticket-rows tr:first-child td:nth-child(4)').textContent === 'LT-1042' && !document.querySelector('#ticket-rows td a') && document.querySelector('#ticket-rows tr:last-child td:nth-child(4)').textContent === 'No laptop'",
    'customer tickets show plain laptop IDs and retain No laptop for account-only tickets');
  await run("document.querySelector('#ticket-rows tr:first-child td:nth-child(4) span').click()");
  await waitFor(ticketReady);
  assert.equal(await run('location.hash'), ticketHash);
  assert.ok(received.includes(`/tickets/${encodeURIComponent(ticket.ticket_id)}`));
  await check(`document.querySelector('h1').textContent === ${JSON.stringify(ticket.title)}
    && document.querySelector('#ticket-id').textContent === ${JSON.stringify(ticket.ticket_id)}
    && document.querySelector('#ticket-status').textContent === 'Open'
    && document.querySelector('#ticket-opened time').dateTime === ${JSON.stringify(ticket.opened_at)}
    && document.querySelector('#ticket-description').textContent === ${JSON.stringify(ticket.description)}
    && document.querySelector('#ticket-laptop a').hash === '#devices/LT-1042'
    && document.querySelector('#ticket-resolution-section').hidden && !document.querySelector('#screen b')`,
  'clicking the laptop field opens ticket details with the laptop link, exact encoded IDs and safe text');
  await run("document.querySelector('#ticket-laptop a').click()");
  await waitFor(laptopReady);
  await check(`document.querySelector('#record-back').hash === ${JSON.stringify(ticketHash)}`, 'laptop opened from ticket offers Back to ticket');
  await clickBack(ticketReady);
  await check("document.querySelector('#record-back').hash === '#customers/CUST-002'", 'returning from laptop preserves the ticket’s original customer');

  const loaded = new Promise((resolve) => window.webContents.once('did-finish-load', resolve));
  window.webContents.reload();
  await loaded;
  await waitFor(ticketReady);
  await check("document.querySelector('#record-back').hash === '#customers/CUST-002'", 'reload retains the ticket return destination');
  await clickBack(customerReady);
  await run('history.forward()');
  await waitFor(ticketReady);
  await clickBack(customerReady);

  // Use native keyboard events to follow the account-only ticket’s title link.
  await run("document.querySelector('#ticket-rows tr:last-child .ticket-row-link').focus()");
  window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' });
  window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' });
  await waitFor(ticketReady);
  await check(`location.hash === '#tickets/HD-210' && document.querySelector('#ticket-status').textContent === 'Resolved'
    && document.querySelector('#ticket-laptop').textContent === 'No laptop' && !document.querySelector('#ticket-laptop a')
    && document.querySelector('#ticket-description').textContent === ${JSON.stringify(accountTicket.description)}
    && document.querySelector('#ticket-resolution').textContent === ${JSON.stringify(accountTicket.resolution)}
    && !document.querySelector('#ticket-resolution-section').hidden && !document.querySelector('#screen img, #screen b')`,
  'keyboard opens a ticket without a laptop and safely displays its description and resolution');
  for (const [width, height] of [[1120, 760], [640, 480]]) {
    window.setSize(width, height);
    await check('document.documentElement.scrollWidth <= window.innerWidth', `ticket details fit at ${width}px`);
  }
  await clickBack(customerReady);
  await navigate('#devices/LT-1042', laptopReady);
  await run("document.querySelector('#laptop-ticket-rows tr td').click()");
  await waitFor(ticketReady);
  await check("document.querySelector('#record-back').hash === '#devices/LT-1042' && document.querySelector('nav a[href=\"#devices\"]').getAttribute('aria-current') === 'page'",
    'tickets opened from a laptop retain the laptop return page and navigation context');
  await clickBack(laptopReady);
  await check("document.querySelector('#record-back').hash === '#customers/CUST-002'", 'ticket Back preserves the laptop’s own return destination');

  await navigate('#tickets/UNKNOWN');
  await check("document.querySelector('#record-message').textContent === 'Ticket not found' && document.querySelector('#record-content').hidden && !document.querySelector('#record-retry').hidden",
    'missing ticket has a distinct state and retry');
  tickets.set('UNKNOWN', { ...accountTicket, ticket_id: 'UNKNOWN' });
  await run("document.querySelector('#record-retry').click()");
  await waitFor(ticketReady);
  mode = 'error';
  await navigate(ticketHash);
  await check("document.querySelector('#record-error').textContent === 'Unable to load ticket' && !document.querySelector('#record-retry').hidden && document.querySelector('#record-content').hidden",
    'connection failure hides details and offers retry');
  mode = 'delay';
  await run("document.querySelector('#record-retry').click()");
  await check("document.querySelector('#record-message').textContent === 'Loading ticket…' && document.querySelector('#record-results').getAttribute('aria-busy') === 'true'",
    'retry immediately shows loading');
  while (!pending) { await new Promise((resolve) => setTimeout(resolve, 10)); }
  reply(pending, 200, ticket);
  pending = null;
  await waitFor(ticketReady);
  console.log('PASS retry recovers ticket details');

  await navigate('#customers/CUST-002', customerReady);
  await run(`location.hash = ${JSON.stringify(ticketHash)}`);
  await waitFor("document.querySelector('#record-message')?.textContent === 'Loading ticket…'");
  while (!pending) { await new Promise((resolve) => setTimeout(resolve, 10)); }
  await clickBack(customerReady);
  reply(pending, 200, ticket);
  mode = 'normal';
  await check("!!document.querySelector('#customer-details') && !document.querySelector('#ticket-details')", 'leaving during ticket loading preserves the destination screen');
  for (const hash of ['#tickets/%E0%A4%A', '#tickets/' + 'a'.repeat(65), '#tickets/']) {
    await navigate(hash, "document.querySelector('h1')?.textContent === 'Page not found'");
    await check("!!document.querySelector('#screen a[href=\"#customers\"]')", 'invalid ticket routes offer a safe return');
  }
  clearTimeout(timeout);
  window.destroy();
  server.closeAllConnections();
  server.close();
  app.quit();
}).catch((error) => { console.error(error); server.closeAllConnections(); server.close(); app.exit(1); });
