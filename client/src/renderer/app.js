import { renderCustomersScreen } from './screens/customers.js';
import { createCustomersService } from './services/customers.js';
import { renderCustomerScreen } from './screens/customer.js';
import { renderLaptopsScreen } from './screens/laptops.js';
import { createLaptopsService } from './services/laptops.js';
import { createGuidesService } from './services/guides.js';
import { renderGuidesScreen } from './screens/guides.js';
import { renderGuideScreen } from './screens/guide.js';
import { parseGuideRoute } from './guide-links.js';

const screen = document.querySelector('#screen');
const customerService = createCustomersService();
const laptopService = createLaptopsService();
const guideService = createGuidesService();
const queries = { customers: '', devices: '', guides: '' };
let cleanup;

function navigate({ focus = false } = {}) {
  cleanup?.();
  const route = /^#guides(?:\/|$)/.test(location.hash) ? 'guides'
    : location.hash === '#devices' ? 'devices' : 'customers';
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
    match = /^#customers\/([^/]+)$/.exec(location.hash);
    id = match && decodeURIComponent(match[1]);
  } catch {
    match = null;
  }
  const isDetail = match && id.length > 0 && [...id].length <= 64;
  const guideDetail = parseGuideRoute(location.hash);
  if (guideDetail) {
    cleanup = renderGuideScreen(screen, { guideService, route: guideDetail });
  } else if (location.hash === '#guides') {
    cleanup = renderGuidesScreen(screen, {
      guideService, initialQuery: queries.guides,
      onQueryChange: (query) => { queries.guides = query; },
    });
  } else if (isDetail) {
    cleanup = renderCustomerScreen(screen, { customerId: id, customerService });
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
    screen.innerHTML = route === 'guides'
      ? '<section class="cb-stack"><h1>Page not found</h1><a href="#guides">Back to support guides</a></section>'
      : '<section class="cb-stack"><h1>Page not found</h1><a href="#customers">Back to customers</a></section>';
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
