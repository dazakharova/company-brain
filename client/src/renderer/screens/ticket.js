import { renderRecordScreen } from './record.js';
import { badge, dateTimeFormat, ticketLaptop, time } from './tickets.js';

export function renderTicketScreen(container, { ticketId, ticketService, backHref, backLabel, onBack }) {
  return renderRecordScreen(container, {
    title: 'Ticket', backHref, backLabel, onBack, retryNotFound: true,
    load: (signal) => ticketService.get({ ticketId, signal }),
    content: `
      <dl id="ticket-details" class="cb-kv">
        <dt>Ticket ID</dt><dd id="ticket-id" class="cb-id"></dd>
        <dt>Status</dt><dd id="ticket-status"></dd>
        <dt>Opened</dt><dd id="ticket-opened"></dd>
        <dt>Laptop</dt><dd id="ticket-laptop"></dd>
      </dl>
      <section class="cb-section" aria-labelledby="ticket-description-title">
        <h2 id="ticket-description-title">Description</h2>
        <p id="ticket-description" class="ticket-text"></p>
      </section>
      <section id="ticket-resolution-section" class="cb-section" aria-labelledby="ticket-resolution-title" hidden>
        <h2 id="ticket-resolution-title">Resolution</h2>
        <p id="ticket-resolution" class="ticket-text"></p>
      </section>`,
    render: (ticket) => {
      container.querySelector('#record-title').textContent = ticket.title;
      container.querySelector('#ticket-id').textContent = ticket.ticket_id;
      const resolved = ticket.status === 'resolved';
      container.querySelector('#ticket-status').replaceChildren(badge(resolved ? 'Resolved' : 'Open', resolved ? 'success' : 'warning'));
      container.querySelector('#ticket-opened').replaceChildren(time(ticket.opened_at, dateTimeFormat));
      container.querySelector('#ticket-laptop').replaceChildren(ticketLaptop(ticket.device_id));
      container.querySelector('#ticket-description').textContent = ticket.description;
      container.querySelector('#ticket-resolution').textContent = ticket.resolution ?? '';
      container.querySelector('#ticket-resolution-section').hidden = !ticket.resolution;
    },
  });
}
