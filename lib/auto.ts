export type Block = { start: string; minutes: number; kind: "work" | "break" | "optional" };
export type Auto = { on: boolean; rev: number; skip: string; blocks: Block[]; messages: Record<"warn" | "go" | "nag" | "rest" | "stretch" | "optional", string> };
export type Call = { at: number; end: number; started: boolean; optional?: boolean; ready?: Record<string, boolean> };
export type Event = { type: keyof Auto["messages"]; at: number; end: number; optional?: boolean; after?: boolean };

export const defaultAuto: Auto = {
  on: false, rev: 0, skip: "",
  blocks: [
    { start: "10:30", minutes: 15, kind: "break" },
    { start: "10:45", minutes: 90, kind: "work" },
    { start: "12:15", minutes: 15, kind: "break" },
    { start: "12:30", minutes: 90, kind: "work" },
    { start: "15:45", minutes: 15, kind: "break" },
    { start: "16:00", minutes: 90, kind: "work" },
    { start: "17:30", minutes: 15, kind: "break" },
    { start: "17:45", minutes: 60, kind: "work" },
    { start: "18:45", minutes: 45, kind: "break" },
    { start: "19:30", minutes: 90, kind: "optional" },
  ],
  messages: {
    warn: "Three minutes. Wrap it up.",
    go: "Stop fucking everything. Go to work. Now.",
    nag: "You're still not here. Stop fucking around and press We are ready.",
    rest: "Break. Drink water, move, and be back on time.",
    stretch: "Block done. Get up and stretch.",
    optional: "Optional session. Your call.",
  },
};

// Indian time, which has no daylight saving.
export const today = (now: number) => new Date(now + 19800000).toISOString().slice(0, 10);

export function events(auto: Auto, day: string): Event[] {
  const blocks = auto.blocks.map((b) => {
    const at = Date.parse(`${day}T${b.start}:00+05:30`);
    return { kind: b.kind, at, end: at + b.minutes * 60000 };
  }).filter((b) => Number.isFinite(b.end));
  return blocks.flatMap<Event>(({ kind, at, end }) => {
    // A break that begins as work ends sends one combined notification.
    if (kind === "break") return [{ type: "rest", at, end, after: blocks.some((b) => b.kind !== "break" && b.end === at) }];
    const warn: Event = { type: "warn", at: at - 180000, end };
    if (kind === "optional") return [warn, { type: "optional", at, end }, { type: "stretch", at: end, end, optional: true }];
    const done: Event[] = blocks.some((b) => b.kind === "break" && b.at === end) ? [] : [{ type: "stretch", at: end, end }];
    return [warn, { type: "go", at, end }, ...[1, 2, 3, 4].map((m): Event => ({ type: "nag", at: at + m * 60000, end })), ...done];
  });
}
