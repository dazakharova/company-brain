import { renderCustomersScreen } from './screens/customers.js';
import { createCustomersService } from './services/customers.js';
import { createCustomerRecordsService } from './services/customer-records.js';
import { renderCustomerScreen } from './screens/customer.js';
import { renderLaptopsScreen } from './screens/laptops.js';
import { createLaptopsService } from './services/laptops.js';
import { renderLaptopScreen } from './screens/laptop.js';
import { createTicketsService } from './services/tickets.js';
import { renderTicketScreen } from './screens/ticket.js';
import { createGuidesService } from './services/guides.js';
import { renderGuidesScreen } from './screens/guides.js';
import { renderGuideScreen } from './screens/guide.js';
import { parseGuideRoute } from './guide-links.js';

const screen = document.querySelector('#screen');
const customerService = createCustomersService();
const customerRecordsService = createCustomerRecordsService();
const laptopService = createLaptopsService();
const ticketService = createTicketsService();
let guideDate = new Date().toISOString().slice(0, 10);
const queries = { customers: '', devices: '', guides: '' };
let cleanup;
let currentRoute;

function navigate({ focus = false } = {}) {
  cleanup?.();
  const route = /^#guides(?:\/|$)/.test(location.hash) ? 'guides'
    : /^#devices(?:\/|$)/.test(location.hash) ? 'devices'
      : /^#tickets(?:\/|$)/.test(location.hash) ? 'tickets' : 'customers';
  let match;
  let id;
  try {
    match = /^#(?:customers|devices|tickets)\/([^/]+)$/.exec(location.hash);
    id = match && decodeURIComponent(match[1]);
  } catch {
    match = null;
  }
  const isDetail = match && id.length > 0 && [...id].length <= 64;
  const previousRoute = currentRoute;
  currentRoute = { route, id: isDetail ? id : null, hash: location.hash };
  let ticketBack;
  if (route === 'tickets' && isDetail) {
    ticketBack = history.state?.ticketBack;
    if (ticketBack?.hash !== location.hash) {
      const fromRecord = previousRoute?.id && ['customers', 'devices'].includes(previousRoute.route);
      ticketBack = {
        hash: location.hash,
        href: fromRecord ? previousRoute.hash : '#customers',
        label: fromRecord ? `Back to ${previousRoute.route === 'devices' ? 'laptop' : 'customer'}` : 'Back to customers',
        fromHistory: !!fromRecord,
      };
      history.replaceState({ ...history.state, ticketBack }, '');
    }
  }
  const navRoute = route === 'tickets' ? (ticketBack?.href.startsWith('#devices/') ? 'devices' : 'customers') : route;
  for (const link of document.querySelectorAll('nav a')) {
    if (link.hash === `#${navRoute}`) {
      link.setAttribute('aria-current', 'page');
    } else {
      link.removeAttribute('aria-current');
    }
  }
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
  } else if (isDetail && route === 'tickets') {
    cleanup = renderTicketScreen(screen, {
      ticketId: id, ticketService, backHref: ticketBack.href, backLabel: ticketBack.label,
      onBack: ticketBack.fromHistory ? () => history.back() : undefined,
    });
  } else if (isDetail) {
    let backCustomerId;
    let ticketOrigin;
    if (route === 'devices') {
      // Remember the origin on this history entry, including Back/Forward and reload.
      let laptopBack = history.state?.laptopBack;
      if (laptopBack?.hash !== location.hash) {
        laptopBack = {
          hash: location.hash,
          customerId: previousRoute?.route === 'customers' ? previousRoute.id : null,
          ticketHref: previousRoute?.route === 'tickets' && previousRoute.id ? previousRoute.hash : null,
        };
        history.replaceState({ ...history.state, laptopBack }, '');
      }
      backCustomerId = laptopBack.customerId;
      if (laptopBack.ticketHref) {
        ticketOrigin = { backHref: laptopBack.ticketHref, backLabel: 'Back to ticket', onBack: () => history.back() };
      }
    }
    cleanup = route === 'devices'
      ? renderLaptopScreen(screen, { deviceId: id, laptopService, customerService, backCustomerId, ...ticketOrigin })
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
    back.href = `#${navRoute}`;
    back.textContent = {
      customers: 'Back to customers', devices: 'Back to laptops', guides: 'Back to support guides',
    }[navRoute];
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
