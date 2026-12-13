import { laptopStatus, loadRecordSection, recordSectionMarkup, renderRecordScreen } from './record.js';
import { renderTickets, ticketTableMarkup } from './tickets.js';

export function renderLaptopScreen(container, { deviceId, laptopService, customerService, backCustomerId, backHref, backLabel, onBack }) {
  let stopTickets = () => {};
  const stopRecord = renderRecordScreen(container, {
    title: 'Laptop',
    backHref: backHref ?? (backCustomerId ? `#customers/${encodeURIComponent(backCustomerId)}` : '#devices'),
    backLabel: backLabel ?? (backCustomerId ? 'Back to customer' : 'Back to laptops'),
    onBack,
    load: async (signal) => {
      const laptop = await laptopService.get({ deviceId, signal });
      if (laptop === null) {
        return null;
      }
      const customer = await customerService.get({ customerId: laptop.customer_id, signal });
      // An unavailable owner is a retryable failure, never an unknown laptop.
      if (customer === null) {
        throw new Error('Laptop owner not found');
      }
      return { laptop, customer };
    },
    content: `
      <dl id="laptop-details" class="cb-kv">
        <dt>Device ID</dt><dd data-field="device_id" class="cb-id"></dd>
        <dt>Manufacturer</dt><dd data-field="manufacturer"></dd>
        <dt>Model</dt><dd data-field="model"></dd>
        <dt>Serial number</dt><dd data-field="serial_number"></dd>
        <dt>Operating system</dt><dd data-field="operating_system"></dd>
        <dt>Office / site</dt><dd data-field="site"></dd>
        <dt>Status</dt><dd id="laptop-status"></dd>
      </dl>
      <section class="cb-section" aria-labelledby="laptop-owner-title">
        <h2 id="laptop-owner-title">Owning customer</h2>
        <dl class="cb-kv">
          <dt>Organisation</dt><dd><a id="laptop-owner"></a></dd>
          <dt>Customer ID</dt><dd data-field="customer_id" class="cb-id"></dd>
        </dl>
      </section>
      ${recordSectionMarkup({ id: 'laptop-tickets', title: 'Support tickets', table: ticketTableMarkup({
        rowsId: 'laptop-ticket-rows', caption: 'Support tickets linked to this laptop, newest first', showLaptop: false }) })}`,
    render: ({ laptop, customer }) => {
      container.querySelector('#record-title').textContent = laptop.device_id;
      for (const field of container.querySelectorAll('[data-field]')) {
        field.textContent = laptop[field.dataset.field];
      }
      container.querySelector('#laptop-status').replaceChildren(laptopStatus(laptop.status));
      const owner = container.querySelector('#laptop-owner');
      owner.textContent = customer.organisation_name;
      owner.href = `#customers/${encodeURIComponent(laptop.customer_id)}`;
      if (backCustomerId === customer.customer_id) {
        container.querySelector('#record-back span').textContent = `Back to ${customer.organisation_name}`;
      }

      // Tickets load after the laptop exists, with their own states.
      stopTickets();
      stopTickets = loadRecordSection(container.querySelector('#laptop-tickets'), {
        noun: 'support tickets',
        empty: 'No support tickets for this laptop.',
        load: (signal) => laptopService.tickets({ deviceId, signal }),
        render: (tickets) => renderTickets(container.querySelector('#laptop-ticket-rows'), tickets, { showLaptop: false }),
      });
    },
  });
  return () => {
    stopRecord();
    stopTickets();
  };
}
