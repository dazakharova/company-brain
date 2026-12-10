import { renderCustomersScreen } from './screens/customers.js';
import { createCustomersService } from './services/customers.js';
import { renderCustomerScreen } from './screens/customer.js';
import { renderLaptopsScreen } from './screens/laptops.js';
import { createLaptopsService } from './services/laptops.js';
import { renderLaptopScreen } from './screens/laptop.js';

const screen = document.querySelector('#screen');
const customerService = createCustomersService();
const laptopService = createLaptopsService();
const queries = { customers: '', devices: '' };
let cleanup;

function navigate({ focus = false } = {}) {
  cleanup?.();
  const route = /^#devices(?:\/|$)/.test(location.hash) ? 'devices' : 'customers';
  for (const link of document.querySelectorAll('nav a')) {
    if (link.hash === `#${route}`) {
      link.setAttribute('aria-current', 'page');
    } else {
      link.removeAttribute('aria-current');
    }
  }
  let match;
  let id;
  try {
    match = /^#(?:customers|devices)\/([^/]+)$/.exec(location.hash);
    id = match && decodeURIComponent(match[1]);
  } catch {
    match = null;
  }
  const isDetail = match && id.length > 0 && [...id].length <= 64;
  if (isDetail) {
    cleanup = route === 'devices'
      ? renderLaptopScreen(screen, { deviceId: id, laptopService, customerService })
      : renderCustomerScreen(screen, { customerId: id, customerService });
  } else if (['', '#customers', '#devices', '#screen'].includes(location.hash)) {
    const options = {
      customerService,
      initialQuery: queries[route],
      onQueryChange: (query) => { queries[route] = query; },
    };
    cleanup = route === 'devices'
      ? renderLaptopsScreen(screen, { ...options, laptopService })
      : renderCustomersScreen(screen, options);
  } else {
    cleanup = undefined;
    screen.innerHTML = '<section class="cb-stack"><h1>Page not found</h1><a></a></section>';
    const back = screen.querySelector('a');
    back.href = `#${route}`;
    back.textContent = route === 'devices' ? 'Back to laptops' : 'Back to customers';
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
