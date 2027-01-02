import { defaultAuto, type Auto, type Call } from "./auto.ts";

export type Kind = "focus" | "break";
export type Timer = { id: string; name: string; seconds: number; kind: Kind };
export type Entry = { id: string; who: string; text: string; chat?: boolean; by?: string };
export type Todo = { id: string; text: string; completed: boolean };
export type Room = {
  v: 3;
  rounds: number; // finished focus sessions
  longEvery: number; // 0 turns long breaks off
  longSeconds: number;
  longId: string;
  pick: Kind; // which cards the idle screen offers
  status: "idle" | "running" | "paused";
  stopwatch: boolean; // Running Timer mode: counts up
  activeId: string;
  endTime: number | null;
  startTime: number | null;
  seconds: number; // remaining (countdown) or elapsed (stopwatch) when not running
  timers: Timer[];
  breakId: string;
  focusId: string;
  autoBreak: boolean;
  autoFocus: boolean;
  notes: string;
  auto: Auto;
  call: Call | null; // a work block waiting for, or started by, "We are ready"
  autoTimer: Timer | null;
  notice: { at: number; text: string } | null;
  notesAt: number; // when the current notes were started
  todos: Todo[];
  log: Entry[];
  live: string;
  done: { at: number; name: string } | null;
};
export type Action = { auto?: Auto; present?: string[]; op: string; who?: string; client?: string; id?: string; text?: string; value?: number; flag?: boolean; kind?: Kind };

export const LONG_BREAK_ID = "long-break";
const timer = (id: string, name: string, min: number, kind: Kind): Timer => ({ id, name, seconds: min * 60, kind });
export const initialRoom = (): Room => ({
  v: 3, rounds: 0, longEvery: 2, longSeconds: 15 * 60, longId: "b15", pick: "focus", status: "idle", stopwatch: false, activeId: "w55", endTime: null, startTime: null, seconds: 3300,
  timers: [timer("med", "Meditation", 5, "focus"), timer("w55", "Work", 55, "focus"), timer("w90", "Work", 90, "focus"),
    timer("b5", "Break", 5, "break"), timer("b10", "Break", 10, "break"), timer("b15", "Break", 15, "break")],
  breakId: "b5", focusId: "w55", autoBreak: true, autoFocus: false, auto: defaultAuto, call: null, autoTimer: null, notice: null, notes: "", notesAt: 0, todos: [], log: [], live: "", done: null,
});

export function normalizeRoom(value: Room | null): Room {
  if (!value || value.v !== 3 || !Array.isArray(value.timers)) return initialRoom();
  const legacyLongTimer = value.timers.find((item) => item.id === value.longId && item.kind === "break");
  const longSeconds =
    Number.isInteger(value.longSeconds) && value.longSeconds >= 60 && value.longSeconds <= 86400
      ? value.longSeconds
      : legacyLongTimer?.seconds ?? 15 * 60;
  const longEvery =
    Number.isInteger(value.longEvery) && value.longEvery >= 0 && value.longEvery <= 100
      ? value.longEvery
      : 2;
  // Firebase does not store null or empty values, so put them back.
  const { people, ...saved } = value as Room & { people?: unknown };
  return { ...saved, auto: { ...defaultAuto, ...value.auto, messages: { ...defaultAuto.messages, ...value.auto?.messages }, blocks: value.auto?.blocks ?? (value.auto ? [] : defaultAuto.blocks) }, call: value.call ?? null, autoTimer: value.autoTimer ?? null, notice: value.notice ?? null, longSeconds, longEvery, endTime: value.endTime ?? null, startTime: value.startTime ?? null, done: value.done ?? null, live: value.live ?? "", notes: value.notes ?? "", notesAt: value.notesAt ?? 0, todos: value.todos ?? [], log: value.log ?? [] };
}

export const longBreakTimer = (r: Room): Timer => ({
  id: LONG_BREAK_ID,
  name: "Long break",
  seconds: r.longSeconds,
  kind: "break",
});

const uid = () => Math.random().toString(36).slice(2, 10);
const log = (r: Room, who: string, text: string, chat = false, by = "") => {
  r.log = [...r.log, { id: uid(), who, text, chat, by }].slice(-80);
};
export const activeTimer = (r: Room): Timer =>
  (r.activeId === "auto" ? r.autoTimer ?? undefined : undefined) ??
  r.timers.find((t) => t.id === r.activeId) ??
  (r.activeId === LONG_BREAK_ID ? longBreakTimer(r) : undefined) ??
  r.timers[0];

function start(r: Room, t: Timer, now: number) {
  Object.assign(r, { activeId: t.id, pick: "focus", stopwatch: false, status: "running", seconds: t.seconds, endTime: now + t.seconds * 1000 });
  if (t.kind === "focus") r.focusId = t.id;
}

// Sessions shorter than 10 minutes (meditation) do not count towards a long break.
export const nextBreak = (r: Room, t: Timer) =>
  t.seconds >= 600 && r.longEvery && r.rounds && r.rounds % r.longEvery === 0
    ? LONG_BREAK_ID
    : r.breakId;

// Moves a finished countdown on to its next step. Returns true if the room changed.
// Automatic blocks end at a fixed clock time, so starting late means a shorter block.
export function runAuto(r: Room, name: string, kind: "focus" | "break", end: number, now: number) {
  r.autoTimer = { id: "auto", name, kind, seconds: Math.ceil((end - now) / 1000) };
  Object.assign(r, { activeId: "auto", status: "running", stopwatch: false, seconds: Math.ceil((end - now) / 1000), endTime: end, startTime: null });
}

function startCall(r: Room, now: number) {
  if (!r.call || r.call.started || now >= r.call.end) return false;
  r.call.started = true;
  runAuto(r, "Work", "focus", r.call.end, now);
  return true;
}

export function settle(r: Room, now: number) {
  // Start anyway three minutes after the call.
  if (r.call && !r.call.started && !r.call.optional && now >= r.call.at + 180000 && startCall(r, now)) return true;
  if (r.status === "running" && r.activeId === "auto" && r.endTime) {
    // Pausing can't push a work block past its fixed end.
    const stop = r.autoTimer?.kind === "focus" && r.call ? Math.min(r.endTime, r.call.end) : r.endTime;
    if (now >= stop) {
      Object.assign(r, { status: "idle", done: { at: stop, name: r.autoTimer?.name ?? "Block" }, endTime: null, seconds: 0 });
      return true;
    }
  }
  if (r.status !== "running" || r.stopwatch || !r.endTime || r.endTime > now) return false;
  const t = activeTimer(r);
  const end = r.endTime;
  r.done = { at: end, name: t.name };
  log(r, "", `${t.name} finished`);
  Object.assign(r, { status: "idle", endTime: null, seconds: t.seconds });
  const auto = t.kind === "focus" ? r.autoBreak : r.autoFocus;
  if (t.kind === "focus" && t.seconds >= 600) r.rounds++;
  r.pick = t.kind === "focus" ? "break" : "focus";
  const nextId = t.kind === "focus" ? nextBreak(r, t) : r.focusId;
  const next = nextId === LONG_BREAK_ID ? longBreakTimer(r) : r.timers.find((x) => x.id === nextId);
  // Only chain if the room was checked soon after the end, not hours later.
  if (auto && next && now - end < 90_000) start(r, next, now);
  return true;
}

export function apply(r: Room, a: Action, now: number) {
  const who = (a.who ?? "").slice(0, 24) || "someone";
  const text = (a.text ?? "").slice(0, 500);
  const t = r.timers.find((x) => x.id === a.id) ?? (a.id === LONG_BREAK_ID ? longBreakTimer(r) : undefined);
  switch (a.op) {
    case "start": if (t) { start(r, t, now); log(r, who, `started ${t.name}`); } break;
    case "pause":
      if (r.status !== "running") break;
      r.seconds = r.stopwatch ? r.seconds + Math.floor((now - r.startTime!) / 1000) : Math.max(0, Math.ceil((r.endTime! - now) / 1000));
      Object.assign(r, { status: "paused", endTime: null, startTime: null });
      log(r, who, "paused");
      break;
    case "resume":
      if (r.status === "running") break;
      r.status = "running";
      if (r.stopwatch) r.startTime = now; else r.endTime = now + r.seconds * 1000;
      log(r, who, "resumed");
      break;
    case "reset":
      Object.assign(r, { status: "idle", pick: "focus", endTime: null, startTime: null, seconds: r.stopwatch ? 0 : activeTimer(r).seconds });
      log(r, who, "reset the timer");
      break;
    case "skip": {
      const next = r.timers.find((x) => x.id === (activeTimer(r).kind === "focus" ? r.breakId : r.focusId));
      if (next) { start(r, next, now); log(r, who, `skipped to ${next.name}`); }
      break;
    }
    case "stopwatch": Object.assign(r, { stopwatch: !!a.flag, status: "idle", endTime: null, startTime: null, seconds: a.flag ? 0 : activeTimer(r).seconds }); break;
    case "addTimer": {
      const min = Math.round(a.value ?? 0);
      if (min >= 1 && min <= 1440 && r.timers.length < 20) r.timers.push(timer(uid(), text || (a.kind === "break" ? "Break" : "Work"), min, a.kind === "break" ? "break" : "focus"));
      break;
    }
    case "removeTimer":
      if (t && t.id !== r.activeId && r.timers.filter((x) => x.kind === t.kind).length > 1) {
        r.timers = r.timers.filter((x) => x !== t);
        const other = r.timers.find((x) => x.kind === t.kind)!.id;
        if (r.longId === t.id) r.longId = other;
        if (r.breakId === t.id) r.breakId = other;
        if (r.focusId === t.id) r.focusId = other;
      }
      break;
    case "select": if (t) { if (t.kind === "break") r.breakId = t.id; else r.focusId = t.id; } break;
    case "editTimer": {
      const min = Math.round(a.value ?? 0);
      if (t && min >= 1 && min <= 1440) Object.assign(t, { name: text.slice(0, 40) || t.name, seconds: min * 60 });
      break;
    }
    case "setLong": if (t?.kind === "break") r.longId = t.id; break;
    case "longEvery":
      if (Number.isFinite(a.value)) r.longEvery = Math.min(100, Math.max(0, Math.round(a.value!)));
      break;
    case "longSeconds":
      if (Number.isFinite(a.value)) r.longSeconds = Math.min(86400, Math.max(60, Math.round(a.value!)));
      break;
    case "newCycle": r.rounds = 0; break;
    case "autoBreak": r.autoBreak = !!a.flag; break;
    case "autoFocus": r.autoFocus = !!a.flag; break;
    case "ready":
      if (r.call && a.client && now < r.call.end) {
        const ready: Record<string, boolean> = { ...r.call.ready, [a.client]: true };
        r.call.ready = ready;
        if (r.call.optional || (a.present ?? []).every((id) => ready[id])) startCall(r, now);
      }
      break;
    case "auto":
      if (a.auto) {
        r.auto = { ...a.auto, rev: now };
        if (!r.auto.on || r.auto.skip) r.call = null;
      }
      break;
    case "notes":
      r.notes = (a.text ?? "").slice(0, 20000);
      r.notesAt = r.notes ? r.notesAt || now : 0;
      break;
    case "addTodo": if (text && r.todos.length < 200) r.todos.push({ id: uid(), text, completed: false }); break;
    case "toggleTodo": r.todos = r.todos.map((x) => (x.id === a.id ? { ...x, completed: !x.completed } : x)); break;
    case "removeTodo": r.todos = r.todos.filter((x) => x.id !== a.id); break;
    case "chat": if (text) log(r, who, text, true, a.client); break;
    case "live": r.live = text; break;
    case "join": log(r, who, "joined the session"); break;
  }
}

const DAY = 24 * 60 * 60 * 1000;
// Notes are wiped 24 hours after they were started. Returns true if the room changed.
export function expireNotes(r: Room, now: number) {
  if (!r.notes) return false;
  if (!r.notesAt) r.notesAt = now; // saved before notes had a timestamp
  else if (now - r.notesAt >= DAY) Object.assign(r, { notes: "", notesAt: 0 });
  else return false;
  return true;
}
