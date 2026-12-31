import { ipcMain, type IpcMainInvokeEvent, type WebContents } from "electron";
import type { Channel, EventName, Events, Req, Res } from "../shared/ipc";

// Typed handlers for the listed channels. Every call is checked to come from our own window and page before it runs.
let trusted: (sender: WebContents, url: string) => boolean = () => false;
export function trustSender(fn: typeof trusted) {
  trusted = fn;
}

export function handle<C extends Channel>(channel: C, fn: (req: Req<C>, e: IpcMainInvokeEvent) => Promise<Res<C>> | Res<C>) {
  ipcMain.handle(channel, async (e, req) => {
    const url = e.senderFrame?.url ?? "";
    if (!trusted(e.sender, url)) throw new Error("Blocked: request did not come from the Deadbolt window");
    return fn(req as Req<C>, e);
  });
}

export function send<E extends EventName>(to: WebContents | null | undefined, event: E, data: Events[E]) {
  if (to && !to.isDestroyed()) to.send(event, data);
}
