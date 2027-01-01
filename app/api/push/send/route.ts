import { claim, database, schedule, sendPush, signedBody } from "@/lib/push-server";
import { normalizeRoom, settle, type Room } from "@/lib/room";

export async function POST(request: Request) {
  const body = await signedBody(request);
  if (body === null) return new Response("Bad signature", { status: 401 });

  const { end } = JSON.parse(body) as { end: number };
  const db = database();
  // Finish the timer even if every device is asleep. A null first guess is retried with real data.
  const result = await db.ref("room").transaction((stored: Room | null) => {
    if (!stored) return stored;
    const room = normalizeRoom(stored);
    return settle(room, Date.now()) ? room : stored;
  });
  const room = normalizeRoom(result.snapshot.val());
  // Paused, reset or skipped timers never reach done.at === end.
  if (room.done?.at !== end) return new Response("Nothing to announce");
  if (room.status === "running" && !room.stopwatch && room.endTime) await schedule(room.endTime);
  if (!(await claim("sent", end))) return new Response("Already sent");

  await sendPush(`${room.done.name} finished`);
  return new Response("sent");
}
