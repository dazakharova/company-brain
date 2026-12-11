/**
 * @param {HTMLElement} container
 * @param {{laptopService: import('../services/laptops.js').LaptopsService,
 *   customerService: import('../services/customers.js').CustomersService,
 *   initialQuery?: string, onQueryChange?: (query: string) => void}} options
 * @returns {() => void} Cleanup for a future screen/navigation change.
 */
export function renderLaptopsScreen(container, {
  laptopService, customerService, initialQuery = '', onQueryChange = () => {},
}) {
  // API values and query text are always rendered as text, never HTML.
  container.innerHTML = `
    <section id="laptops" class="laptops-screen cb-stack" aria-labelledby="laptops-title">
      <h1 id="laptops-title">Laptops</h1>
        <form class="search-form cb-search" role="search" aria-label="Find laptops">
          <label for="laptop-search" class="cb-sr-only">Search by device ID</label>
          <input id="laptop-search" class="cb-input" type="search" name="query"
            placeholder="Search by device ID"
            autocomplete="off" spellcheck="false">
          <button id="clear-search" class="cb-search-clear" type="button" aria-label="Clear search" hidden>&times;</button>
        </form>

        <p id="results-status" class="cb-sr-only" role="status" aria-live="polite" aria-atomic="true"></p>
        <div id="laptop-results" aria-busy="true">
          <div class="table-scroll cb-table-scroll" tabindex="0" role="region" aria-label="Laptop results" hidden>
            <table class="cb-table">
              <caption class="cb-sr-only">Laptops, owning customers and status</caption>
              <thead><tr>
                <th scope="col">Device ID</th>
                <th scope="col">Laptop</th>
                <th scope="col">Customer</th>
                <th scope="col">Status</th>
              </tr></thead>
              <tbody id="laptop-rows"></tbody>
            </table>
          </div>
          <div class="result-state cb-state" id="laptop-state">
            <p id="state-title"></p>
            <p id="laptop-error" class="cb-error" role="alert" hidden></p>
            <button id="state-action" class="cb-button" type="button" hidden></button>
          </div>
        </div>
    </section>
  `;

  const form = container.querySelector('form');
  const input = container.querySelector('#laptop-search');
  input.value = initialQuery;
  const clearButton = container.querySelector('#clear-search');
  const status = container.querySelector('#results-status');
  const results = container.querySelector('#laptop-results');
  const table = container.querySelector('.table-scroll');
  const rows = container.querySelector('#laptop-rows');
  const state = container.querySelector('#laptop-state');
  const stateTitle = container.querySelector('#state-title');
  const errorMessage = container.querySelector('#laptop-error');
  const stateAction = container.querySelector('#state-action');
  const events = new AbortController();
  let requestController;
  let requestId = 0;
  let searchTimer;
  let disposed = false;

  function showState(title, { loading = false, action = '', error = false } = {}) {
    table.hidden = true;
    rows.replaceChildren();
    state.hidden = false;
    stateTitle.hidden = error;
    stateTitle.textContent = error ? '' : title;
    errorMessage.hidden = !error;
    errorMessage.textContent = error ? title : '';
    stateAction.textContent = action;
    stateAction.hidden = !action;
    results.setAttribute('aria-busy', String(loading));
  }

  function showLoading() {
    clearButton.hidden = !input.value;
    status.textContent = input.value.trim() ? 'Searching laptops…' : 'Loading laptops…';
    showState(status.textContent, { loading: true });
  }

  async function loadLaptops() {
    clearTimeout(searchTimer);
    requestController?.abort();
    requestController = new AbortController();
    const id = ++requestId;
    const query = input.value.trim();
    onQueryChange(input.value);
    showLoading();

    try {
      const signal = requestController.signal;
      const [laptops, customers] = await Promise.all([
        laptopService.list({ query, signal }),
        customerService.list({ signal }),
      ]);
      // Also guard against services that cannot cancel an in-flight request.
      if (disposed || id !== requestId) {
        return;
      }
      const count = laptops.length;
      status.textContent = `${count} laptop${count === 1 ? '' : 's'}${query ? ` found for “${query}”` : ''}`;
      if (count === 0) {
        showState(query ? 'No matching laptops' : 'No laptops yet',
          { action: query ? 'Clear search' : 'Refresh' });
        return;
      }

      const fragment = document.createDocumentFragment();
      const owners = new Map(customers.map((customer) => [customer.customer_id, customer.organisation_name]));
      const statuses = {
        active: ['Active', 'cb-badge--success'],
        in_repair: ['In repair', 'cb-badge--warning'],
        retired: ['Retired', ''],
      };
      for (const laptop of laptops) {
        const row = document.createElement('tr');
        const idCell = document.createElement('th');
        idCell.scope = 'row';
        idCell.className = 'cb-id';
        const link = document.createElement('a');
        link.className = 'laptop-row-link';
        link.href = `#devices/${encodeURIComponent(laptop.device_id)}`;
        link.textContent = laptop.device_id;
        idCell.append(link);
        const modelCell = document.createElement('td');
        modelCell.textContent = `${laptop.manufacturer} ${laptop.model}`;
        const ownerCell = document.createElement('td');
        ownerCell.textContent = owners.get(laptop.customer_id) ?? laptop.customer_id;
        const statusCell = document.createElement('td');
        const badge = document.createElement('span');
        const [label, className] = statuses[laptop.status];
        badge.className = `cb-badge ${className}`.trim();
        badge.textContent = label;
        statusCell.append(badge);
        row.append(idCell, modelCell, ownerCell, statusCell);
        fragment.append(row);
      }
      rows.replaceChildren(fragment);
      state.hidden = true;
      table.hidden = false;
      results.setAttribute('aria-busy', 'false');
    } catch {
      if (disposed || id !== requestId) {
        return;
      }
      requestController.abort();
      status.textContent = '';
      showState('Unable to load laptops', {
        action: 'Try again',
        error: true,
      });
    }
  }

  function clearSearch() {
    input.value = '';
    input.focus();
    loadLaptops();
  }

  const listenerOptions = { signal: events.signal };
  rows.addEventListener('click', (event) => {
    if (event.defaultPrevented || event.button !== 0
      || event.target.closest('a, button, input, select, textarea')
      || window.getSelection()?.isCollapsed === false) {
      return;
    }
    event.target.closest('tr')?.querySelector('a').click();
  }, listenerOptions);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    loadLaptops();
  }, listenerOptions);
  input.addEventListener('input', () => {
    onQueryChange(input.value);
    clearTimeout(searchTimer);
    requestId += 1;
    requestController?.abort();
    showLoading();
    searchTimer = setTimeout(loadLaptops, 250);
  }, listenerOptions);
  clearButton.addEventListener('click', clearSearch, listenerOptions);
  stateAction.addEventListener('click', () => {
    if (stateAction.textContent === 'Clear search') {
      clearSearch();
    } else {
      loadLaptops();
    }
  }, listenerOptions);

  loadLaptops();
  return () => {
    disposed = true;
    requestId += 1;
    clearTimeout(searchTimer);
    requestController?.abort();
    events.abort();
  };
}
