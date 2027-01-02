import { getAuth } from "firebase-admin/auth";
import webpush from "web-push";
import { admin, allowedUser, database, qstash, signedBody, siteUrl } from "@/lib/push-server";

// Sends one test notification to one device, now or after a delay.
export async function POST(request: Request) {
  let target: { uid: string; key: string; delay?: number };
  if (request.headers.has("upstash-signature")) {
    const body = await signedBody(request);
    if (body === null) return new Response("Bad signature", { status: 401 });
    target = JSON.parse(body);
  } else {
    if (!(await allowedUser(request))) return new Response("Not on the allowed list", { status: 403 });
    const token = request.headers.get("authorization")!.replace("Bearer ", "");
    const { key, delay } = await request.json();
    target = { uid: (await getAuth(admin()).verifyIdToken(token)).uid, key: String(key), delay: Number(delay) };
    if (target.delay) {
      await qstash().publishJSON({ url: `${siteUrl()}/api/push/test`, body: { uid: target.uid, key: target.key }, delay: 30 });
      return new Response("Queued, arrives in about 30 seconds");
    }
  }
  const device = (await database().ref(`push/${target.uid}/${target.key}`).get()).val();
  if (!device) return new Response("This device is not in the database", { status: 404 });
  webpush.setVapidDetails(siteUrl(), process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY!, process.env.VAPID_PRIVATE_KEY!);
  try {
    const result = await webpush.sendNotification(device, JSON.stringify({ body: "Test push" }), { urgency: "high", TTL: 600 });
    return new Response(`Push service accepted it (${result.statusCode})`);
  } catch (error) {
    const { statusCode, body } = error as { statusCode?: number; body?: string };
    console.error("Test push failed", statusCode, body);
    return new Response(`Push service refused it (${statusCode}) ${body ?? ""}`, { status: 502 });
  }
}
