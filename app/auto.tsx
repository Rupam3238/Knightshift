"use client";

import { useEffect, useRef, useState } from "react";
import type { User } from "firebase/auth";
import { log } from "@/lib/log";
import { defaultAuto, today, type Auto, type Block } from "@/lib/auto";
import type { Room } from "@/lib/room";

export function AutoCall({ room, uid, now, onReady }: { room: Room; uid: string; now: number; onReady: () => void }) {
  const audio = useRef<AudioContext | null>(null);
  const { call, notice, auto } = room;
  // Ring until this person presses the button, for ten minutes at most.
  const [dismissed, setDismissed] = useState(0);
  const open = !!call && !call.ready?.[uid] && dismissed !== call.at && now < Math.min(call.end, call.at + 600000);
  const ringing = open && !call.optional;

  // Browsers only allow sound after a tap somewhere on the page.
  useEffect(() => {
    const unlock = () => { audio.current ??= new AudioContext(); void audio.current.resume(); };
    window.addEventListener("pointerdown", unlock);
    return () => window.removeEventListener("pointerdown", unlock);
  }, []);

  useEffect(() => {
    if (!ringing) return;
    log("ready call ringing, audio:", audio.current?.state ?? "no tap on the page yet", "page:", document.visibilityState);
    const play = () => {
      const a = audio.current;
      if (!a || localStorage.getItem("muted") === "1") return;
      [220, 262, 330, 262].forEach((frequency, i) => {
        const tone = a.createOscillator(), volume = a.createGain(), start = a.currentTime + i * 0.25;
        tone.type = "sawtooth";
        tone.frequency.value = frequency;
        volume.gain.setValueAtTime(0.08, start);
        volume.gain.exponentialRampToValueAtTime(0.001, start + 0.24);
        tone.connect(volume).connect(a.destination);
        tone.start(start);
        tone.stop(start + 0.25);
      });
    };
    play();
    const loop = setInterval(play, 1200);
    return () => clearInterval(loop);
  }, [ringing]);

  // A short chime for announcements, once per browser.
  useEffect(() => {
    if (!notice || Date.now() - notice.at > 90000 || localStorage.getItem("notice") === String(notice.at)) return;
    localStorage.setItem("notice", String(notice.at));
    const a = audio.current;
    if (!a || localStorage.getItem("muted") === "1") return;
    [523, 784].forEach((frequency, i) => {
      const tone = a.createOscillator(), volume = a.createGain(), start = a.currentTime + i * 0.2;
      tone.frequency.value = frequency;
      volume.gain.setValueAtTime(0.15, start);
      volume.gain.exponentialRampToValueAtTime(0.001, start + 0.5);
      tone.connect(volume).connect(a.destination);
      tone.start(start);
      tone.stop(start + 0.5);
    });
  }, [notice?.at]);

  if (!open) return null;
  return (
    <div className="signal">
      <p>Batman: {call.optional ? auto.messages.optional : auto.messages.go}</p>
      <button className="primary" onClick={onReady}>We are ready</button>
      {call.optional && <button onClick={() => setDismissed(call.at)}>Not today</button>}
    </div>
  );
}

const labels: Record<keyof Auto["messages"], string> = {
  warn: "3 minutes before work", go: "Work starts", nag: "Not ready yet (1 to 4 minutes in)",
  rest: "Break starts", stretch: "Work ends", optional: "Optional session starts",
};

export function AutoPanel({ auto, user, save }: { auto: Auto; user: User; save: (auto: Auto) => Promise<boolean> }) {
  const [draft, setDraft] = useState(auto);
  const sorted = (blocks: Block[]) => [...blocks].sort((a, b) => a.start.localeCompare(b.start));
  const [status, setStatus] = useState("");
  useEffect(() => setDraft({ ...auto, blocks: sorted(auto.blocks) }), [auto.rev]);

  const apply = async (change: Auto) => {
    const next = { ...change, blocks: sorted(change.blocks) };
    setDraft(next);
    setStatus("Saving…");
    if (!(await save(next))) return setStatus("Could not save");
    const response = await fetch("/api/auto/plan", { method: "POST", headers: { authorization: `Bearer ${await user.getIdToken()}` } }).catch(() => null);
    setStatus(response?.ok ? await response.text() : "Saved, but the server could not schedule it. Check the Vercel logs.");
  };
  const block = (i: number, change: Partial<Block>) => setDraft({ ...draft, blocks: draft.blocks.map((b, n) => (n === i ? { ...b, ...change } : b)) });
  const day = today(Date.now()), skipped = auto.skip === day;

  return (
    <div className="panel">
      <h2>Automatic mode: {auto.on ? "on" : "off"}</h2>
      <button onClick={() => void apply({ ...draft, on: !auto.on, skip: "" })}>Turn {auto.on ? "off" : "on"}</button>
      {auto.on && <button onClick={() => void apply({ ...draft, skip: skipped ? "" : day })}>{skipped ? "Resume today" : "Skip today"}</button>}
      <h2>Timetable <small>Indian time, minutes</small></h2>
      {draft.blocks.map((b, i) => (
        <div key={i} className="block">
          <input type="time" aria-label="Start time" value={b.start} onChange={(e) => block(i, { start: e.target.value })} onBlur={() => setDraft((d) => ({ ...d, blocks: sorted(d.blocks) }))} />
          <button aria-label="Remove block" onClick={() => setDraft({ ...draft, blocks: draft.blocks.filter((_, n) => n !== i) })}>×</button>
          <label>minutes<input type="number" min={1} max={240} value={b.minutes} onChange={(e) => block(i, { minutes: Number(e.target.value) })} /></label>
          <label>type<select value={b.kind} onChange={(e) => block(i, { kind: e.target.value as Block["kind"] })}><option value="work">work</option><option value="break">break</option><option value="optional">optional</option></select></label>
        </div>
      ))}
      <button onClick={() => setDraft({ ...draft, blocks: sorted([...draft.blocks, { start: "18:00", minutes: 90, kind: "work" }]) })}>Add block</button>
      <button onClick={() => { setDraft({ ...draft, blocks: defaultAuto.blocks }); setStatus("Standard day loaded. Press Save."); }}>Load standard day</button>
      <h2>Messages</h2>
      {(Object.keys(draft.messages) as (keyof Auto["messages"])[]).map((key) => (
        <label key={key}>{labels[key]}<textarea rows={2} maxLength={200} value={draft.messages[key]} onChange={(e) => setDraft({ ...draft, messages: { ...draft.messages, [key]: e.target.value } })} /></label>
      ))}
      <button className="primary" onClick={() => void apply(draft)}>Save</button>
      <p>{status}</p>
    </div>
  );
}
