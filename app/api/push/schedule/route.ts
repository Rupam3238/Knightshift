import { allowedUser, database, schedule } from "@/lib/push-server";
import { normalizeRoom } from "@/lib/room";

export async function POST(request: Request) {
  if (!(await allowedUser(request))) return new Response("Not allowed", { status: 403 });
  const db = database();
  // The end time is read from the database, never taken from the request.
  const room = normalizeRoom((await db.ref("room").get()).val());
  if (room.status === "running" && room.activeId !== "auto" && !room.stopwatch && room.endTime && room.endTime > Date.now()) await schedule(room.endTime);
  return new Response("ok");
}
