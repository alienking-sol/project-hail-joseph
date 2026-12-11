const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('hj', {
  send: (ch, data) => ipcRenderer.send(ch, data),
  invoke: (ch, data) => ipcRenderer.invoke(ch, data),
  on: (ch, fn) => {
    const h = (_e, data) => fn(data);
    ipcRenderer.on(ch, h);
    return () => ipcRenderer.removeListener(ch, h);
  },
});
