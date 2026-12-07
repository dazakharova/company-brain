import { laptopStatus, renderRecordScreen } from './record.js';

export function renderCustomerScreen(container, { customerId, customerService }) {
  return renderRecordScreen(container, {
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
      </section>`,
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
    },
  });
}
