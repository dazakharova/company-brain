import { renderCustomersScreen } from './screens/customers.js';
import { createCustomersService } from './services/customers.js';
import { renderCustomerScreen } from './screens/customer.js';

const screen = document.querySelector('#screen');
const customerService = createCustomersService();
let customerQuery = '';
let cleanup;

function navigate({ focus = false } = {}) {
  cleanup?.();
  let match;
  let id;
  try {
    match = /^#customers\/([^/]+)$/.exec(location.hash);
    id = match && decodeURIComponent(match[1]);
  } catch {
    match = null;
  }
  const isDetail = match && id.length > 0 && [...id].length <= 64;
  if (isDetail) {
    cleanup = renderCustomerScreen(screen, { customerId: id, customerService });
  } else if (['', '#customers', '#screen'].includes(location.hash)) {
    cleanup = renderCustomersScreen(screen, {
      customerService,
      initialQuery: customerQuery,
      onQueryChange: (query) => { customerQuery = query; },
    });
  } else {
    cleanup = undefined;
    screen.innerHTML = '<section class="cb-stack"><h1>Page not found</h1><a href="#customers">Back to customers</a></section>';
  }
  if (focus) {
    screen.focus();
  }
}

window.addEventListener('hashchange', () => navigate({ focus: true }));
window.addEventListener('pagehide', () => cleanup?.());
document.querySelector('.skip-link').addEventListener('click', (event) => {
  event.preventDefault();
  screen.focus();
});
navigate();
