import { useSyncExternalStore } from 'react';

/** Chrome/Edge/Android event that lets the app show its own "Install" button. Not in the DOM typings. */
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

// The browser fires `beforeinstallprompt` once, often before React has rendered, so it is caught
// here at module load (this file is imported from main.tsx) and kept until the admin uses it.
let deferred: BeforeInstallPromptEvent | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // keep the event for our own button
    deferred = e as BeforeInstallPromptEvent;
    notify();
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
    notify();
  });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * `canInstall` is true when the browser offers installation and the app is not installed yet.
 * Safari/iOS never fires the event: there the admin uses Share → "Add to Home Screen".
 */
export function useInstallPrompt() {
  const canInstall = useSyncExternalStore(subscribe, () => deferred !== null, () => false);

  const install = async () => {
    const event = deferred;
    if (!event) return;
    deferred = null; // the prompt can only be shown once
    notify();
    await event.prompt();
    await event.userChoice;
  };

  return { canInstall, install };
}
