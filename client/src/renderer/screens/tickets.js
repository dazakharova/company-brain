/** Table helpers shared by record pages; API values always go through textContent. */
export const dateFormat = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const dateTimeFormat = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' });

export function element(tag, { text, className } = {}) {
  const node = document.createElement(tag);
  if (className) { node.className = className; }
  if (text !== undefined) { node.textContent = text; }
  return node;
}

export function time(value, format) {
  const node = element('time', { text: format.format(new Date(value)) });
  node.dateTime = value;
  return node;
}

export function badge(label, variant) {
  return element('span', { text: label, className: variant ? `cb-badge cb-badge--${variant}` : 'cb-badge' });
}

/** Title with its ID underneath, as the row header. */
export function titleCell(title, id) {
  const cell = element('th');
  cell.scope = 'row';
  cell.append(element('span', { text: title, className: 'record-item-title' }), element('span', { text: id, className: 'cb-id cb-muted' }));
  return cell;
}

export function cell(...content) {
  const node = element('td');
  node.append(...content);
  return node;
}

/** Static ticket table; a laptop page leaves out the Laptop column. */
export function ticketTableMarkup({ rowsId, caption, showLaptop = true }) {
  return `
    <table class="cb-table">
      <caption class="cb-sr-only">${caption}</caption>
      <thead><tr>
        <th scope="col">Ticket</th><th scope="col">Status</th><th scope="col">Opened</th>
        ${showLaptop ? '<th scope="col">Laptop</th>' : ''}<th scope="col">Resolution</th>
      </tr></thead>
      <tbody id="${rowsId}"></tbody>
    </table>`;
}

/** Fill a ticket table in the order the API returns (newest first). */
export function renderTickets(tbody, tickets, { showLaptop = true } = {}) {
  const rows = document.createDocumentFragment();
  for (const ticket of tickets) {
    const row = element('tr');
    const resolved = ticket.status === 'resolved';
    row.append(
      titleCell(ticket.title, ticket.ticket_id),
      cell(badge(resolved ? 'Resolved' : 'Open', resolved ? 'success' : 'warning')),
      cell(time(ticket.opened_at, dateTimeFormat)),
    );
    if (showLaptop) {
      row.append(cell(ticket.device_id ? element('span', { text: ticket.device_id, className: 'cb-id' })
        : element('span', { text: 'No laptop', className: 'cb-muted' })));
    }
    row.append(cell(ticket.resolution ? ticket.resolution
      : element('span', { text: resolved ? 'No resolution recorded' : 'Not resolved yet', className: 'cb-muted' })));
    rows.append(row);
  }
  tbody.replaceChildren(rows);
}
