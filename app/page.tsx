"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  DEFAULT_ROOM_STATE,
  type Mode,
  type RoomState,
  type RoomTask,
} from "@/lib/room";

type Panel = "chat" | "notes" | "config";
type Preset = { title: string; seconds: number; label: string };

const PRESETS: Preset[] = [
  { title: "Meditation", seconds: 5 * 60, label: "5" },
  { title: "Focus", seconds: 25 * 60, label: "25" },
  { title: "Deep work", seconds: 55 * 60, label: "55" },
  { title: "Long session", seconds: 90 * 60, label: "1.5" },
];

const MODE_LABELS: Record<Mode, string> = {
  focus: "Focus",
  shortBreak: "Short break",
  longBreak: "Long break",
};

function formatTime(seconds: number) {
  const safe = Math.max(0, Math.floor(seconds));
  return `${String(Math.floor(safe / 60)).padStart(2, "0")}:${String(safe % 60).padStart(2, "0")}`;
}

function secondsLeft(room: RoomState, now: number) {
  if (room.status === "running" && room.endTime !== null) {
    return Math.max(0, Math.ceil((room.endTime - now) / 1000));
  }
  return room.remainingSeconds;
}

export default function Home() {
  const [room, setRoom] = useState<RoomState>(DEFAULT_ROOM_STATE);
  const [panel, setPanel] = useState<Panel>("chat");
  const [now, setNow] = useState(Date.now());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [taskDraft, setTaskDraft] = useState("");
  const [messageDraft, setMessageDraft] = useState("");
  const [durationDraft, setDurationDraft] = useState<Mode>("focus");
  const [customMinutes, setCustomMinutes] = useState("25");
  const [wakeLockEnabled, setWakeLockEnabled] = useState(false);
  const [notificationsGranted, setNotificationsGranted] = useState(false);
  const [notificationState, setNotificationState] = useState("Enable sound & notifications");
  const notifiedEndRef = useRef<number | null>(null);
  const wakeLockRef = useRef<WakeLockSentinel | null>(null);
  const writeQueueRef = useRef<Promise<void>>(Promise.resolve());
  const writeVersionRef = useRef(0);
  const isWritingRef = useRef(false);

  const fetchRoom = useCallback(async () => {
    if (isWritingRef.current) return;
    try {
      const response = await fetch("/api/timer", { cache: "no-store" });
      const data: unknown = await response.json();
      if (!response.ok) {
        throw new Error(
          typeof data === "object" && data !== null && "error" in data
            ? String(data.error)
            : "Could not connect to the shared room.",
        );
      }
      setRoom(data as RoomState);
      setError("");
      setLoading(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not connect to the shared room.");
      setLoading(false);
    }
  }, []);

  const saveRoom = useCallback(
    async (next: RoomState) => {
      setRoom(next);
      const version = ++writeVersionRef.current;
      isWritingRef.current = true;
      writeQueueRef.current = writeQueueRef.current
        .catch(() => undefined)
        .then(async () => {
          try {
            const response = await fetch("/api/timer", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(next),
            });
            const data: unknown = await response.json();
            if (!response.ok) {
              throw new Error(
                typeof data === "object" && data !== null && "error" in data
                  ? String(data.error)
                  : "Could not save the shared room.",
              );
            }
            if (version === writeVersionRef.current) {
              setRoom(data as RoomState);
              setError("");
            }
          } catch (cause) {
            if (version === writeVersionRef.current) {
              setError(cause instanceof Error ? cause.message : "Could not save the shared room.");
            }
          } finally {
            if (version === writeVersionRef.current) {
              isWritingRef.current = false;
              void fetchRoom();
            }
          }
        });
    },
    [fetchRoom],
  );

  useEffect(() => {
    void fetchRoom();
    const poll = window.setInterval(() => void fetchRoom(), 5000);
    const ticker = window.setInterval(() => setNow(Date.now()), 250);
    if ("Notification" in window && Notification.permission !== "default") {
      setNotificationState(Notification.permission === "granted" ? "Notifications enabled" : "Notifications blocked");
      setNotificationsGranted(Notification.permission === "granted");
    }
    return () => {
      window.clearInterval(poll);
      window.clearInterval(ticker);
    };
  }, [fetchRoom]);

  const remaining = secondsLeft(room, now);
  const timerEnded = room.status === "running" && remaining === 0;

  useEffect(() => {
    if (timerEnded) {
      if (room.endTime !== null && notifiedEndRef.current !== room.endTime) {
        notifiedEndRef.current = room.endTime;
        document.title = "00:00 - Done!";
        if (room.soundEnabled) playChime();
        if ("Notification" in window && Notification.permission === "granted") {
          new Notification("Timer complete", { body: `${MODE_LABELS[room.mode]} session finished.` });
        }
      }
    } else if (room.status === "running") {
      document.title = `${formatTime(remaining)} - ${MODE_LABELS[room.mode]}`;
    } else {
      document.title = "BetterPomo — Shared focus room";
    }
  }, [remaining, room.endTime, room.mode, room.soundEnabled, room.status, timerEnded]);

  useEffect(
    () => () => {
      void wakeLockRef.current?.release();
    },
    [],
  );

  const changeMode = (mode: Mode, seconds = room.durations[mode], start = true) => {
    const next: RoomState = {
      ...room,
      mode,
      status: start ? "running" : "paused",
      remainingSeconds: seconds,
      endTime: start ? Date.now() + seconds * 1000 : null,
      durations: { ...room.durations, [mode]: seconds },
    };
    notifiedEndRef.current = null;
    void saveRoom(next);
  };

  const toggleTimer = () => {
    if (room.status === "running" && remaining > 0) {
      void saveRoom({ ...room, status: "paused", endTime: null, remainingSeconds: remaining });
    } else {
      const seconds = remaining > 0 ? remaining : room.durations[room.mode];
      void saveRoom({
        ...room,
        status: "running",
        remainingSeconds: seconds,
        endTime: Date.now() + seconds * 1000,
      });
      notifiedEndRef.current = null;
    }
  };

  const resetTimer = () => {
    void saveRoom({
      ...room,
      status: "paused",
      endTime: null,
      remainingSeconds: room.durations[room.mode],
    });
    notifiedEndRef.current = null;
  };

  const skipTimer = () => {
    const nextMode = room.mode === "focus" ? "shortBreak" : "focus";
    changeMode(nextMode, room.durations[nextMode], room.mode === "focus" ? room.autoStartBreaks : room.autoStartFocus);
  };

  const updateDuration = (mode: Mode, seconds: number) => {
    const next = {
      ...room,
      durations: { ...room.durations, [mode]: seconds },
      ...(room.status === "paused" && room.mode === mode ? { remainingSeconds: seconds } : {}),
    };
    void saveRoom(next);
  };

  const addTask = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const text = taskDraft.trim();
    if (!text) return;
    const task: RoomTask = { id: crypto.randomUUID(), text, completed: false };
    setTaskDraft("");
    void saveRoom({ ...room, tasks: [...room.tasks, task] });
  };

  const addMessage = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const text = messageDraft.trim();
    if (!text) return;
    setMessageDraft("");
    void saveRoom({
      ...room,
      chatMessages: [...room.chatMessages.slice(-99), { id: crypto.randomUUID(), text }],
    });
  };

  const updateTask = (id: string, patch: Partial<RoomTask>) => {
    void saveRoom({
      ...room,
      tasks: room.tasks.map((task) => (task.id === id ? { ...task, ...patch } : task)),
    });
  };

  const enableNotifications = async () => {
    if (!("Notification" in window)) {
      setNotificationState("Notifications unavailable in this browser");
      return;
    }
    const permission = await Notification.requestPermission();
    setNotificationState(permission === "granted" ? "Notifications enabled" : "Notifications blocked");
    setNotificationsGranted(permission === "granted");
  };

  const toggleWakeLock = async () => {
    if (wakeLockRef.current) {
      await wakeLockRef.current.release();
      wakeLockRef.current = null;
      setWakeLockEnabled(false);
      return;
    }
    if (!("wakeLock" in navigator)) {
      setError("Screen Wake Lock is not available in this browser.");
      return;
    }
    try {
      wakeLockRef.current = await navigator.wakeLock.request("screen");
      setWakeLockEnabled(true);
      wakeLockRef.current.addEventListener("release", () => {
        wakeLockRef.current = null;
        setWakeLockEnabled(false);
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not keep the screen awake.");
    }
  };

  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="brand-mark">◉</div>
        <div className="brand-name">BetterPomo</div>
        <button className="top-link" type="button">Dashboard</button>
        <span className="top-divider" />
        <button className="session-name" type="button">Shared focus room</button>
        <span className="room-pill">PUBLIC <span className="online-dot" /></span>
        <div className="top-actions">
          <button aria-label="Enable notifications" className="icon-button" onClick={() => void enableNotifications()}>♧</button>
          <button
            aria-label={wakeLockEnabled ? "Disable wake lock" : "Keep screen awake"}
            className={`icon-button ${wakeLockEnabled ? "is-active" : ""}`}
            onClick={() => void toggleWakeLock()}
          >
            ◷
          </button>
          <button className="user-chip" type="button"><span className="avatar">B</span> You</button>
          <button aria-label="Settings" className="icon-button" onClick={() => setPanel("config")}>⚙</button>
        </div>
      </header>

      {error && (
        <div className="connection-banner" role="alert">
          <span>{error}</span>
          <button type="button" onClick={() => void fetchRoom()}>Retry</button>
        </div>
      )}

      <div className="workspace">
        <section className="timer-stage" aria-label="Shared Pomodoro timer">
          <div className="stage-heading">
            <p className="eyebrow">SHARED FOCUS ROOM</p>
            <p className="stage-subtitle">{room.status === "running" ? `${MODE_LABELS[room.mode]} session in progress` : "Select a timer to start"}</p>
          </div>

          <div className="stage-options">
            <button type="button" className="option-toggle" onClick={() => void saveRoom({ ...room, autoStartBreaks: !room.autoStartBreaks })}>
              <span className={`tiny-switch ${room.autoStartBreaks ? "on" : ""}`} />
              Auto-start
            </button>
            <button type="button" className="muted-option" onClick={() => setPanel("config")}>Break after focus · Configure</button>
          </div>

          {room.status === "paused" && remaining === room.durations[room.mode] ? (
            <div className="preset-grid">
              {PRESETS.map((preset, index) => (
                <button
                  type="button"
                  className="preset-card"
                  key={preset.title}
                  onClick={() => changeMode("focus", preset.seconds)}
                >
                  <strong>{preset.label}</strong>
                  <span>{index === 3 ? "hr" : "min"}</span>
                  <small>{preset.title}</small>
                </button>
              ))}
              <button
                type="button"
                className="preset-card create-card"
                onClick={() => {
                  setCustomMinutes("25");
                  setDurationDraft("focus");
                  setPanel("config");
                }}
              >
                <strong>+</strong><small>Create new</small>
              </button>
            </div>
          ) : (
            <div className="running-timer">
              <div className="timer-mode">{MODE_LABELS[room.mode]}</div>
              <div className="timer-display" aria-live="off">{formatTime(remaining)}</div>
              <div className="timer-caption">{room.tasks.find((task) => !task.completed)?.text ?? "One thing at a time"}</div>
              <div className="timer-controls">
                <button type="button" className="control-secondary" onClick={resetTimer}>Reset</button>
                <button type="button" className="control-primary" onClick={toggleTimer}>
                  {room.status === "running" && remaining > 0 ? "Pause" : "Start"}
                </button>
                <button type="button" className="control-secondary" onClick={skipTimer}>Skip</button>
              </div>
            </div>
          )}

          {room.status === "paused" && remaining === room.durations[room.mode] && (
            <button type="button" className="break-button" onClick={() => changeMode("shortBreak")}>Have a break</button>
          )}
          <div className="notification-prompt">
            {!notificationsGranted && (
              <>
                <button type="button" onClick={() => void enableNotifications()}>
                  <span className="prompt-dot" /> {notificationState}
                </button>
                <span> · </span>
              </>
            )}
            <button type="button" onClick={() => void toggleWakeLock()}>
              {wakeLockEnabled ? "Screen stays awake" : "Keep screen awake"}
            </button>
          </div>
          {loading && <p className="loading-label">Connecting to shared room…</p>}
        </section>

        <aside className="sidebar">
          <nav className="panel-tabs" aria-label="Room panels">
            {(["chat", "notes", "config"] as Panel[]).map((tab) => (
              <button
                key={tab}
                type="button"
                className={panel === tab ? "selected" : ""}
                onClick={() => setPanel(tab)}
              >
                {tab}
              </button>
            ))}
          </nav>
          {panel === "chat" && (
            <div className="side-content chat-content">
              <h2>ROOM ACTIVITY</h2>
              <div className="activity-feed">
                <Activity text="Welcome to the shared focus room" />
                {room.chatMessages.map((message) => <ChatBubble key={message.id} text={message.text} />)}
                <Activity text={room.status === "running" ? `${MODE_LABELS[room.mode]} timer is running` : "Room is ready when you are"} />
              </div>
              <form className="chat-input-row" onSubmit={addMessage}>
                <input aria-label="Message" placeholder="Message…" value={messageDraft} onChange={(event) => setMessageDraft(event.target.value)} maxLength={500} />
                <button type="submit" aria-label="Send message">➤</button>
              </form>
              <div className="participants">
                <div className="participants-title">Participants <span>1</span></div>
                <div className="participant"><span className="avatar">B</span><span>You <small>in this room</small></span><b>here</b></div>
              </div>
            </div>
          )}
          {panel === "notes" && (
            <div className="side-content notes-content">
              <label className="section-label" htmlFor="room-notes">NOTES</label>
              <textarea
                id="room-notes"
                placeholder="Write notes for this session"
                value={room.notes}
                onChange={(event) => void saveRoom({ ...room, notes: event.target.value })}
              />
              <div className="section-row">
                <label className="section-label" htmlFor="task-entry">TODO</label>
                <span>{room.tasks.filter((task) => !task.completed).length} left</span>
              </div>
              <form className="task-entry" onSubmit={addTask}>
                <input id="task-entry" value={taskDraft} onChange={(event) => setTaskDraft(event.target.value)} placeholder="Add an item" maxLength={500} />
                <button type="submit" aria-label="Add task">+</button>
              </form>
              <div className="task-list">
                {room.tasks.map((task) => (
                  <div className="task-row" key={task.id}>
                    <input
                      type="checkbox"
                      checked={task.completed}
                      aria-label={`Mark ${task.text} ${task.completed ? "incomplete" : "complete"}`}
                      onChange={(event) => updateTask(task.id, { completed: event.target.checked })}
                    />
                    <input
                      className={task.completed ? "task-done" : ""}
                      aria-label="Edit task"
                      value={task.text}
                      onChange={(event) => updateTask(task.id, { text: event.target.value })}
                    />
                    <button type="button" aria-label={`Delete ${task.text}`} onClick={() => void saveRoom({ ...room, tasks: room.tasks.filter(({ id }) => id !== task.id) })}>×</button>
                  </div>
                ))}
                {room.tasks.length === 0 && <p className="empty-note">No todos yet</p>}
              </div>
              <section className="private-card">
                <div className="section-row"><span className="section-label">MY VIDEO</span><small>⌑ Only you</small></div>
                <p>Watch your own video without changing what anyone else sees.</p>
                <button type="button" disabled>▶ &nbsp; Video is not enabled</button>
              </section>
            </div>
          )}
          {panel === "config" && (
            <div className="side-content config-content">
              <div className="config-switcher"><button className="selected" type="button">◴ Pomodoro</button><button type="button" disabled>◷ Running Timer</button></div>
              <div className="config-section">
                <h2>TIMERS</h2>
                <DurationControl mode="focus" value={room.durations.focus} onChange={updateDuration} />
                <DurationControl mode="shortBreak" value={room.durations.shortBreak} onChange={updateDuration} />
                <DurationControl mode="longBreak" value={room.durations.longBreak} onChange={updateDuration} />
              </div>
              <div className="config-section">
                <h2>BEHAVIOR</h2>
                <label className="setting-row"><span>Auto-start breaks</span><input type="checkbox" checked={room.autoStartBreaks} onChange={(event) => void saveRoom({ ...room, autoStartBreaks: event.target.checked })} /></label>
                <label className="setting-row"><span>Auto-start focus</span><input type="checkbox" checked={room.autoStartFocus} onChange={(event) => void saveRoom({ ...room, autoStartFocus: event.target.checked })} /></label>
                <label className="setting-row"><span>Timer sounds</span><input type="checkbox" checked={room.soundEnabled} onChange={(event) => void saveRoom({ ...room, soundEnabled: event.target.checked })} /></label>
              </div>
              <div className="config-section">
                <h2>CREATE TIMER</h2>
                <div className="custom-timer-form">
                  <select value={durationDraft} onChange={(event) => setDurationDraft(event.target.value as Mode)} aria-label="Timer type">
                    {Object.entries(MODE_LABELS).map(([mode, label]) => <option key={mode} value={mode}>{label}</option>)}
                  </select>
                  <input id="custom-minutes" type="number" min="1" max="1440" value={customMinutes} onChange={(event) => setCustomMinutes(event.target.value)} aria-label="Duration in minutes" />
                  <button type="button" onClick={() => {
                    const minutes = Number(customMinutes);
                    if (Number.isInteger(minutes) && minutes >= 1 && minutes <= 1440) {
                      const seconds = minutes * 60;
                      changeMode(durationDraft, seconds);
                    }
                  }}>Start</button>
                </div>
              </div>
              <div className="notification-config">
                <button type="button" onClick={() => void enableNotifications()}>♧ &nbsp; {notificationState}</button>
                <button type="button" onClick={() => void toggleWakeLock()}>◷ &nbsp; {wakeLockEnabled ? "Disable wake lock" : "Keep screen awake"}</button>
              </div>
            </div>
          )}
        </aside>
      </div>
    </main>
  );
}

function Activity({ text }: { text: string }) {
  return <div className="activity-item"><span />{text}</div>;
}

function ChatBubble({ text }: { text: string }) {
  return <div className="chat-bubble"><span className="avatar">B</span><p>{text}</p></div>;
}

function DurationControl({ mode, value, onChange }: { mode: Mode; value: number; onChange: (mode: Mode, seconds: number) => void }) {
  const minutes = Math.round(value / 60);
  const label = MODE_LABELS[mode].toUpperCase();
  return (
    <div className="duration-control">
      <div className="duration-heading"><span className={`mode-dot ${mode}`} /><span>{label}</span></div>
      <div className="duration-edit">
        <button type="button" aria-label={`Decrease ${MODE_LABELS[mode]} duration`} onClick={() => onChange(mode, Math.max(60, value - 60))}>−</button>
        <input
          type="number"
          min="1"
          max="1440"
          value={minutes}
          aria-label={`${MODE_LABELS[mode]} duration in minutes`}
          onChange={(event) => {
            const next = Number(event.target.value);
            if (Number.isInteger(next) && next >= 1 && next <= 1440) onChange(mode, next * 60);
          }}
        />
        <span>min</span>
        <button type="button" aria-label={`Increase ${MODE_LABELS[mode]} duration`} onClick={() => onChange(mode, Math.min(24 * 60 * 60, value + 60))}>+</button>
      </div>
    </div>
  );
}

function playChime() {
  try {
    const audio = new AudioContext();
    const now = audio.currentTime;
    [523.25, 659.25, 783.99].forEach((frequency, index) => {
      const oscillator = audio.createOscillator();
      const gain = audio.createGain();
      oscillator.type = "sine";
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(0.0001, now + index * 0.22);
      gain.gain.exponentialRampToValueAtTime(0.12, now + index * 0.22 + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + index * 0.22 + 0.55);
      oscillator.connect(gain);
      gain.connect(audio.destination);
      oscillator.start(now + index * 0.22);
      oscillator.stop(now + index * 0.22 + 0.6);
    });
    window.setTimeout(() => void audio.close(), 1400);
  } catch (cause) {
    console.error("Could not play timer chime:", cause);
  }
}
