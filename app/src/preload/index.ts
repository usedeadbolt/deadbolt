import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import { CHANNELS, EVENTS, type Bridge } from "../shared/ipc";

// The only door between the screen and the back half. It forwards listed channel names and nothing else, and
// never hands the screen ipcRenderer itself.
const allowed = new Set<string>(CHANNELS);
const events = new Set<string>(EVENTS);

const bridge: Bridge = {
  invoke: (channel, ...req) => {
    if (!allowed.has(channel)) return Promise.reject(new Error(`Blocked channel: ${channel}`));
    return ipcRenderer.invoke(channel, ...req);
  },
  on: (event, fn) => {
    if (!events.has(event)) throw new Error(`Blocked event: ${event}`);
    const handler = (_e: IpcRendererEvent, data: unknown) => fn(data as never);
    ipcRenderer.on(event, handler);
    return () => ipcRenderer.removeListener(event, handler);
  },
};

contextBridge.exposeInMainWorld("deadbolt", bridge);
