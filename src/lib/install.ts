// Installing TradeLantern as an app: the service worker, and the browser's install offer for Settings.
import { useSyncExternalStore } from 'react';

interface InstallOffer extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let offer: InstallOffer | null = null;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());

// The browser makes its offer once, soon after the page loads, so this listens from the start.
addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  offer = e as InstallOffer;
  changed();
});
addEventListener('appinstalled', () => {
  offer = null;
  changed();
});

/** Browsers allow service workers, and so installing, only on https addresses and localhost. */
export function registerServiceWorker() {
  if (import.meta.env.PROD && 'serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
}

export function useInstallOffer(): InstallOffer | null {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => offer
  );
}

export async function install() {
  if (!offer) return;
  await offer.prompt();
  await offer.userChoice;
  offer = null;
  changed();
}

export const isInstalled = () => matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
