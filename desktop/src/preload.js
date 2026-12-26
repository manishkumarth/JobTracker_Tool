const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("jobtrackr", {
  getConfig: () => ipcRenderer.invoke("config:get"),
  saveConfig: (config) => ipcRenderer.invoke("config:save", config),
  startAgent: () => ipcRenderer.invoke("agent:start"),
  stopAgent: () => ipcRenderer.invoke("agent:stop"),
  getStatus: () => ipcRenderer.invoke("agent:status"),
  getLogs: () => ipcRenderer.invoke("agent:logs"),
  openDashboard: () => ipcRenderer.invoke("app:open-dashboard"),
  openDataFolder: () => ipcRenderer.invoke("app:open-data-folder"),
  onLog: (callback) => {
    const listener = (_event, line) => callback(line);
    ipcRenderer.on("agent:log", listener);
    return () => ipcRenderer.removeListener("agent:log", listener);
  },
  onAgentExit: (callback) => {
    const listener = (_event, info) => callback(info);
    ipcRenderer.on("agent:exit", listener);
    return () => ipcRenderer.removeListener("agent:exit", listener);
  },
});
