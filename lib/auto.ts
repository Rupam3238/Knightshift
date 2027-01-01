export type Block = { start: string; minutes: number; kind: "work" | "break" };
export type Auto = { on: boolean; rev: number; skip: string; blocks: Block[]; messages: Record<"warn" | "go" | "nag" | "rest" | "stretch", string> };
export type Call = { at: number; end: number; started: boolean; ready?: Record<string, boolean> };
export type Event = { type: "warn" | "go" | "nag" | "rest" | "stretch"; at: number; end: number };

export const defaultAuto: Auto = {
  on: false, rev: 0, skip: "",
  blocks: [
    { start: "10:30", minutes: 15, kind: "break" },
    { start: "10:45", minutes: 90, kind: "work" },
    { start: "14:00", minutes: 90, kind: "work" },
    { start: "15:30", minutes: 15, kind: "break" },
    { start: "15:45", minutes: 90, kind: "work" },
  ],
  messages: {
    warn: "Three minutes. Wrap it up.",
    go: "Stop fucking everything. Go to work. Now.",
    nag: "You're still not here. Stop fucking around and press We are ready.",
    rest: "Break. Drink water, move, and be back on time.",
    stretch: "Block done. Get up and stretch.",
  },
};

// Indian time, which has no daylight saving.
export const today = (now: number) => new Date(now + 19800000).toISOString().slice(0, 10);

export function events(auto: Auto, day: string): Event[] {
  return auto.blocks.flatMap<Event>((b) => {
    const at = Date.parse(`${day}T${b.start}:00+05:30`), end = at + b.minutes * 60000;
    if (!Number.isFinite(end)) return [];
    if (b.kind === "break") return [{ type: "rest" as const, at, end }];
    return [
      { type: "warn" as const, at: at - 180000, end },
      { type: "go" as const, at, end },
      ...[1, 2, 3, 4].map((m) => ({ type: "nag" as const, at: at + m * 60000, end })),
      { type: "stretch" as const, at: end, end },
    ];
  });
}
