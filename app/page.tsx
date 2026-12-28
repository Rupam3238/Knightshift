"use client";
import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signOut, type User } from "firebase/auth";
import { get, ref, runTransaction, set } from "firebase/database";
import { getFirebaseServices } from "@/lib/firebase";
import { apply, initialRoom, longBreakTimer, LONG_BREAK_ID, nextBreak, normalizeRoom, settle, type Action, type Kind, type Room } from "@/lib/room";

const clock = (s: number) => {
  const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60;
  return `${h ? h + ":" : ""}${String(m).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
};
const videoId = (url: string) => url.match(/(?:v=|youtu\.be\/|live\/|shorts\/|embed\/)([\w-]{11})/)?.[1];
const Video = ({ url }: { url: string }) =>
  videoId(url) ? <iframe className="video" src={`https://www.youtube-nocookie.com/embed/${videoId(url)}`} allow="autoplay; encrypted-media; fullscreen" title="Video" /> : null;
const Bat = () => (
  <svg viewBox="0 0 100 50" className="bat" aria-hidden><path d="M50 14l4-9 2 9c6 3 12 1 14-9 8 5 22 8 29 20-9-2-15 1-16 8-7-5-14-3-17 4-8-2-13 3-16 11-3-8-8-13-16-11-3-7-10-9-17-4-1-7-7-10-16-8C8 13 22 10 30 5c2 10 8 12 14 9l2-9z" /></svg>
);

let audio: AudioContext | undefined;
const ctx = () => { audio ??= new AudioContext(); void audio.resume(); return audio; };
const TONES = { play: [440, 660], pause: [660, 440], focus: [392, 523, 784], break: [784, 587, 392], finish: [523, 659, 784, 1047, 784, 1047] };
function tone(name: keyof typeof TONES, delay = 0) {
  if (localStorage.getItem("muted")) return;
  const a = ctx(), step = name === "finish" ? 0.22 : 0.12;
  TONES[name].forEach((f, i) => {
    const o = a.createOscillator(), g = a.createGain(), t = a.currentTime + delay + i * step;
    o.frequency.value = f;
    g.gain.setValueAtTime(0.2, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.8);
    o.connect(g).connect(a.destination);
    o.start(t); o.stop(t + 0.8);
  });
}
const Face = ({ p }: { p?: { name: string; pic: string } }) =>
  p?.pic ? <img className="face" src={p.pic} alt="" /> : <span className="face">{p?.name?.[0]?.toUpperCase() ?? "?"}</span>;
async function shrink(file: File) {
  const img = await createImageBitmap(file), side = Math.min(img.width, img.height), c = document.createElement("canvas");
  c.width = c.height = 96;
  c.getContext("2d")!.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, 96, 96);
  return c.toDataURL("image/jpeg", 0.8);
}
// Looping filtered noise, so no audio files are needed.
const SOUNDS = [["Gotham rain", "highpass", 1000], ["Batcave hum", "lowpass", 180], ["Night wind", "bandpass", 400]] as const;
function noise(type: BiquadFilterType, freq: number) {
  const a = ctx(), buffer = a.createBuffer(1, a.sampleRate * 3, a.sampleRate), data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  const src = a.createBufferSource(), filter = a.createBiquadFilter(), gain = a.createGain();
  src.buffer = buffer; src.loop = true; filter.type = type; filter.frequency.value = freq; gain.gain.value = 0;
  src.connect(filter).connect(gain).connect(a.destination); src.start();
  return gain;
}

const Switch = ({ on, label, hint, toggle }: { on: boolean; label: string; hint?: string; toggle: () => void }) => (
  <button type="button" className="switch-row" role="switch" aria-checked={on} onClick={toggle}>
    <span>{label}{hint && <small>{hint}</small>}</span><i className="switch" />
  </button>
);

function LongBreakSettings({
  every,
  seconds,
  onSave,
}: {
  every: number;
  seconds: number;
  onSave: (every: number, seconds: number) => void;
}) {
  const [everyDraft, setEveryDraft] = useState(String(every));
  const [minutesDraft, setMinutesDraft] = useState(String(Math.round(seconds / 60)));

  useEffect(() => {
    setEveryDraft(String(every));
    setMinutesDraft(String(Math.round(seconds / 60)));
  }, [every, seconds]);

  const everyValue = Number(everyDraft);
  const minutesValue = Number(minutesDraft);
  const valid =
    everyDraft.trim() !== "" &&
    minutesDraft.trim() !== "" &&
    Number.isInteger(everyValue) &&
    everyValue >= 0 &&
    everyValue <= 100 &&
    Number.isInteger(minutesValue) &&
    minutesValue >= 1 &&
    minutesValue <= 1440;

  return (
    <form
      className="long-break-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (valid) onSave(everyValue, minutesValue * 60);
      }}
    >
      <label>
        <span>Every focus sessions <small>0 disables</small></span>
        <input
          aria-label="Long break interval in focus sessions"
          type="number"
          min="0"
          max="100"
          step="1"
          value={everyDraft}
          onChange={(event) => setEveryDraft(event.target.value)}
        />
      </label>
      <label>
        <span>Duration <small>minutes</small></span>
        <input
          aria-label="Long break duration in minutes"
          type="number"
          min="1"
          max="1440"
          step="1"
          value={minutesDraft}
          onChange={(event) => setMinutesDraft(event.target.value)}
        />
      </label>
      <button className="solid long-break-save" type="submit" disabled={!valid}>Save settings</button>
    </form>
  );
}

export default function Home() {
  const [room, setRoom] = useState<Room>(initialRoom);
  const [tab, setTab] = useState<"chat" | "notes" | "config">("chat");
  const [now, setNow] = useState(0);
  const [profiles, setProfiles] = useState<Record<string, { name: string; pic: string }>>({});
  const [client, setClient] = useState("");
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [ready, setReady] = useState(false);
  const [naming, setNaming] = useState(false);
  const [photo, setPhoto] = useState("");
  const [muted, setMuted] = useState(false);
  const name = profiles[client]?.name ?? user?.displayName ?? user?.email ?? "";
  const [editing, setEditing] = useState("");
  const [error, setError] = useState("");
  const [signal, setSignal] = useState("");
  const [awake, setAwake] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [alerts, setAlerts] = useState(false);
  const [myVideo, setMyVideo] = useState("");
  const [notes, setNotes] = useState<string | null>(null);
  const offset = useRef(0), rang = useRef(0), rangAt = useRef(0), joined = useRef(false);
  const lock = useRef<WakeLockSentinel | null>(null);
  const gains = useRef<GainNode[]>([]);
  const me = useRef({ who: "", client: "" });
  me.current = { who: name, client };
  const queue = useRef<Promise<boolean>>(Promise.resolve(true));
  const pending = useRef(0), version = useRef(0);

  const sync = useCallback((action?: Omit<Action, "who" | "client">) => {
    const request = async (): Promise<boolean> => {
      const seen = version.current;
      try {
        if (!me.current.client) {
          if (action) pending.current--;
          return true;
        }
        const { db } = getFirebaseServices();
        const roomRef = ref(db, "room");
        const now = Date.now() + offset.current;
        let room: Room;
        if (action) {
          const result = await runTransaction(roomRef, (stored: Room | null) => {
            const next = normalizeRoom(stored);
            settle(next, now);
            apply(next, { ...action, ...me.current }, now);
            return next;
          });
          room = normalizeRoom(result.snapshot.val());
        } else {
          const snapshot = await get(roomRef);
          const stored = snapshot.val() as Room | null;
          room = normalizeRoom(stored);
          if (settle(structuredClone(room), now)) {
            const result = await runTransaction(roomRef, (latest: Room | null) => {
              const next = normalizeRoom(latest);
              return settle(next, now) ? next : undefined;
            });
            room = normalizeRoom(result.snapshot.val());
          } else if (!stored) {
            const result = await runTransaction(roomRef, (latest: Room | null) => latest ? undefined : initialRoom());
            room = normalizeRoom(result.snapshot.val());
          }
        }
        const profileSnapshot = await get(ref(db, "profiles"));
        const allProfiles = (profileSnapshot.val() ?? {}) as Record<string, { name: string; pic: string }>;
        setError("");
        if (action) pending.current--;
        // Drop replies that are older than a click still being saved.
        if (pending.current || (!action && seen !== version.current)) return true;
        setRoom(room);
        setProfiles(allProfiles);
        setNow(Date.now() + offset.current);
        setReady(true);
        return true;
      } catch (e) {
        if (action) pending.current--;
        const error = e as { code?: string; message?: string };
        setError(error.code === "PERMISSION_DENIED" || error.code === "database/permission-denied" || error.message?.includes("PERMISSION_DENIED")
          ? "Firebase Realtime Database denied access. Check that Google sign-in is enabled and your database rules allow authenticated users to access the room."
          : e instanceof Error ? e.message : "Cannot reach the room");
        return false;
      }
    };
    if (!action) return request();
    pending.current++;
    version.current++;
    const who = me.current;
    setRoom((old) => { const next = structuredClone(old); apply(next, { ...action, ...who }, Date.now() + offset.current); return next; });
    setNow(Date.now() + offset.current);
    queue.current = queue.current.then(request);
    return queue.current;
  }, []);

  useEffect(() => {
    let unsubscribe: (() => void) | undefined;
    try {
      const { auth, db } = getFirebaseServices();
      unsubscribe = onAuthStateChanged(auth, (nextUser) => {
        setUser(nextUser);
        setAuthReady(true);
        setReady(false);
        setError("");
        joined.current = false;
        if (!nextUser) {
          setClient("");
          setProfiles({});
          setRoom(initialRoom());
          setReady(true);
          return;
        }
        setClient(nextUser.uid);
        const fallback = { name: nextUser.displayName || nextUser.email || "Knight", pic: nextUser.photoURL || "" };
        setProfiles({ [nextUser.uid]: fallback });
        void (async () => {
          const profileRef = ref(db, `profiles/${nextUser.uid}`);
          const result = await runTransaction(profileRef, (profile) => profile ?? fallback);
          const snapshot = await get(ref(db, "profiles"));
          setProfiles({ ...(snapshot.val() ?? {}), [nextUser.uid]: result.snapshot.val() });
          setReady(true);
        })().catch((error: unknown) => {
          const firebaseError = error as { code?: string; message?: string };
          setError(firebaseError.code === "PERMISSION_DENIED" || firebaseError.code === "database/permission-denied" || firebaseError.message?.includes("PERMISSION_DENIED")
            ? "Firebase Realtime Database denied access. Check that Google sign-in is enabled and your database rules allow authenticated users to access profiles."
            : error instanceof Error ? error.message : "Cannot load your Firebase profile.");
        });
      });
    } catch (error) {
      setAuthReady(true);
      setError(error instanceof Error ? error.message : "Cannot initialize Firebase.");
    }
    return () => unsubscribe?.();
  }, []);

  useEffect(() => {
    setMyVideo(localStorage.getItem("video") ?? "");
    setMuted(!!localStorage.getItem("muted"));
    setAlerts("Notification" in window && Notification.permission === "granted");
    let last = 0;
    const refresh = () => { last = Date.now(); void sync(); };
    if (user && ready) refresh();
    const poll = setInterval(() => { if (Date.now() - last >= (document.hidden ? 10000 : 2000) - 100) refresh(); }, 1000);
    const tick = setInterval(() => setNow(Date.now() + offset.current), 250);
    const unlock = () => ctx();
    window.addEventListener("pointerdown", unlock, { once: true });
    document.addEventListener("visibilitychange", refresh);
    return () => { clearInterval(poll); clearInterval(tick); window.removeEventListener("pointerdown", unlock); document.removeEventListener("visibilitychange", refresh); };
  }, [sync, user, ready]);

  useEffect(() => {
    if (!ready || !user || client !== user.uid || joined.current) return;
    joined.current = true;
    void sync().then((ok) => { if (ok) void sync({ op: "join" }); });
  }, [ready, user, client, sync]);

  // Presence heartbeat
  useEffect(() => {
    const beat = setInterval(() => { if (user && me.current.who) void sync({ op: "ping" }); }, 30000);
    return () => clearInterval(beat);
  }, [sync, user]);

  const active = room.activeId === LONG_BREAK_ID ? longBreakTimer(room) : room.timers.find((t) => t.id === room.activeId) ?? room.timers[0];
  const running = room.status === "running";
  const left = room.stopwatch
    ? room.seconds + (running ? Math.max(0, Math.floor((now - room.startTime!) / 1000)) : 0)
    : running ? Math.max(0, Math.ceil((room.endTime! - now) / 1000)) : room.seconds;

  useEffect(() => {
    const local = running && !room.stopwatch && left === 0;
    const at = local ? room.endTime! : room.done?.at ?? 0;
    if (ready && at && at !== rang.current && now - at < 20000) {
      rang.current = at;
      const label = local ? active.name : room.done!.name;
      setSignal(label);
      rangAt.current = Date.now();
      tone("finish");
      // Android Chrome throws on this constructor, which would crash the page.
      try { if ("Notification" in window && Notification.permission === "granted") new Notification("The Bat-Signal is up", { body: `${label} finished` }); } catch {}
      void sync();
    }
    document.title = signal ? "00:00 - Done!" : running ? `${clock(left)} - ${room.stopwatch ? "Patrol" : active.name}` : "Knightshift";
  }, [left, running, room, active, ready, now, signal, sync]);

  // Play, pause and session-change sounds, heard on both devices.
  const before = useRef<{ status: string; id: string } | null>(null);
  useEffect(() => {
    if (!ready) return;
    const old = before.current;
    before.current = { status: room.status, id: room.activeId };
    if (!old || room.stopwatch) return;
    const delay = Date.now() - rangAt.current < 1500 ? 1.6 : 0;
    if (room.status === "paused" && old.status === "running") tone("pause");
    else if (room.status === "running" && (old.status !== "running" || old.id !== room.activeId))
      tone(old.status === "paused" && old.id === room.activeId ? "play" : active.kind, delay);
  }, [ready, room.status, room.activeId, room.stopwatch, active.kind]);

  const focusTimer = room.timers.find((t) => t.id === room.focusId) ?? active;
  const suggested = room.pick === "break" ? nextBreak(room, focusTimer) : room.focusId;
  const availableTimers = room.pick === "break" && suggested === LONG_BREAK_ID
    ? [...room.timers.filter((t) => t.kind === room.pick), longBreakTimer(room)]
    : room.timers.filter((t) => t.kind === room.pick);
  const enable = async () => { ctx(); if ("Notification" in window) setAlerts((await Notification.requestPermission()) === "granted"); };
  const wake = async () => {
    try {
      if (lock.current) { await lock.current.release(); return; }
      lock.current = await navigator.wakeLock.request("screen");
      setAwake(true);
      lock.current.addEventListener("release", () => { lock.current = null; setAwake(false); });
    } catch { setError("Wake lock is not available here."); }
  };
  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      setError("Fullscreen is not available in this browser.");
    }
  };
  const submit = (fn: (form: FormData) => void) => (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault(); fn(new FormData(e.currentTarget)); e.currentTarget.reset();
  };
  const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
  const people = Object.entries(room.people).filter(([, p]) => now - p.seen < 180000);
  const handleSignIn = async () => {
    try {
      const { auth } = getFirebaseServices();
      await signInWithPopup(auth, new GoogleAuthProvider());
      setError("");
    } catch (error) {
      setError(error instanceof Error ? error.message : "Google sign-in failed.");
    }
  };
  const handleSignOut = async () => {
    try {
      await signOut(getFirebaseServices().auth);
      setError("");
    } catch (error) {
      setError(error instanceof Error ? error.message : "Sign-out failed.");
    }
  };
  const saveProfile = async (profileName: string, pic: string) => {
    if (!client) return;
    const profile = { name: profileName, pic };
    try {
      const { db } = getFirebaseServices();
      await set(ref(db, `profiles/${client}`), profile);
      setProfiles((all) => ({ ...all, [client]: profile }));
      setNaming(false);
    } catch (error) {
      const firebaseError = error as { code?: string; message?: string };
      setError(firebaseError.code === "PERMISSION_DENIED" || firebaseError.code === "database/permission-denied" || firebaseError.message?.includes("PERMISSION_DENIED")
        ? "Firebase Realtime Database denied access to your profile. Check that your database rules allow users to write their own profile."
        : error instanceof Error ? error.message : "Cannot save your profile.");
    }
  };

  useEffect(() => {
    const update = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", update);
    return () => document.removeEventListener("fullscreenchange", update);
  }, []);

  return (
    <main className="shell">
      <header>
        <Bat /><b className="brand">Knightshift</b><span className="title">Gotham Training Session</span>
        <div className="actions">
          {user && <>
            <button className="share-button" aria-label="Share room" onClick={() => void navigator.clipboard.writeText(location.href)} title="Copy link">
              <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="18" cy="5" r="3" /><circle cx="6" cy="12" r="3" /><circle cx="18" cy="19" r="3" /><path d="m8.7 10.7 6.6-4.4M8.7 13.3l6.6 4.4" /></svg><span>Share</span>
            </button>
            <button className="who" onClick={() => { setPhoto(profiles[client]?.pic ?? user.photoURL ?? ""); setNaming(true); }}><Face p={profiles[client]} /><span className="user-name">{name}</span></button>
            <button className="sign-out" onClick={() => void handleSignOut()}>Sign out</button>
            <button onClick={() => setTab("config")} aria-label="Settings">⚙</button>
            <button
              className="fullscreen-button"
              onClick={() => void toggleFullscreen()}
              aria-label={fullscreen ? "Exit fullscreen" : "Enter fullscreen"}
              title={fullscreen ? "Exit fullscreen" : "Enter fullscreen"}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                {fullscreen
                  ? <path d="M8 3v5H3M16 3v5h5M3 16h5v5m13-5h-5v5" />
                  : <path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5" />}
              </svg>
            </button>
          </>}
        </div>
      </header>
      {error && <p className="banner" role="alert">{error}</p>}

      {!authReady || (user && !ready) ? (
        <section className="auth-screen" role="status">{error || "Connecting to Firebase…"}</section>
      ) : !user ? (
        <section className="auth-screen">
          <h1>Welcome to Knightshift</h1>
          <p>Sign in with Google to join the shared training room.</p>
          <button className="primary" onClick={() => void handleSignIn()}>Continue with Google</button>
        </section>
      ) : <>
      <section className="stage">
        <p className="heading">Gotham Training Session<br /><small>{running ? "On patrol" : room.status === "paused" ? "Paused" : room.pick === "break" ? "Choose your break" : "Select a timer to start"}{room.longEvery > 0 && ` · ${room.rounds} done, long break every ${room.longEvery}`}</small></p>
        <div className="box auto">
          <Switch on={room.autoBreak} label="Auto-start break" toggle={() => void sync({ op: "autoBreak", flag: !room.autoBreak })} />
          <Switch on={room.autoFocus} label="Auto-start next session" toggle={() => void sync({ op: "autoFocus", flag: !room.autoFocus })} />
        </div>
        <Video url={room.live} />
        {room.status === "idle" && !room.stopwatch ? (
          <div className="grid">
            {availableTimers.map((t) => (
              <button className={t.id === suggested ? "card suggested" : "card"} key={t.id} onClick={() => void sync({ op: "start", id: t.id })}>
                <strong>{t.seconds >= 3600 ? +(t.seconds / 3600).toFixed(1) : t.seconds / 60}</strong>
                <span>{t.seconds >= 3600 ? "hr" : "min"}</span><small>{t.name}</small>
              </button>
            ))}
            <button className="card dashed" onClick={() => setTab("config")}><strong>+</strong><small>Create new</small></button>
            <button className="wide dashed" onClick={() => void sync(room.pick === "break" ? { op: "reset" } : { op: "start", id: room.breakId })}>{room.pick === "break" ? "Skip the break" : "Have a break"}</button>
          </div>
        ) : (
          <div className="run">
            <p>{room.stopwatch ? "Running timer" : active.name}</p>
            <div className="time">{clock(left)}</div>
            {!room.stopwatch && <progress max={active.seconds} value={active.seconds - left} />}
            <div className="options center">
              <button className="primary" onClick={() => void sync({ op: running ? "pause" : "resume" })}>{running ? "Pause" : "Start"}</button>
              <button onClick={() => void sync({ op: "reset" })}>Reset</button>
              {!room.stopwatch && <button onClick={() => void sync({ op: "skip" })}>Skip</button>}
            </div>
          </div>
        )}
        <div className="options center">
          {!alerts && <button onClick={() => void enable()}>Enable sound & notifications</button>}
          <button onClick={() => { if (muted) localStorage.removeItem("muted"); else localStorage.setItem("muted", "1"); setMuted(!muted); }}>{muted ? "Sounds off" : "Sounds on ✓"}</button>
          <button onClick={() => void wake()}>{awake ? "Screen stays awake ✓" : "Keep screen awake"}</button>
        </div>
      </section>

      <aside>
        <nav>{(["chat", "notes", "config"] as const).map((x) => <button key={x} className={tab === x ? "selected" : ""} onClick={() => setTab(x)}>{x}</button>)}</nav>
        {tab === "chat" && (
          <div className="panel">
            <div className="feed">{[...room.log].reverse().map((e) => e.chat ? <p key={e.id} className="msg"><Face p={profiles[e.by ?? ""]} /><span><b>{profiles[e.by ?? ""]?.name ?? e.who}</b> {e.text}</span></p> : <p key={e.id} className="event">{e.who && <b>@{e.who}</b>} {e.text}</p>)}</div>
            <form onSubmit={submit((f) => void sync({ op: "chat", text: str(f, "m") }))}><input name="m" placeholder="Message…" maxLength={500} /><button>Send</button></form>
            <h2>Participants ({people.length})</h2>
            {people.map(([id, p]) => <p key={id} className="row"><span className="who"><Face p={profiles[id]} />{profiles[id]?.name ?? p.name}{id === client && " (you)"}</span><small>{now - p.seen < 45000 ? "here" : "away"}</small></p>)}
          </div>
        )}
        {(
          <div className={tab === "notes" ? "panel" : "hidden"}>
            <h2>Case notes</h2>
            {/* Saved when you click away, so typing is never overwritten by a sync */}
            <textarea placeholder="Write notes for this session" value={notes ?? room.notes} onChange={(e) => setNotes(e.target.value)}
              onBlur={async () => { if (notes !== null) { if (await sync({ op: "notes", text: notes })) setNotes(null); } }} />
            <h2>Missions</h2>
            <form onSubmit={submit((f) => void sync({ op: "addTodo", text: str(f, "t") }))}><input name="t" placeholder="Add an item" /><button>+</button></form>
            {room.todos.map((t) => <p key={t.id} className="row"><label><input type="checkbox" checked={t.completed} onChange={() => void sync({ op: "toggleTodo", id: t.id })} /> <span className={t.completed ? "struck" : ""}>{t.text}</span></label><button aria-label="Delete" onClick={() => void sync({ op: "removeTodo", id: t.id })}>×</button></p>)}
            <h2>My video (only you)</h2>
            <form onSubmit={submit((f) => { const v = str(f, "v"); setMyVideo(v); localStorage.setItem("video", v); })}><input name="v" placeholder="YouTube link" /><button>Save & watch</button></form>
            <Video url={myVideo} />
            <h2>Sounds</h2>
            {SOUNDS.map(([label, type, freq], i) => <label key={label} className="row"><span>{label}</span><input type="range" min="0" max="0.5" step="0.01" defaultValue="0" onChange={(e) => { gains.current[i] ??= noise(type, freq); gains.current[i].gain.value = +e.target.value; }} /></label>)}
          </div>
        )}
        
        {tab === "config" && (
          <div className="panel config">
            <div className="segment">{["Pomodoro", "Running Timer"].map((m, i) => <button key={m} aria-pressed={room.stopwatch === !!i} onClick={() => void sync({ op: "stopwatch", flag: !!i })}>{m}</button>)}</div>
            {(["focus", "break"] as Kind[]).map((kind) => {
              const op = kind === "focus" ? "autoFocus" : "autoBreak", on = kind === "focus" ? room.autoFocus : room.autoBreak;
              return (
                <section className="box" key={kind}>
                  <h2>{kind === "focus" ? "Focus timers" : "Break timers"}</h2>
                  <Switch on={on} label="Auto-start" hint={kind === "focus" ? "Begin focus when a break ends" : "Begin a break when focus ends"} toggle={() => void sync({ op, flag: !on })} />
                  {room.timers.filter((t) => t.kind === kind).map((t) => {
                    const picked = (kind === "focus" ? room.focusId : room.breakId) === t.id;
                    return editing === t.id ? (
                      <form key={t.id} onSubmit={submit((f) => { void sync({ op: "editTimer", id: t.id, text: str(f, "n"), value: +str(f, "d") }); setEditing(""); })}>
                        <input name="n" defaultValue={t.name} aria-label="Name" /><input className="mins" name="d" type="number" min="1" max="1440" defaultValue={t.seconds / 60} aria-label="Minutes" required /><button className="solid">Save</button>
                      </form>
                    ) : (
                      <div key={t.id} className={picked ? "timer picked" : "timer"}>
                        <button className="pick" aria-pressed={picked} onClick={() => void sync({ op: "select", id: t.id })}><i />{t.name}</button>
                        <span className="num">{clock(t.seconds)}</span>
                        <button className="icon" aria-label="Edit timer" onClick={() => setEditing(t.id)}>✎</button>
                        <button className="icon" aria-label="Remove timer" onClick={() => void sync({ op: "removeTimer", id: t.id })}>×</button>
                      </div>
                    );
                  })}
                  <form onSubmit={submit((f) => void sync({ op: "addTimer", kind, text: str(f, "n"), value: +str(f, "d") }))}><input name="n" placeholder="New timer" /><input className="mins" name="d" type="number" min="1" max="1440" placeholder="min" required /><button className="solid">Add</button></form>
                </section>
              );
            })}
            <section className="box">
              <h2>Long break</h2>
              <LongBreakSettings
                every={room.longEvery}
                seconds={room.longSeconds}
                onSave={(every, seconds) => {
                  void sync({ op: "longEvery", value: every });
                  void sync({ op: "longSeconds", value: seconds });
                }}
              />
              <button className="solid wide-btn" onClick={() => void sync({ op: "newCycle" })}>Reset count ({room.rounds} done)</button>
            </section>
            <section className="box">
              <h2>Live stream (both of you)</h2>
              <form onSubmit={submit((f) => void sync({ op: "live", text: str(f, "l") }))}><input name="l" placeholder="YouTube link, empty to stop" /><button className="solid">Save</button></form>
            </section>
          </div>
        )}
      </aside>

      {signal && <button className="signal" onClick={() => setSignal("")}><div><Bat /></div><p>{signal} finished. Tap to dismiss.</p></button>}
      {naming && (
        <div className="signal">
          <form className="profile" onSubmit={(e) => {
            e.preventDefault();
            const v = str(new FormData(e.currentTarget), "who").slice(0, 24);
            if (!v) return;
            void saveProfile(v, photo);
          }}>
            <Face p={{ name: name || "?", pic: photo }} />
            <label>Profile picture <input type="file" accept="image/*" onChange={async (e) => { const file = e.target.files?.[0]; if (file) { try { setPhoto(await shrink(file)); } catch (error) { setError(error instanceof Error ? error.message : "Cannot read that image."); } } }} /></label>
            <input name="who" placeholder="Your name" defaultValue={name} autoFocus required />
            <button>Save profile</button>
          </form>
        </div>
      )}
      </>}
    </main>
  );
}
