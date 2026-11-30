'use strict';

const { contextBridge, ipcRenderer } = require('electron');

// The renderer gets a narrow, fixed API. The API key and the network request stay
// in the main process.
contextBridge.exposeInMainWorld('aiChat', {
  getStatus: () => ipcRenderer.invoke('ai-chat:status'),
  send: (request) => ipcRenderer.send('ai-chat:start', request),
  abort: (id) => ipcRenderer.send('ai-chat:abort', id),
  draw: (request) => ipcRenderer.invoke('ai-chat:draw', request),
  close: () => ipcRenderer.send('ai-chat:close'),
  openExternal: (url) => ipcRenderer.send('ai-chat:open-external', url),
  onFocus: (callback) => {
    if (typeof callback !== 'function') {
      return () => {};
    }
    const listener = () => callback();
    ipcRenderer.on('ai-chat:focus', listener);
    return () => ipcRenderer.removeListener('ai-chat:focus', listener);
  },
  onEvent: (callback) => {
    if (typeof callback !== 'function') {
      return () => {};
    }
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('ai-chat:event', listener);
    return () => ipcRenderer.removeListener('ai-chat:event', listener);
  },
});
