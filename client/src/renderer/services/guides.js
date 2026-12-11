import { callBridge } from './bridge.js';

export function createGuidesService(bridge = window.desktop.guides, selectedDate = new Date().toISOString().slice(0, 10)) {
  return {
    list: ({ query = '', onDate = selectedDate, signal } = {}) => callBridge(bridge, 'list', { query: query.trim(), onDate }, signal),
    get: ({ guideId, onDate = selectedDate, signal }) => callBridge(bridge, 'get', { guideId, onDate }, signal),
    byPath: ({ sourcePath, onDate = selectedDate, signal }) => callBridge(bridge, 'byPath', { sourcePath, onDate }, signal),
    openExternal: (url) => bridge.openExternal(url),
  };
}
