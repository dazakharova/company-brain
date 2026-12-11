const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { registerExternalLinksIPC } = require('../src/main/external-links.cjs');

async function checkGuides({ window, run, check, waitFor, compose }) {
  const disposable = process.env.CUSTOMERS_DISPOSABLE_TEST === '1';
  const populate = () => compose('exec', '-T', 'api', 'python', '-m', 'app.import_data', '/imports', '--only', 'guides');
  if (disposable) { populate(); }
  const settled = "document.querySelector('#guide-results')?.getAttribute('aria-busy') === 'false'";
  const read = "document.querySelector('#guide-reader')?.getAttribute('aria-busy') === 'false'";
  const items = "document.querySelectorAll('#guide-list li')";
  const search = async (query, typing = false) => {
    assert.ok(await run(`document.querySelector('#guide-search').value = ${JSON.stringify(query)};
      ${typing ? "document.querySelector('#guide-search').dispatchEvent(new Event('input', { bubbles: true }))" : "document.querySelector('form').requestSubmit()"};
      document.querySelector('#guide-results').getAttribute('aria-busy') === 'true'`), 'guide search shows loading immediately');
    await waitFor(settled);
  };
  const navigate = async (hash, condition = read) => {
    await run(`location.hash = ${JSON.stringify(hash)}`);
    await waitFor(condition);
  };
  const backToResults = async () => {
    await run("(document.querySelector('.guide-screen > a') || document.querySelector('a[href=\"#guides\"]')).click()");
    await waitFor(settled);
  };
  const openPolicy = async () => {
    await run("document.querySelector('#guide-list a').click()");
    await waitFor(read);
  };

  await backToResults();
  await check(`${items}.length === 6 && document.querySelector('nav [aria-current=page]').hash === '#guides'`,
    'Support guides navigation retrieves six published sample guides from FastAPI');
  await search('  lOaN dEvIcE pOlIcY  ', true);
  await check(`${items}.length >= 1 && Array.from(document.querySelectorAll('#guide-list a')).some(a => a.textContent === 'Loan device policy')`,
    'guide title search ignores case and surrounding whitespace');
  await search('Office B');
  await check(`${items}.length === 1 && ${items}[0].textContent.includes('Revision 2.0') && !document.body.textContent.includes('Revision 3.0')`,
    'body search selects the published loan policy revision and excludes draft/archive data');
  await run("document.querySelector('nav a[href=\"#devices\"]').click()");
  await waitFor("document.querySelector('#laptop-results')?.getAttribute('aria-busy') === 'false'");
  await run("document.querySelector('#laptop-search').value = 'LT-1042'; document.querySelector('form').requestSubmit()");
  await waitFor("document.querySelector('#laptop-results')?.getAttribute('aria-busy') === 'false'");
  await run("document.querySelector('#laptop-rows a').click()");
  await waitFor("document.querySelector('#record-results')?.getAttribute('aria-busy') === 'false'");
  await check("document.querySelector('h1').textContent === 'LT-1042' && document.querySelector('nav [aria-current=page]').hash === '#devices'",
    'switching from guides opens laptop details with the Devices marker');
  await backToResults();
  await check(`${items}.length === 1 && document.querySelector('#guide-search').value === 'Office B' && document.querySelector('nav [aria-current=page]').hash === '#guides'`,
    'returning from laptop details preserves the guide search and Guides marker');
  await openPolicy();
  await check("document.querySelector('#guide-title').textContent === 'Loan device policy' && document.querySelectorAll('#screen h1').length === 1 && document.querySelector('#guide-revision').textContent.includes('Revision 2.0 · Effective 2026-11-16') && document.querySelector('#guide-markdown h2').textContent === 'Eligibility and stock' && document.querySelector('#guide-markdown strong').textContent === 'Office B'",
    'reader renders the returned title, revision dates and formatted Markdown');
  await run("document.querySelector('#guide-markdown a').click()");
  await waitFor("document.querySelector('#guide-title')?.textContent === 'After-hours support' && " + read);
  await check("document.querySelector('#guide-revision').textContent.includes('GUIDE-103') && document.querySelector('#guide-markdown').textContent.includes('internal duty queue') && document.querySelector('nav [aria-current=page]').hash === '#guides'",
    'loan-device policy relative link opens the imported after-hours guide through the API');
  window.webContents.navigationHistory.goBack();
  await waitFor("document.querySelector('#guide-title')?.textContent === 'Loan device policy' && " + read);
  window.webContents.navigationHistory.goForward();
  await waitFor("document.querySelector('#guide-title')?.textContent === 'After-hours support' && " + read);
  await backToResults();
  await check(`${items}.length === 1 && document.querySelector('#guide-search').value === 'Office B'`,
    'returning from linked guides restores the previous search and results');
  await search('No such guide <script>');
  await check("document.querySelector('#guide-message').textContent === 'No matching guides' && document.querySelector('#guide-action').textContent === 'Clear search'", 'unmatched guide search offers Clear search');
  await run("document.querySelector('#guide-action').click()");
  await waitFor(settled);
  await check(`${items}.length === 6 && document.activeElement.id === 'guide-search'`, 'clearing a guide search restores results and keyboard focus');
  await navigate('#guides/id/UNKNOWN');
  await check("document.querySelector('#guide-title').textContent === 'Guide not found' && document.querySelector('#guide-content').hidden && document.querySelector('#guide-retry').hidden", 'missing guides are distinct from API failures');
  await navigate('#guides/path/guides%2Fcurrent%2Fmissing.md');
  await check("document.querySelector('#guide-reader-message').textContent.includes('link is broken')", 'unresolvable guide paths explain the broken link');
  await navigate('#guides/id/%zz', "document.querySelector('h1')?.textContent === 'Page not found'");
  await backToResults();

  const selectDate = async (value) => {
    await run(`document.querySelector('#guide-date').value = ${JSON.stringify(value)};
      document.querySelector('#guide-date').dispatchEvent(new Event('change', { bubbles: true }))`);
    await waitFor(settled);
  };
  await search('loan');
  await selectDate('2026-11-12');
  await check(`Array.from(${items}).some(item => item.textContent.includes('Revision 1.0') && item.textContent.includes('Archived')) && !document.body.textContent.includes('Revision 3.0')`,
    'historical loan search includes the archived policy and excludes drafts');
  await search('office a');
  await check(`${items}.length === 1 && ${items}[0].textContent.includes('Revision 1.0')`, 'historical body search finds Office A');
  await openPolicy();
  await check("document.querySelector('#guide-markdown strong').textContent === 'Office A' && document.querySelector('#guide-selected-date').textContent.includes('2026-11-12')",
    'historical reader shows Office A and the selected date');
  await navigate('#guides/path/guides%2Farchive%2Floan-device-policy-v1.md');
  await check("document.querySelector('#guide-revision').textContent.includes('Revision 1.0')", 'source-path lookup retains the historical date');
  await run("document.querySelector('#guide-markdown a').click()");
  await waitFor(read);
  await check("document.querySelector('#guide-title').textContent === 'Guide not found'", 'historical links do not substitute a newer policy');
  await backToResults();
  await check("document.querySelector('#guide-date').value === '2026-11-12' && document.querySelector('#guide-search').value === 'office a'", 'returning from historical links preserves date and query');
  await selectDate('2026-11-20');
  await check(`${items}.length === 0`, 'Friday search excludes the archived policy');
  await search('Office C');
  await check(`${items}.length === 0`, 'Friday search excludes the draft policy');
  await search('Office B');
  await openPolicy();
  await check("document.querySelector('#guide-markdown strong').textContent === 'Office B' && document.querySelector('#guide-revision').textContent.includes('Revision 2.0')", 'Friday reader shows the published pickup location Office B');
  await backToResults();
  await selectDate('2026-11-12');
  await run("document.querySelector('#guide-today').click()");
  await waitFor(settled);
  await check("document.querySelector('#guide-date').value === new Date().toISOString().slice(0, 10)", 'Today resets the selected UTC date');
  await run("document.querySelector('#guide-date').value = ''; document.querySelector('#guide-date').dispatchEvent(new Event('change', { bubbles: true }))");
  await waitFor(settled);
  await check("document.querySelector('#guide-date').value === new Date().toISOString().slice(0, 10)", 'clearing the date restores today');
  await search('');

  if (process.argv.includes('--screenshots')) {
    const directory = path.join(__dirname, '../test-results/guides');
    fs.mkdirSync(directory, { recursive: true });
    for (const [name, width, height] of [['desktop', 1120, 760], ['compact', 640, 480]]) {
      window.setSize(width, height);
      await new Promise((resolve) => setTimeout(resolve, 100));
      fs.writeFileSync(path.join(directory, `${name}-search.png`), (await window.webContents.capturePage()).toPNG());
      await search('Office B');
      await openPolicy();
      await new Promise((resolve) => setTimeout(resolve, 100));
      fs.writeFileSync(path.join(directory, `${name}-reader.png`), (await window.webContents.capturePage()).toPNG());
      await check('document.documentElement.scrollWidth <= window.innerWidth', `${name} guide reader fits the viewport`);
      await backToResults();
      await run("document.querySelector('#guide-clear').click()");
      await waitFor(settled);
    }
  }

  if (disposable) {
    const markdown = [
      '# Safe guide', '## Steps', '- First step', '- Second step',
      '1. Ordered step', '2. Next step', '**Bold** and *emphasis* with `code`.',
      '[Heading](#steps)', '[Missing heading](#absent)',
      '[Encoded guide](%2e%2e/current/after-hours-support.md#check-the-agreement)',
      '[Broken guide](missing-guide.md)', '[Archived guide](../archive/loan-device-policy-v1.md)',
      '[Website](https://example.test/help?q=1#support)', '[Email](mailto:desk@example.test?subject=Support)',
      '[Unsafe](javascript:alert(1))', '[Local file](file:///tmp/secret)',
      '<script>window.guideScriptRan = true</script>', '<img src=x onerror="window.guideScriptRan=true">',
      '<iframe srcdoc="<script>window.guideScriptRan=true</script>"></iframe>',
      '<svg onload="window.guideScriptRan=true"></svg>', '<a href="javascript:alert(1)" onclick="window.guideScriptRan=true">Raw unsafe</a>',
    ].join('\n\n');
    compose('exec', '-T', 'api', 'python', '-c', [
      'import json', 'from app.database import connect_database', 'c=connect_database()',
      `c.cursor().execute("UPDATE support_guides SET content_markdown=%s, updated=%s WHERE guide_id=%s AND version=%s", json.loads(${JSON.stringify(JSON.stringify([markdown, '2026-11-20', 'GUIDE-101', '2.0']))}))`,
      'c.close()',
    ].join('; '));
    const opened = [];
    window.webContents.ipc.removeHandler('guides:openExternal');
    registerExternalLinksIPC(window.webContents, async (url) => { opened.push(url); });
    await navigate('#guides/id/GUIDE-101');
    await check("document.querySelector('#guide-revision').textContent.includes('Updated 2026-11-20') && document.querySelectorAll('#guide-markdown ul li').length === 2 && document.querySelectorAll('#guide-markdown ol li').length === 2 && !!document.querySelector('#guide-markdown code')",
      'stored Markdown lists, inline formatting and updated revision metadata render through FastAPI');
    await check("!window.guideScriptRan && !document.querySelector('#guide-markdown script, #guide-markdown img, #guide-markdown iframe, #guide-markdown svg, #guide-markdown [onclick], #guide-markdown [onerror]')",
      'stored scripts, event handlers and active HTML cannot execute in the reader');
    const clickLink = async (text) => run(`Array.from(document.querySelectorAll('#guide-markdown a')).find(a => a.textContent === ${JSON.stringify(text)}).click()`);
    await clickLink('Heading');
    await check("document.activeElement.dataset.heading === 'steps' && location.hash === '#guides/id/GUIDE-101'", 'fragment links focus the heading within the current reader');
    await clickLink('Missing heading');
    await check("document.querySelector('#guide-link-error').textContent.includes('heading could not be found')", 'missing headings show an actionable link error');
    for (const text of ['Unsafe', 'Local file', 'Raw unsafe']) {
      await clickLink(text);
      await check("document.querySelector('#guide-link-error').textContent === 'This link type is not supported.' && location.hash === '#guides/id/GUIDE-101'", `${text} link is blocked without leaving the guide`);
    }
    await clickLink('Website');
    await clickLink('Email');
    await waitFor('true');
    assert.deepEqual(opened, ['https://example.test/help?q=1#support', 'mailto:desk@example.test?subject=Support']);
    console.log('PASS supported external links reach the restricted system opener through the isolated bridge');
    await clickLink('Encoded guide');
    await waitFor("document.querySelector('#guide-title')?.textContent === 'After-hours support' && " + read);
    await check("document.activeElement.dataset.heading === 'check-the-agreement'", 'encoded relative links retain the target heading across API retrieval');
    for (const text of ['Broken guide', 'Archived guide']) {
      await navigate('#guides/id/GUIDE-101');
      await clickLink(text);
      await waitFor("document.querySelector('#guide-title')?.textContent === 'Guide not found' && " + read);
      await check("document.querySelector('#guide-reader-message').textContent.includes('link is broken')", `${text} target shows the broken-link state`);
    }
    await backToResults();
    compose('stop', 'api');
    await search('Office B');
    await check("!document.querySelector('#guide-error').hidden && document.querySelector('#guide-action').textContent === 'Try again' && document.querySelector('#guide-search').value === 'Office B'", 'guide search API outage preserves the query and offers retry');
    await navigate('#guides/id/GUIDE-101');
    await check("document.querySelector('#guide-reader-error').textContent === 'Unable to load guide' && !document.querySelector('#guide-retry').hidden", 'reader API outage offers retry instead of a missing-guide state');
    compose('up', '--wait', '--wait-timeout', '90', 'api');
    await run("document.querySelector('#guide-retry').click()");
    await waitFor(read);
    await check("document.querySelector('#guide-title').textContent === 'Loan device policy' && !document.querySelector('#guide-content').hidden", 'reader retry recovers the same guide after FastAPI restarts');
    compose('exec', '-T', 'api', 'python', '-c',
      'from app.database import connect_database; c=connect_database(); c.cursor().execute("DELETE FROM support_guides"); c.close()');
    await backToResults();
    await run("document.querySelector('#guide-clear').click()");
    await waitFor(settled);
    await check("document.querySelector('#guide-message').textContent === 'No guides effective on this date' && document.querySelector('#guide-action').textContent === 'Refresh'", 'empty guide storage offers Refresh');
    populate();
    await run("document.querySelector('#guide-action').click()");
    await waitFor(settled);
    await check(`${items}.length === 6`, 'guide Refresh retrieves newly imported sample data');
  }

  await search('Office B');
  await run("document.querySelector('#guide-search').value = 'after-hours'; document.querySelector('#guide-search').dispatchEvent(new Event('input', { bubbles: true })); location.hash = '#customers'");
  await waitFor("document.querySelector('#customer-results')?.getAttribute('aria-busy') === 'false'");
  await backToResults();
  await check("document.querySelector('#guide-search').value === 'after-hours' && document.querySelectorAll('#guide-list li').length >= 1", 'leaving during a guide search preserves the latest typed query');
  await checkGuideScreens(run);
}

async function checkGuideScreens(run) {
  const checks = await run(`(async () => {
    const { renderGuidesScreen } = await import('./screens/guides.js');
    const { renderGuideScreen } = await import('./screens/guide.js');
    const host = document.createElement('div'); document.body.append(host);
    const checks = [];
    const check = (condition, message) => { if (!condition) { throw new Error(message); } checks.push(message); };
    const wait = () => new Promise(resolve => setTimeout(resolve, 20));
    const guide = { guide_id: 'NEW', title: '<script>unsafe title</script>', version: '2.0', effective_from: '2026-11-16', content_markdown: '# Safe' };
    let old, latest, oldSignal;
    let dispose = renderGuidesScreen(host, { guideService: { list: ({ query, signal }) => new Promise(resolve => {
      if (query) { latest = resolve; } else { old = resolve; oldSignal = signal; }
    }) } });
    check(host.querySelector('#guide-message').textContent === 'Loading guides…', 'initial guide listing exposes loading');
    host.querySelector('input').value = 'New'; host.querySelector('form').requestSubmit();
    latest([guide]); await wait(); old([{ ...guide, guide_id: 'OLD' }]); await wait();
    check(oldSignal.aborted && host.querySelector('#guide-list a').hash === '#guides/id/NEW', 'obsolete guide searches cannot overwrite newer results');
    check(!host.querySelector('script') && host.querySelector('#guide-list a').textContent.includes('<script>'), 'guide metadata renders safely as text');
    dispose();
    let finishPreviousDate, finishSelectedDate, previousDateSignal, selectedDate;
    dispose = renderGuidesScreen(host, {
      initialDate: '2026-11-20', onDateChange: date => { selectedDate = date; },
      guideService: { list: ({ onDate, signal }) => new Promise(resolve => {
        if (onDate === '2026-11-12') { finishSelectedDate = resolve; }
        else { finishPreviousDate = resolve; previousDateSignal = signal; }
      }) },
    });
    host.querySelector('#guide-date').value = '2026-11-12';
    host.querySelector('#guide-date').dispatchEvent(new Event('change', { bubbles: true }));
    finishSelectedDate([{ ...guide, version: '1.0', status: 'archived' }]); await wait();
    finishPreviousDate([guide]); await wait();
    check(previousDateSignal.aborted && selectedDate === '2026-11-12'
      && host.querySelector('#guide-list').textContent.includes('Revision 1.0'), 'obsolete date responses cannot overwrite a historical search');
    dispose();
    let finish, signal;
    dispose = renderGuidesScreen(host, { guideService: { list: options => { signal = options.signal; return new Promise(resolve => { finish = resolve; }); } } });
    dispose(); host.textContent = 'Another screen'; finish([]); await wait();
    check(signal.aborted && host.textContent === 'Another screen', 'guide search cleanup prevents writes after navigation');
    const service = { get: options => { signal = options.signal; return new Promise(resolve => { finish = resolve; }); } };
    dispose = renderGuideScreen(host, { guideService: service, route: { kind: 'id', value: 'OLD' } });
    check(host.querySelector('#guide-reader').getAttribute('aria-busy') === 'true' && host.querySelector('#guide-reader-message').textContent === 'Loading guide…', 'reader exposes loading before a delayed response');
    const finishOld = finish; const oldReaderSignal = signal; dispose();
    dispose = renderGuideScreen(host, { guideService: service, route: { kind: 'id', value: 'NEW' } });
    finish(null); await wait(); finishOld(guide); await wait();
    check(oldReaderSignal.aborted && host.querySelector('#guide-title').textContent === 'Guide not found', 'late guide details cannot overwrite a different reader');
    dispose(); host.remove(); return checks;
  })()`);
  for (const message of checks) { console.log('PASS ' + message); }
}

module.exports = { checkGuides };
