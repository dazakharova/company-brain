/** Shared loading, missing-record, retry, and cleanup behaviour for details. */
export function renderRecordScreen(container, {
  title, content, load, render, backHref = '#customers', backLabel = 'Back to customers',
}) {
  container.innerHTML = `
    <section class="record-screen cb-stack" aria-labelledby="record-title">
      <a id="record-back" class="cb-button record-back" href="#customers">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"
          stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
          <path d="M19 12H5m7-7-7 7 7 7"/>
        </svg>
        <span>Back to customers</span>
      </a>
      <h1 id="record-title"></h1>
      <p id="record-status" class="cb-sr-only" role="status" aria-live="polite" aria-atomic="true"></p>
      <div id="record-results" aria-busy="true">
        <div id="record-state" class="cb-state">
          <p id="record-message"></p>
          <p id="record-error" class="cb-error" role="alert" hidden></p>
          <button id="record-retry" class="cb-button" type="button" hidden>Try again</button>
        </div>
        <div id="record-content" class="cb-stack" hidden></div>
      </div>
    </section>`;
  const heading = container.querySelector('#record-title');
  const back = container.querySelector('#record-back');
  back.href = backHref;
  back.querySelector('span').textContent = backLabel;
  const results = container.querySelector('#record-results');
  const state = container.querySelector('#record-state');
  const message = container.querySelector('#record-message');
  const error = container.querySelector('#record-error');
  const retry = container.querySelector('#record-retry');
  const status = container.querySelector('#record-status');
  const details = container.querySelector('#record-content');
  // content is static, local screen markup; API values use textContent below.
  details.innerHTML = content;
  heading.textContent = `${title} details`;
  const events = new AbortController();
  let controller;
  let requestId = 0;
  let disposed = false;

  async function loadRecord() {
    controller?.abort();
    controller = new AbortController();
    const id = ++requestId;
    details.hidden = true;
    state.hidden = false;
    error.hidden = true;
    error.textContent = '';
    retry.hidden = true;
    message.hidden = false;
    message.textContent = `Loading ${title.toLowerCase()}…`;
    status.textContent = message.textContent;
    results.setAttribute('aria-busy', 'true');
    try {
      const record = await load(controller.signal);
      if (disposed || id !== requestId) {
        return;
      }
      if (record === null) {
        message.textContent = `${title} not found`;
        status.textContent = message.textContent;
      } else {
        render(record);
        details.hidden = false;
        state.hidden = true;
        status.textContent = `${title} details loaded`;
      }
    } catch {
      if (disposed || id !== requestId) {
        return;
      }
      message.hidden = true;
      status.textContent = '';
      error.textContent = `Unable to load ${title.toLowerCase()}`;
      error.hidden = false;
      retry.hidden = false;
    } finally {
      if (!disposed && id === requestId) {
        results.setAttribute('aria-busy', 'false');
      }
    }
  }

  retry.addEventListener('click', loadRecord, { signal: events.signal });
  loadRecord();
  return () => {
    disposed = true;
    requestId += 1;
    controller?.abort();
    events.abort();
  };
}

export function laptopStatus(status) {
  const badge = document.createElement('span');
  badge.className = 'cb-badge';
  badge.textContent = { active: 'Active', in_repair: 'In repair', retired: 'Retired' }[status];
  if (status === 'active') {
    badge.classList.add('cb-badge--success');
  } else if (status === 'in_repair') {
    badge.classList.add('cb-badge--warning');
  }
  return badge;
}
