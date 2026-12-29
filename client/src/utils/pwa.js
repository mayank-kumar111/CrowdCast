// Registration never occurs in Vite development or an insecure context.
export async function registerOfflineWorker({ production, browser = globalThis } = {}) {
  if (!production || !browser.isSecureContext || !browser.navigator?.serviceWorker) return false;
  try {
    await browser.navigator.serviceWorker.register('/sw.js', { scope: '/' });
    return true;
  } catch {
    // The normal online app must remain usable when installation is blocked.
    return false;
  }
}
