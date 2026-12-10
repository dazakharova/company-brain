export function guideRoute(kind, value, heading = '') {
  return `#guides/${kind}/${encodeURIComponent(value)}${heading ? `?heading=${encodeURIComponent(heading)}` : ''}`;
}

export function parseGuideRoute(hash) {
  try {
    const match = /^#guides\/(id|path)\/([^?]+)(?:\?(.*))?$/.exec(hash);
    if (!match) { return null; }
    const value = decodeURIComponent(match[2]);
    if (!value.length || [...value].length > (match[1] === 'id' ? 64 : 512)) { return null; }
    return { kind: match[1], value, heading: new URLSearchParams(match[3]).get('heading') || '' };
  } catch { return null; }
}

// Resolve decoded guide paths before normalization, including encoded ../ segments.
export function resolveGuideLink(href, sourcePath) {
  try {
    const hasControls = (value) => Array.from(value).some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127);
    if (!href || hasControls(href) || /[\s\\]/u.test(href) || href.startsWith('//')) { return { kind: 'unsupported' }; }
    if (/^[a-z][a-z\d+.-]*:/i.test(href)) {
      const url = new URL(href);
      const supported = (['http:', 'https:'].includes(url.protocol) && !!url.hostname && !url.username && !url.password)
        || (url.protocol === 'mailto:' && !!url.pathname && !/%0[ad]/i.test(href));
      return supported ? { kind: 'external', url: href } : { kind: 'unsupported' };
    }
    const [withoutHeading, ...fragments] = href.split('#');
    const heading = decodeURIComponent(fragments.join('#'));
    if (!withoutHeading) { return { kind: 'heading', heading }; }
    const path = decodeURIComponent(withoutHeading.split('?')[0]);
    if (!path || path.startsWith('/') || hasControls(path) || path.includes('\\')) { return { kind: 'unsupported' }; }
    const segments = sourcePath.split('/').slice(0, -1);
    for (const segment of path.split('/')) {
      if (segment === '..') {
        if (!segments.length) { return { kind: 'unsupported' }; }
        segments.pop();
      } else if (segment && segment !== '.') { segments.push(segment); }
    }
    return { kind: 'guide', sourcePath: segments.join('/'), heading };
  } catch { return { kind: 'unsupported' }; }
}
