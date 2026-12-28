import { createHash } from "crypto";
import { Redis } from "@upstash/redis";
import { NextResponse } from "next/server";
import { apply, initialRoom, normalizeRoom, settle, type Action, type Room } from "@/lib/room";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Profile = { name: string; pic: string };
const g = globalThis as typeof globalThis & { room?: Room; profiles?: Record<string, Profile> };

// Also matches prefixed names such as KNIGHTSHIFT_KV_REST_API_URL.
const env = (name: string) => process.env[name] ?? Object.entries(process.env).find(([key]) => key.endsWith(`_${name}`))?.[1];

function db() {
  const url = env("UPSTASH_REDIS_REST_URL") ?? env("KV_REST_API_URL");
  const token = env("UPSTASH_REDIS_REST_TOKEN") ?? env("KV_REST_API_TOKEN");
  if (url && token) return new Redis({ url, token });
  if (process.env.NODE_ENV === "development") return null;
  throw new Error("Upstash Redis is not connected. Add it in Vercel, then redeploy.");
}

// The account is the IP address, stored only as a hash.
const ipKey = (req: Request) =>
  createHash("sha256").update(req.headers.get("x-forwarded-for")?.split(",")[0].trim() ?? "local").digest("hex").slice(0, 16);

const reply = (room: Room, profiles: Record<string, Profile> | null, you: string) =>
  NextResponse.json({ room, profiles: profiles ?? {}, you, now: Date.now() }, { headers: { "Cache-Control": "no-store" } });

async function handle(req: Request, action?: Action & { pic?: string }) {
  try {
    const redis = db();
    const you = ipKey(req);
    g.profiles ??= {};

    // Fast path for polling: one round trip and no lock unless something has to change.
    if (!action) {
      const [stored, profiles] = redis
        ? await redis.pipeline().get("room:state").hgetall("room:profiles").exec<[Room | null, Record<string, Profile> | null]>()
        : [g.room, g.profiles];
      if (stored?.v === 3) {
        const room = normalizeRoom(stored);
        const needsMigration = room.longEvery !== stored.longEvery || room.longSeconds !== stored.longSeconds;
        if (!needsMigration && !settle(structuredClone(room), Date.now())) {
          return reply(room, profiles ?? null, you);
        }
      }
    }

    let locked = false;
    for (let i = 0; redis && !locked && i < 40; i++) {
      locked = !!(await redis.set("room:lock", 1, { nx: true, px: 3000 }));
      if (!locked) await new Promise((done) => setTimeout(done, 50));
    }
    if (redis && !locked) throw new Error("Room is busy, try again.");
    try {
      const stored = redis ? await redis.get<Room>("room:state") : g.room;
      const room = stored?.v === 3 ? normalizeRoom(stored) : initialRoom();
      const now = Date.now();
      settle(room, now);
      if (action) {
        action.client = you;
        if (action.op === "profile") {
          const name = (action.text ?? "").trim().slice(0, 24);
          const pic = typeof action.pic === "string" && action.pic.startsWith("data:image/jpeg;base64,") && action.pic.length < 30000 ? action.pic : "";
          if (name) {
            if (redis) await redis.hset("room:profiles", { [you]: { name, pic } });
            else g.profiles[you] = { name, pic };
            action.who = name;
          }
        }
        apply(room, action, now);
      }
      if (redis) await redis.set("room:state", room); else g.room = room;
      return reply(room, redis ? await redis.hgetall<Record<string, Profile>>("room:profiles") : g.profiles, you);
    } finally {
      if (redis) await redis.del("room:lock");
    }
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: e instanceof Error ? e.message : "Server error" }, { status: 503 });
  }
}
export const GET = (req: Request) => handle(req);

export async function POST(req: Request) {
  const action = (await req.json().catch(() => null)) as Action | null;
  if (!action || typeof action.op !== "string" || [action.who, action.text, action.client].some((v) => v != null && typeof v !== "string"))
    return NextResponse.json({ error: "Invalid action" }, { status: 400 });
  return handle(req, action);
}
