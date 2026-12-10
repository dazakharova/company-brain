import { callBridge } from './bridge.js';

export function createGuidesService(bridge = window.desktop.guides, onDate = new Date().toISOString().slice(0, 10)) {
  return {
    list: ({ query = '', signal } = {}) => callBridge(bridge, 'list', { query: query.trim(), onDate }, signal),
    get: ({ guideId, signal }) => callBridge(bridge, 'get', { guideId, onDate }, signal),
    byPath: ({ sourcePath, signal }) => callBridge(bridge, 'byPath', { sourcePath, onDate }, signal),
    openExternal: (url) => bridge.openExternal(url),
  };
}
