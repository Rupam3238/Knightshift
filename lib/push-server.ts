import { Client, Receiver } from "@upstash/qstash";
import webpush, { type PushSubscription } from "web-push";
import { getAuth } from "firebase-admin/auth";
import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getDatabase } from "firebase-admin/database";

export function admin() {
  return getApps()[0] ?? initializeApp({
    credential: cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT!)),
    databaseURL: process.env.NEXT_PUBLIC_FIREBASE_DATABASE_URL,
  });
}
export const database = () => getDatabase(admin());

export const siteUrl = () => `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL ?? "darkknightshift.vercel.app"}`;
export const qstash = () => new Client({ token: process.env.QSTASH_TOKEN!, baseUrl: process.env.QSTASH_URL });

// True only for someone signed in whose email is on the list.
export async function allowedUser(request: Request) {
  try {
    const user = await getAuth(admin()).verifyIdToken(request.headers.get("authorization")?.replace("Bearer ", "") ?? "");
    if (!user.email_verified || !user.email) return false;
    return (await database().ref(`allowed/${user.email.replace(/\./g, ",")}`).get()).val() === true;
  } catch {
    return false;
  }
}

export async function signedBody(request: Request) {
  const body = await request.text();
  const receiver = new Receiver({ currentSigningKey: process.env.QSTASH_CURRENT_SIGNING_KEY!, nextSigningKey: process.env.QSTASH_NEXT_SIGNING_KEY! });
  const ok = await receiver.verify({ signature: request.headers.get("upstash-signature") ?? "", body }).catch(() => false);
  return ok ? body : null;
}

// True only for the first caller with this value, so nothing is scheduled or sent twice.
export async function claim(key: string, value: number | string) {
  const result = await database().ref(`pushState/${key}`).transaction((old) => (old === value ? undefined : value));
  return result.committed;
}

// Ask QStash to call /api/push/send when the countdown ends.
export async function schedule(end: number) {
  if (!(await claim("scheduled", end))) return;
  try {
    await qstash().publishJSON({ url: `${siteUrl()}/api/push/send`, body: { end }, notBefore: Math.ceil(end / 1000), retries: 2 });
  } catch (error) {
    await database().ref("pushState/scheduled").set(null);
    throw error;
  }
}

export async function sendPush(text: string, skip: Record<string, boolean> = {}) {
  webpush.setVapidDetails(siteUrl(), process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY!, process.env.VAPID_PRIVATE_KEY!);
  const users = ((await database().ref("push").get()).val() ?? {}) as Record<string, Record<string, PushSubscription>>;
  const message = JSON.stringify({ body: text });
  await Promise.all(Object.entries(users).filter(([uid]) => !skip[uid]).flatMap(([uid, devices]) =>
    Object.entries(devices).map(([key, device]) =>
      webpush.sendNotification(device, message, { urgency: "high", TTL: 600 }).catch(async (error) => {
        // The browser dropped this subscription.
        if (error.statusCode === 404 || error.statusCode === 410) await database().ref(`push/${uid}/${key}`).remove();
        else console.error("Push failed", error.statusCode);
      }))));
}
