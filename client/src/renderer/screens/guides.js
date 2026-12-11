import { guideRoute } from '../guide-links.js';

export function revisionText(guide) {
  return `Revision ${guide.version} · Effective ${guide.effective_from}${guide.effective_until ? ` to ${guide.effective_until}` : ''}${guide.updated ? ` · Updated ${guide.updated}` : ''}${guide.status === 'archived' ? ' · Archived' : ''}`;
}

export function renderGuidesScreen(container, {
  guideService, initialQuery = '', initialDate = new Date().toISOString().slice(0, 10),
  onQueryChange = () => {}, onDateChange = () => {},
}) {
  container.innerHTML = `
    <section class="guides-screen cb-stack" aria-labelledby="guides-title">
      <h1 id="guides-title">Support guides</h1>
      <form class="cb-search" role="search" aria-label="Find support guides">
        <label for="guide-search" class="cb-sr-only">Search guide titles and content</label>
        <input id="guide-search" class="cb-input" type="search" placeholder="Search guide titles and content" autocomplete="off">
        <button id="guide-clear" class="cb-search-clear" type="button" aria-label="Clear search" hidden>&times;</button>
      </form>
      <div class="guide-date-filter">
        <label for="guide-date">Effective on (UTC)</label>
        <input id="guide-date" class="cb-input" type="date" min="0001-01-01" max="9999-12-31" required>
        <button id="guide-today" class="cb-button" type="button">Today</button>
      </div>
      <p class="cb-muted">Past dates include archived guidance. Drafts are excluded.</p>
      <p id="guide-status" role="status" aria-live="polite" aria-atomic="true" class="cb-muted"></p>
      <div id="guide-results" aria-busy="true">
        <ul id="guide-list" class="guide-list" hidden></ul>
        <div id="guide-state" class="cb-state">
          <p id="guide-message"></p>
          <p id="guide-error" class="cb-error" role="alert" hidden></p>
          <button id="guide-action" class="cb-button" type="button" hidden></button>
        </div>
      </div>
    </section>`;
  const find = (selector) => container.querySelector(selector);
  const input = find('input');
  const dateInput = find('#guide-date');
  const clear = find('#guide-clear');
  const results = find('#guide-results');
  const list = find('#guide-list');
  const state = find('#guide-state');
  const message = find('#guide-message');
  const error = find('#guide-error');
  const action = find('#guide-action');
  const status = find('#guide-status');
  const events = new AbortController();
  let controller;
  let timer;
  let requestId = 0;
  let disposed = false;
  input.value = initialQuery;
  dateInput.value = initialDate;

  function showState(text, { loading = false, failed = false, button = '' } = {}) {
    list.hidden = true;
    list.replaceChildren();
    state.hidden = false;
    message.textContent = failed ? '' : text;
    error.textContent = failed ? text : '';
    error.hidden = !failed;
    action.textContent = button;
    action.hidden = !button;
    results.setAttribute('aria-busy', String(loading));
  }
  function loading() {
    clear.hidden = !input.value;
    status.textContent = '';
    showState(input.value.trim() ? 'Searching guides…' : 'Loading guides…', { loading: true });
  }
  async function load() {
    clearTimeout(timer);
    controller?.abort();
    controller = new AbortController();
    const id = ++requestId;
    if (!dateInput.value) { dateInput.value = new Date().toISOString().slice(0, 10); }
    if (!dateInput.reportValidity()) { return; }
    const onDate = dateInput.value;
    onDateChange(onDate);
    const query = input.value.trim();
    onQueryChange(input.value);
    loading();
    try {
      const guides = await guideService.list({ query, onDate, signal: controller.signal });
      if (disposed || id !== requestId) { return; }
      status.textContent = `${guides.length} guide${guides.length === 1 ? '' : 's'}${query ? ` found for “${query}”` : ''} · Effective on ${onDate}`;
      if (!guides.length) {
        showState(query ? 'No matching guides' : 'No guides effective on this date', { button: query ? 'Clear search' : 'Refresh' });
        return;
      }
      for (const guide of guides) {
        const item = document.createElement('li');
        const link = document.createElement('a');
        link.href = guideRoute('id', guide.guide_id);
        link.textContent = guide.title;
        const metadata = document.createElement('p');
        metadata.className = 'cb-muted';
        metadata.textContent = `${guide.guide_id} · ${revisionText(guide)}`;
        item.append(link, metadata);
        list.append(item);
      }
      state.hidden = true;
      list.hidden = false;
      results.setAttribute('aria-busy', 'false');
    } catch {
      if (disposed || id !== requestId) { return; }
      showState('Unable to load guides', { failed: true, button: 'Try again' });
    }
  }
  function clearSearch() {
    input.value = '';
    input.focus();
    load();
  }
  const options = { signal: events.signal };
  find('form').addEventListener('submit', (event) => { event.preventDefault(); load(); }, options);
  input.addEventListener('input', () => {
    onQueryChange(input.value);
    clearTimeout(timer);
    controller?.abort();
    requestId += 1;
    loading();
    timer = setTimeout(load, 250);
  }, options);
  dateInput.addEventListener('change', load, options);
  find('#guide-today').addEventListener('click', () => {
    dateInput.value = new Date().toISOString().slice(0, 10);
    load();
  }, options);
  clear.addEventListener('click', clearSearch, options);
  action.addEventListener('click', () => action.textContent === 'Clear search' ? clearSearch() : load(), options);
  load();
  return () => {
    disposed = true;
    requestId += 1;
    clearTimeout(timer);
    controller?.abort();
    events.abort();
  };
}
