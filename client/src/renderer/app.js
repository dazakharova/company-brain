import { renderCustomersScreen } from './screens/customers.js';
import { createCustomersService } from './services/customers.js';
import { createCustomerRecordsService } from './services/customer-records.js';
import { renderCustomerScreen } from './screens/customer.js';
import { renderLaptopsScreen } from './screens/laptops.js';
import { createLaptopsService } from './services/laptops.js';
import { renderLaptopScreen } from './screens/laptop.js';
import { createGuidesService } from './services/guides.js';
import { renderGuidesScreen } from './screens/guides.js';
import { renderGuideScreen } from './screens/guide.js';
import { parseGuideRoute } from './guide-links.js';

const screen = document.querySelector('#screen');
const customerService = createCustomersService();
const customerRecordsService = createCustomerRecordsService();
const laptopService = createLaptopsService();
let guideDate = new Date().toISOString().slice(0, 10);
const queries = { customers: '', devices: '', guides: '' };
let cleanup;
let currentRoute;

function navigate({ focus = false } = {}) {
  cleanup?.();
  const route = /^#guides(?:\/|$)/.test(location.hash) ? 'guides'
    : /^#devices(?:\/|$)/.test(location.hash) ? 'devices' : 'customers';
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
  const previousRoute = currentRoute;
  currentRoute = { route, id: isDetail ? id : null };
  const guideDetail = parseGuideRoute(location.hash);
  const guideService = createGuidesService(undefined, guideDate);
  if (guideDetail) {
    cleanup = renderGuideScreen(screen, { guideService, route: guideDetail, onDate: guideDate });
  } else if (location.hash === '#guides') {
    cleanup = renderGuidesScreen(screen, {
      guideService, initialQuery: queries.guides, initialDate: guideDate,
      onDateChange: (date) => { guideDate = date; },
      onQueryChange: (query) => { queries.guides = query; },
    });
  } else if (isDetail) {
    let backCustomerId;
    if (route === 'devices') {
      // Remember the origin on this history entry, including Back/Forward and reload.
      let laptopBack = history.state?.laptopBack;
      if (laptopBack?.hash !== location.hash) {
        laptopBack = {
          hash: location.hash,
          customerId: previousRoute?.route === 'customers' ? previousRoute.id : null,
        };
        history.replaceState({ ...history.state, laptopBack }, '');
      }
      backCustomerId = laptopBack.customerId;
    }
    cleanup = route === 'devices'
      ? renderLaptopScreen(screen, { deviceId: id, laptopService, customerService, backCustomerId })
      : renderCustomerScreen(screen, { customerId: id, customerService, customerRecordsService });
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
    back.textContent = {
      customers: 'Back to customers', devices: 'Back to laptops', guides: 'Back to support guides',
    }[route];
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
