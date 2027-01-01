// One database key per browser, derived from its push address.
export const deviceKey = (endpoint: string) => endpoint.replace(/[.#$[\]/]/g, "_").slice(-200);

export async function subscribe() {
  const key = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  if (!key || !("serviceWorker" in navigator) || !("PushManager" in window)) return null;
  const registration = await navigator.serviceWorker.ready;
  return (await registration.pushManager.getSubscription())
    ?? registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
}
