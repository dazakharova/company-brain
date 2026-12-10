const { contextBridge, ipcRenderer } = require('electron');

// Expose only the information the renderer needs, never raw Electron APIs.
contextBridge.exposeInMainWorld('desktop', {
  electronVersion: process.versions.electron,
  customers: {
    list: (query, requestId) => ipcRenderer.invoke('customers:list', query, requestId),
    get: (id, requestId) => ipcRenderer.invoke('customers:get', id, requestId),
    cancel: (requestId) => ipcRenderer.send('customers:cancel', requestId),
  },
  laptops: {
    list: (query, requestId) => ipcRenderer.invoke('laptops:list', query, requestId),
    get: (id, requestId) => ipcRenderer.invoke('laptops:get', id, requestId),
    cancel: (requestId) => ipcRenderer.send('laptops:cancel', requestId),
  },
  guides: {
    list: (options, requestId) => ipcRenderer.invoke('guides:list', options, requestId),
    get: (options, requestId) => ipcRenderer.invoke('guides:get', options, requestId),
    byPath: (options, requestId) => ipcRenderer.invoke('guides:byPath', options, requestId),
    cancel: (requestId) => ipcRenderer.send('guides:cancel', requestId),
    openExternal: (url) => ipcRenderer.invoke('guides:openExternal', url),
  },
});
