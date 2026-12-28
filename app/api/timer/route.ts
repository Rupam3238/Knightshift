import { Redis } from "@upstash/redis";
import { NextResponse } from "next/server";
import { DEFAULT_ROOM_STATE, isRoomState, normalizeRoomState, type RoomState } from "@/lib/room";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ROOM_KEY = "room:state";

type RoomGlobal = typeof globalThis & { __betterPomoDevRoom?: RoomState };
const roomGlobal = globalThis as RoomGlobal;

function getRedis() {
  const url =
    process.env.UPSTASH_REDIS_REST_URL ??
    process.env.KNIGHTSHIFT_KV_REST_API_URL ??
    process.env.KV_REST_API_URL;
  const token =
    process.env.UPSTASH_REDIS_REST_TOKEN ??
    process.env.KNIGHTSHIFT_KV_REST_API_TOKEN ??
    process.env.KV_REST_API_TOKEN;
  if (!url || !token) {
    if (process.env.NODE_ENV === "development") return null;
    throw new Error(
      "Upstash Redis is not configured. Set UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN, or connect the Vercel Upstash integration.",
    );
  }
  return new Redis({ url, token });
}

export async function GET() {
  try {
    const redis = getRedis();
    if (!redis) {
      roomGlobal.__betterPomoDevRoom =
        normalizeRoomState(roomGlobal.__betterPomoDevRoom) ?? structuredClone(DEFAULT_ROOM_STATE);
      return NextResponse.json(roomGlobal.__betterPomoDevRoom, { headers: { "Cache-Control": "no-store" } });
    }

    const existing = await redis.get<unknown>(ROOM_KEY);
    if (existing !== null) {
      const room = normalizeRoomState(existing);
      if (!room) {
        return NextResponse.json({ error: "Stored room state is invalid." }, { status: 500 });
      }
      if (!isRoomState(existing)) await redis.set(ROOM_KEY, room);
      return NextResponse.json(room, { headers: { "Cache-Control": "no-store" } });
    }

    await redis.set(ROOM_KEY, DEFAULT_ROOM_STATE, { nx: true });
    const initialized = await redis.get<unknown>(ROOM_KEY);
    if (!isRoomState(initialized)) {
      return NextResponse.json({ error: "Could not initialize room state." }, { status: 500 });
    }
    return NextResponse.json(initialized, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("GET /api/timer failed:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not load the shared timer." },
      { status: 503 },
    );
  }
}

export async function POST(request: Request) {
  let state: unknown;
  try {
    state = await request.json();
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 });
  }
  if (!isRoomState(state)) {
    return NextResponse.json({ error: "Request body is not a valid room state." }, { status: 400 });
  }

  try {
    const redis = getRedis();
    if (!redis) {
      roomGlobal.__betterPomoDevRoom = structuredClone(state);
      return NextResponse.json(state, { headers: { "Cache-Control": "no-store" } });
    }

    await redis.set<RoomState>(ROOM_KEY, state);
    return NextResponse.json(state, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("POST /api/timer failed:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not save the shared timer." },
      { status: 503 },
    );
  }
}
