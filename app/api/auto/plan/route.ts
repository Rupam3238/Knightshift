import { events, today } from "@/lib/auto";
import { allowedUser, database, qstash, signedBody, siteUrl } from "@/lib/push-server";
import { normalizeRoom } from "@/lib/room";

// Queues the rest of today's events. Called by the app on save, and by QStash every night.
export async function POST(request: Request) {
  const fromApp = request.headers.has("authorization");
  if (fromApp ? !(await allowedUser(request)) : (await signedBody(request)) === null) return new Response("Not allowed", { status: 401 });

  const client = qstash(), now = Date.now(), day = today(now);
  await client.schedules.create({ scheduleId: "knightshift-daily", destination: `${siteUrl()}/api/auto/plan`, cron: "CRON_TZ=Asia/Kolkata 5 0 * * *", body: "{}" });
  const { auto } = normalizeRoom((await database().ref("room").get()).val());
  if (!auto.on || auto.skip === day) return new Response("Automatic mode is off today");
  const upcoming = events(auto, day).filter((e) => e.at > now);
  await Promise.all(upcoming.map((e) => client.publishJSON({
    url: `${siteUrl()}/api/auto/run`, body: { ...e, rev: auto.rev }, notBefore: Math.ceil(e.at / 1000),
    deduplicationId: `${auto.rev}-${e.type}-${e.at}`, retries: 2,
  })));
  return new Response(`Saved. ${upcoming.length} reminders queued for today.`);
}
