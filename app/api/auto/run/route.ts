import { today, type Event } from "@/lib/auto";
import { claim, database, sendPush, signedBody } from "@/lib/push-server";
import { normalizeRoom, runAuto, settle, type Room } from "@/lib/room";

export async function POST(request: Request) {
  const body = await signedBody(request);
  if (body === null) return new Response("Bad signature", { status: 401 });
  const event = JSON.parse(body) as Event & { rev: number };
  const now = Date.now();
  let stale = false;
  const result = await database().ref("room").transaction((stored: Room | null) => {
    if (!stored) return stored;
    const room = normalizeRoom(stored);
    // Ignore events from an old timetable, a skipped day, or ones that arrive very late.
    stale = !room.auto.on || room.auto.rev !== event.rev || room.auto.skip === today(event.at) || now - event.at > 600000;
    if (stale) return stored;
    // An optional session nobody joined ends quietly.
    if (event.optional && room.done?.at !== event.end && !room.call?.started) stale = true;
    if (stale) return stored;
    const text = room.auto.messages;
    if (event.type === "warn") room.notice = { at: event.at, text: text.warn };
    if ((event.type === "go" || event.type === "optional") && room.call?.at !== event.at) {
      room.call = { at: event.at, end: event.end, started: false, optional: event.type === "optional" };
      // Stop everything: whatever is running gives way to the call.
      Object.assign(room, { status: "idle", endTime: null, startTime: null });
    }
    if (event.type === "rest" && room.done?.at !== event.end) {
      room.call = null;
      room.notice = { at: event.at, text: event.after ? `${text.stretch} ${text.rest}` : text.rest };
      runAuto(room, "Break", "break", event.end, now);
    }
    settle(room, now);
    if (event.type === "stretch") {
      room.call = null;
      room.notice = { at: event.at, text: text.stretch };
    }
    return room;
  });
  const room = normalizeRoom(result.snapshot.val());
  if (stale || !(await claim(`auto/${event.type}`, `${event.rev}-${event.at}`))) return new Response("Skipped");
  const text = room.auto.messages;
  const message = event.after ? `${text.stretch} ${text.rest}` : text[event.type];
  // Reminders go only to people who haven't pressed "We are ready".
  await sendPush(message, event.type === "nag" ? room.call?.ready : undefined);
  return new Response("sent");
}
