const { contextBridge, ipcRenderer } = require('electron');

// Expose only the information the renderer needs, never raw Electron APIs.
contextBridge.exposeInMainWorld('desktop', {
  electronVersion: process.versions.electron,
  customers: {
    list: (query, requestId) => ipcRenderer.invoke('customers:list', query, requestId),
    get: (id, requestId) => ipcRenderer.invoke('customers:get', id, requestId),
    cancel: (requestId) => ipcRenderer.send('customers:cancel', requestId),
  },
  customerAgreements: {
    get: (customerId, requestId) => ipcRenderer.invoke('customer-agreements:get', customerId, requestId),
    cancel: (requestId) => ipcRenderer.send('customer-agreements:cancel', requestId),
  },
  agreementPdf: {
    open: (agreementId, requestId) => ipcRenderer.invoke('agreement-pdf:get', agreementId, requestId),
    cancel: (requestId) => ipcRenderer.send('agreement-pdf:cancel', requestId),
  },
  customerTickets: {
    get: (customerId, requestId) => ipcRenderer.invoke('customer-tickets:get', customerId, requestId),
    cancel: (requestId) => ipcRenderer.send('customer-tickets:cancel', requestId),
  },
  laptops: {
    list: (query, requestId) => ipcRenderer.invoke('laptops:list', query, requestId),
    get: (id, requestId) => ipcRenderer.invoke('laptops:get', id, requestId),
    cancel: (requestId) => ipcRenderer.send('laptops:cancel', requestId),
  },
  laptopTickets: {
    get: (deviceId, requestId) => ipcRenderer.invoke('laptop-tickets:get', deviceId, requestId),
    cancel: (requestId) => ipcRenderer.send('laptop-tickets:cancel', requestId),
  },
  tickets: {
    get: (ticketId, requestId) => ipcRenderer.invoke('tickets:get', ticketId, requestId),
    cancel: (requestId) => ipcRenderer.send('tickets:cancel', requestId),
  },
  guides: {
    list: (options, requestId) => ipcRenderer.invoke('guides:list', options, requestId),
    get: (options, requestId) => ipcRenderer.invoke('guides:get', options, requestId),
    byPath: (options, requestId) => ipcRenderer.invoke('guides:byPath', options, requestId),
    cancel: (requestId) => ipcRenderer.send('guides:cancel', requestId),
    openExternal: (url) => ipcRenderer.invoke('guides:openExternal', url),
  },
});
