import type { Bridge } from "@shared/ipc";

declare global {
  interface Window {
    deadbolt: Bridge;
  }
}

export {};
