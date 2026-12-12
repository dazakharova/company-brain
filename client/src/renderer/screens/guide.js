import { renderMarkdown } from '../markdown.js';
import { guideRoute, resolveGuideLink } from '../guide-links.js';
import { revisionText } from './guides.js';

export function renderGuideScreen(container, { guideService, route, onDate = new Date().toISOString().slice(0, 10) }) {
  container.innerHTML = `
    <section class="guide-screen cb-stack" aria-labelledby="guide-title">
      <a class="cb-button record-back" href="#guides">Back to search results</a>
      <h1 id="guide-title">Support guide</h1>
      <p id="guide-selected-date" class="cb-muted"></p>
      <p id="guide-reader-status" class="cb-sr-only" role="status" aria-live="polite"></p>
      <div id="guide-reader" aria-busy="true">
        <div id="guide-reader-state" class="cb-state">
          <p id="guide-reader-message"></p>
          <p id="guide-reader-error" class="cb-error" role="alert" hidden></p>
          <button id="guide-retry" class="cb-button" type="button" hidden>Try again</button>
        </div>
        <div id="guide-content" class="cb-stack" hidden>
          <p id="guide-revision" class="cb-muted"></p>
          <p id="guide-link-error" class="cb-error" role="alert" hidden></p>
          <article id="guide-markdown" class="cb-prose" aria-label="Guide content"></article>
        </div>
      </div>
    </section>`;
  const find = (selector) => container.querySelector(selector);
  const heading = find('#guide-title');
  find('#guide-selected-date').textContent = `Effective on ${onDate} (UTC)`;
  const reader = find('#guide-reader');
  const state = find('#guide-reader-state');
  const message = find('#guide-reader-message');
  const error = find('#guide-reader-error');
  const retry = find('#guide-retry');
  const content = find('#guide-content');
  const article = find('article');
  const linkError = find('#guide-link-error');
  const status = find('#guide-reader-status');
  const events = new AbortController();
  let controller;
  let requestId = 0;
  let disposed = false;
  let links = new Map();

  function showLinkError(text) { linkError.textContent = text; linkError.hidden = false; }
  function followHeading(value) {
    const target = Array.from(container.querySelectorAll('[data-heading]')).find((element) => element.dataset.heading === value);
    if (!target) { showLinkError('This heading could not be found in the guide.'); return; }
    target.scrollIntoView({ block: 'start' });
    target.focus({ preventScroll: true });
  }
  async function load() {
    controller?.abort();
    controller = new AbortController();
    const id = ++requestId;
    state.hidden = false;
    content.hidden = true;
    error.hidden = true;
    retry.hidden = true;
    linkError.hidden = true;
    article.replaceChildren();
    links = new Map();
    heading.textContent = 'Support guide';
    delete heading.dataset.heading;
    message.textContent = 'Loading guide…';
    status.textContent = message.textContent;
    reader.setAttribute('aria-busy', 'true');
    try {
      const guide = await (route.kind === 'id'
        ? guideService.get({ guideId: route.value, signal: controller.signal })
        : guideService.byPath({ sourcePath: route.value, signal: controller.signal }));
      if (disposed || id !== requestId) { return; }
      if (guide === null) {
        heading.textContent = 'Guide not found';
        message.textContent = route.kind === 'path'
          ? 'This guide link is broken or its target is not effective on the selected date.'
          : 'This guide does not exist or is not effective on the selected date.';
        status.textContent = 'Guide not found';
      } else {
        heading.textContent = guide.title;
        find('#guide-revision').textContent = `${guide.guide_id} · ${revisionText(guide)}`;
        article.replaceChildren(renderMarkdown(guide.content_markdown));
        // The metadata title also serves as a matching leading Markdown title.
        const first = article.firstElementChild;
        if (first?.matches('h1') && first.textContent.trim() === guide.title.trim()) {
          heading.dataset.heading = first.dataset.heading;
          heading.tabIndex = -1;
          first.remove();
        }
        for (const anchor of article.querySelectorAll('a')) {
          const link = resolveGuideLink(anchor.getAttribute('href'), guide.source_path);
          links.set(anchor, link);
          anchor.href = link.kind === 'guide' ? guideRoute('path', link.sourcePath, link.heading)
            : link.kind === 'heading' ? guideRoute(route.kind, route.value, link.heading)
              : link.kind === 'external' ? link.url : '#';
          if (link.kind === 'external') { anchor.title = 'Opens in your browser or email app'; }
          if (link.kind === 'unsupported') { anchor.title = 'Unsupported link'; }
        }
        state.hidden = true;
        content.hidden = false;
        status.textContent = 'Guide loaded';
        if (route.heading) { followHeading(route.heading); }
      }
    } catch {
      if (disposed || id !== requestId) { return; }
      message.textContent = '';
      error.textContent = 'Unable to load guide';
      error.hidden = false;
      retry.hidden = false;
      status.textContent = '';
    } finally {
      if (!disposed && id === requestId) { reader.setAttribute('aria-busy', 'false'); }
    }
  }
  article.addEventListener('click', async (event) => {
    const anchor = event.target.closest('a');
    if (!anchor || !article.contains(anchor)) { return; }
    event.preventDefault();
    linkError.hidden = true;
    const link = links.get(anchor);
    if (link.kind === 'guide') { location.hash = guideRoute('path', link.sourcePath, link.heading); }
    else if (link.kind === 'heading') { followHeading(link.heading); }
    else if (link.kind === 'external') {
      try { await guideService.openExternal(link.url); }
      catch { if (!disposed) { showLinkError('Unable to open this external link.'); } }
    } else { showLinkError('This link type is not supported.'); }
  }, { signal: events.signal });
  retry.addEventListener('click', load, { signal: events.signal });
  load();
  return () => {
    disposed = true;
    requestId += 1;
    controller?.abort();
    events.abort();
  };
}
