import { useEffect, useState, useSyncExternalStore } from 'react';

function subscribe(callback) {
  window.addEventListener('online', callback);
  window.addEventListener('offline', callback);
  return () => {
    window.removeEventListener('online', callback);
    window.removeEventListener('offline', callback);
  };
}

function onlineSnapshot() { return navigator.onLine !== false; }
function useOnlineHint() {
  return useSyncExternalStore(subscribe, onlineSnapshot, () => true);
}

export default function PwaStatus() {
  const online = useOnlineHint();
  const [installEvent, setInstallEvent] = useState(null);
  useEffect(() => {
    if (!import.meta.env.PROD) return undefined;
    const onPrompt = (event) => { event.preventDefault(); setInstallEvent(event); };
    const onInstalled = () => setInstallEvent(null);
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  async function install() {
    const event = installEvent;
    setInstallEvent(null);
    try { await event.prompt(); } catch { /* Browser may decline the prompt. */ }
  }

  return (!online || installEvent) && (
    <aside className="pwa-status" aria-label="App connectivity and installation">
      {!online && <p role="status">You appear offline. Displayed data may be stale. Booking and staff actions need a live connection.</p>}
      {online && installEvent && <button className="btn btn--secondary" type="button" onClick={install}>Install VenueDrishti</button>}
    </aside>
  );
}
