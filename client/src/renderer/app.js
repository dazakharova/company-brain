import { renderCustomersScreen } from './screens/customers.js';
import { createCustomersService } from './services/customers.js';
import { renderLaptopsScreen } from './screens/laptops.js';
import { createLaptopsService } from './services/laptops.js';

const screen = document.querySelector('#screen');
const customerService = createCustomersService();
const laptopService = createLaptopsService();
const queries = { customers: '', devices: '' };
let cleanup;

function navigate({ focus = false } = {}) {
  const route = location.hash === '#devices' ? 'devices' : 'customers';
  cleanup?.();
  for (const link of document.querySelectorAll('nav a')) {
    if (link.hash === `#${route}`) {
      link.setAttribute('aria-current', 'page');
    } else {
      link.removeAttribute('aria-current');
    }
  }
  const options = {
    customerService,
    initialQuery: queries[route],
    onQueryChange: (query) => { queries[route] = query; },
  };
  cleanup = route === 'devices'
    ? renderLaptopsScreen(screen, { ...options, laptopService })
    : renderCustomersScreen(screen, options);
  if (focus) {
    screen.focus();
  }
}

window.addEventListener('hashchange', () => {
  if (['', '#customers', '#devices'].includes(location.hash)) {
    navigate({ focus: true });
  }
});
window.addEventListener('pagehide', () => cleanup?.());
navigate();
