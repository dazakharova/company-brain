import { laptopStatus, loadRecordSection, recordSectionMarkup, renderRecordScreen } from './record.js';

const dateFormat = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const dateTimeFormat = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' });

function element(tag, { text, className } = {}) {
  const node = document.createElement(tag);
  if (className) { node.className = className; }
  if (text !== undefined) { node.textContent = text; }
  return node;
}

function time(value, format) {
  const node = element('time', { text: format.format(new Date(value)) });
  node.dateTime = value;
  return node;
}

function badge(label, variant) {
  return element('span', { text: label, className: variant ? `cb-badge cb-badge--${variant}` : 'cb-badge' });
}

/** Title with its ID underneath, as the row header. */
function titleCell(title, id) {
  const cell = element('th');
  cell.scope = 'row';
  cell.append(element('span', { text: title, className: 'record-item-title' }), element('span', { text: id, className: 'cb-id cb-muted' }));
  return cell;
}

function cell(...content) {
  const node = element('td');
  node.append(...content);
  return node;
}

// The API decides "current" with today's UTC date; the other labels use the same day.
export function agreementValidity(agreement, today = new Date().toISOString().slice(0, 10)) {
  if (agreement.is_current) { return ['Current', 'success']; }
  if (agreement.valid_until < today) { return ['Expired', '']; }
  if (agreement.valid_from > today) { return ['Upcoming', '']; }
  return ['Not current', ''];
}

function renderAgreements(container, agreements, openPdf) {
  const rows = document.createDocumentFragment();
  for (const agreement of agreements) {
    const row = element('tr');
    const [label, variant] = agreementValidity(agreement);
    if (agreement.is_current) { row.className = 'record-row--current'; }
    const validity = cell(time(agreement.valid_from, dateFormat), ' – ', time(agreement.valid_until, dateFormat));
    const button = element('button', { text: 'Open PDF', className: 'cb-button' });
    button.type = 'button';
    button.setAttribute('aria-label', `Open PDF for ${agreement.agreement_id}`);
    button.addEventListener('click', () => openPdf(agreement.agreement_id, button));
    row.append(titleCell(agreement.title, agreement.agreement_id), cell(agreement.support_plan),
      validity, cell(badge(label, variant)), cell(button));
    rows.append(row);
  }
  container.querySelector('#agreement-rows').replaceChildren(rows);
}

function renderTickets(container, tickets) {
  const rows = document.createDocumentFragment();
  for (const ticket of tickets) {
    const row = element('tr');
    const resolved = ticket.status === 'resolved';
    row.append(
      titleCell(ticket.title, ticket.ticket_id),
      cell(badge(resolved ? 'Resolved' : 'Open', resolved ? 'success' : 'warning')),
      cell(time(ticket.opened_at, dateTimeFormat)),
      cell(ticket.device_id ? element('span', { text: ticket.device_id, className: 'cb-id' })
        : element('span', { text: 'No laptop', className: 'cb-muted' })),
      cell(ticket.resolution ? ticket.resolution
        : element('span', { text: resolved ? 'No resolution recorded' : 'Not resolved yet', className: 'cb-muted' })),
    );
    rows.append(row);
  }
  container.querySelector('#ticket-rows').replaceChildren(rows);
}

export function renderCustomerScreen(container, { customerId, customerService, customerRecordsService }) {
  let sections = [];
  let pdfRequests = new AbortController();
  const stopSections = () => {
    for (const stop of sections) { stop(); }
    sections = [];
    pdfRequests.abort();
    pdfRequests = new AbortController();
  };

  // Only the agreement ID crosses the bridge; the main process fetches and opens the file.
  async function openPdf(agreementId, button) {
    const error = container.querySelector('#agreement-pdf-error');
    const { signal } = pdfRequests;
    error.hidden = true;
    error.textContent = '';
    button.disabled = true;
    button.textContent = 'Opening…';
    try {
      await customerRecordsService.openAgreementPdf({ agreementId, signal });
    } catch {
      if (!signal.aborted) {
        error.textContent = `Unable to open the PDF for ${agreementId}. Try again.`;
        error.hidden = false;
      }
    } finally {
      button.disabled = false;
      button.textContent = 'Open PDF';
    }
  }
  const stopRecord = renderRecordScreen(container, {
    title: 'Customer',
    load: (signal) => customerService.get({ customerId, signal }),
    content: `
      <dl id="customer-details" class="cb-kv">
        <dt>Customer ID</dt><dd data-field="customer_id" class="cb-id"></dd>
        <dt>Support email</dt><dd data-field="support_email"></dd>
        <dt>Office / site</dt><dd data-field="site"></dd>
      </dl>
      <section class="cb-section" aria-labelledby="customer-laptops-title">
        <h2 id="customer-laptops-title">Laptops</h2>
        <p id="no-laptops" class="cb-muted" hidden>No laptops assigned to this customer.</p>
        <div id="customer-laptops" class="cb-table-scroll" tabindex="0" role="region" aria-label="Customer laptops">
          <table class="cb-table">
            <caption class="cb-sr-only">Laptops assigned to this customer</caption>
            <thead><tr>
              <th scope="col">Device ID</th><th scope="col">Model</th>
              <th scope="col">Serial number</th><th scope="col">Operating system</th>
              <th scope="col">Office / site</th><th scope="col">Status</th>
            </tr></thead>
            <tbody id="laptop-rows"></tbody>
          </table>
        </div>
      </section>
      ${recordSectionMarkup({ id: 'customer-agreements', title: 'Support agreements', table: `
        <table class="cb-table">
          <caption class="cb-sr-only">Support agreements of this customer and whether they are valid today</caption>
          <thead><tr>
            <th scope="col">Agreement</th><th scope="col">Support plan</th>
            <th scope="col">Valid</th><th scope="col">Status</th><th scope="col">Document</th>
          </tr></thead>
          <tbody id="agreement-rows"></tbody>
        </table>`,
      after: '<p id="agreement-pdf-error" class="cb-error" role="alert" hidden></p>' })}
      ${recordSectionMarkup({ id: 'customer-tickets', title: 'Support tickets', table: `
        <table class="cb-table">
          <caption class="cb-sr-only">Support tickets of this customer, newest first</caption>
          <thead><tr>
            <th scope="col">Ticket</th><th scope="col">Status</th><th scope="col">Opened</th>
            <th scope="col">Laptop</th><th scope="col">Resolution</th>
          </tr></thead>
          <tbody id="ticket-rows"></tbody>
        </table>` })}`,
    render: (customer) => {
      container.querySelector('#record-title').textContent = customer.organisation_name;
      for (const field of container.querySelectorAll('[data-field]')) {
        field.textContent = customer[field.dataset.field];
      }
      const rows = document.createDocumentFragment();
      for (const laptop of customer.laptops) {
        const row = document.createElement('tr');
        const device = document.createElement('th');
        device.scope = 'row';
        device.className = 'cb-id';
        device.textContent = laptop.device_id;
        row.append(device);
        for (const value of [`${laptop.manufacturer} ${laptop.model}`, laptop.serial_number,
          laptop.operating_system, laptop.site]) {
          const cell = document.createElement('td');
          cell.textContent = value;
          row.append(cell);
        }
        const status = document.createElement('td');
        status.append(laptopStatus(laptop.status));
        row.append(status);
        rows.append(row);
      }
      container.querySelector('#laptop-rows').replaceChildren(rows);
      container.querySelector('#no-laptops').hidden = customer.laptops.length > 0;
      container.querySelector('#customer-laptops').hidden = customer.laptops.length === 0;

      // Agreements and tickets load after the customer exists, each on its own.
      stopSections();
      sections = [
        loadRecordSection(container.querySelector('#customer-agreements'), {
          noun: 'support agreements',
          empty: 'No support agreements for this customer.',
          load: (signal) => customerRecordsService.agreements({ customerId, signal }),
          render: (agreements) => renderAgreements(container, agreements, openPdf),
        }),
        loadRecordSection(container.querySelector('#customer-tickets'), {
          noun: 'support tickets',
          empty: 'No support tickets for this customer.',
          load: (signal) => customerRecordsService.tickets({ customerId, signal }),
          render: (tickets) => renderTickets(container, tickets),
        }),
      ];
    },
  });
  return () => {
    stopRecord();
    stopSections();
  };
}
