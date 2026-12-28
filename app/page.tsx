"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  DEFAULT_ROOM_STATE,
  type Mode,
  type RoomState,
  type RoomTask,
  type TimerPreset,
} from "@/lib/room";

type Panel = "chat" | "notes" | "config";
type TimerKind = "focus" | "break";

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
  const [addingTimer, setAddingTimer] = useState<TimerKind | null>(null);
  const [newTimerName, setNewTimerName] = useState("");
  const [newTimerMinutes, setNewTimerMinutes] = useState("25");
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
  const timerEnded = room.screen === "timer" && room.status === "running" && remaining === 0;

  useEffect(() => {
    if (timerEnded) {
      if (room.endTime !== null && notifiedEndRef.current !== room.endTime) {
        notifiedEndRef.current = room.endTime;
        document.title = "00:00 - Done!";
        if (room.soundEnabled) playChime();
        if ("Notification" in window && Notification.permission === "granted") {
          new Notification("Timer complete", { body: `${MODE_LABELS[room.mode]} session finished.` });
        }
        const nextTimer =
          room.mode === "focus" && room.autoStartBreaks
            ? room.breakTimers.find((timer) => timer.id === room.selectedBreakTimerId)
            : room.mode !== "focus" && room.autoStartFocus
              ? room.focusTimers.find((timer) => timer.id === room.selectedFocusTimerId)
              : undefined;
        if (nextTimer) {
          window.setTimeout(() => {
            const isBreak = room.mode === "focus";
            const nextMode: Mode = isBreak
              ? nextTimer.durationSeconds >= 15 * 60 ? "longBreak" : "shortBreak"
              : "focus";
            void saveRoom({
              ...room,
              screen: "timer",
              mode: nextMode,
              status: "running",
              activeTimerName: isBreak ? "Break" : nextTimer.name,
              activeDurationSeconds: nextTimer.durationSeconds,
              remainingSeconds: nextTimer.durationSeconds,
              endTime: Date.now() + nextTimer.durationSeconds * 1000,
              durations: { ...room.durations, [nextMode]: nextTimer.durationSeconds },
              ...(isBreak
                ? { selectedBreakTimerId: nextTimer.id }
                : { selectedFocusTimerId: nextTimer.id }),
            });
          }, 1000);
        }
      }
    } else if (room.status === "running") {
      document.title = `${formatTime(remaining)} - ${room.activeTimerName}`;
    } else {
      document.title = "BetterPomo — Himalayan Training Session";
    }
  }, [remaining, room.endTime, room.mode, room.soundEnabled, room.status, timerEnded]);

  useEffect(
    () => () => {
      void wakeLockRef.current?.release();
    },
    [],
  );

  const startFocusTimer = (preset: TimerPreset, start = true) => {
    const next: RoomState = {
      ...room,
      screen: "timer",
      mode: "focus",
      status: start ? "running" : "paused",
      activeTimerName: preset.name,
      activeDurationSeconds: preset.durationSeconds,
      remainingSeconds: preset.durationSeconds,
      endTime: start ? Date.now() + preset.durationSeconds * 1000 : null,
      selectedFocusTimerId: preset.id,
      durations: { ...room.durations, focus: preset.durationSeconds },
    };
    notifiedEndRef.current = null;
    void saveRoom(next);
  };

  const startBreakTimer = (preset: TimerPreset, start = true) => {
    const mode: Mode = preset.durationSeconds >= 15 * 60 ? "longBreak" : "shortBreak";
    void saveRoom({
      ...room,
      screen: "timer",
      mode,
      status: start ? "running" : "paused",
      activeTimerName: "Break",
      activeDurationSeconds: preset.durationSeconds,
      remainingSeconds: preset.durationSeconds,
      endTime: start ? Date.now() + preset.durationSeconds * 1000 : null,
      selectedBreakTimerId: preset.id,
      durations: { ...room.durations, [mode]: preset.durationSeconds },
    });
    notifiedEndRef.current = null;
  };

  const showBreakPicker = () => {
    const selected = room.breakTimers.find((timer) => timer.id === room.selectedBreakTimerId) ?? room.breakTimers[0];
    void saveRoom({
      ...room,
      screen: "breakSelect",
      mode: "shortBreak",
      status: "paused",
      activeTimerName: "Break",
      activeDurationSeconds: selected.durationSeconds,
      remainingSeconds: selected.durationSeconds,
      endTime: null,
    });
  };

  const endBreak = () => {
    const selected = room.focusTimers.find((timer) => timer.id === room.selectedFocusTimerId) ?? room.focusTimers[0];
    if (!selected) return;
    void saveRoom({
      ...room,
      screen: "focusSelect",
      mode: "focus",
      status: "paused",
      activeTimerName: selected.name,
      activeDurationSeconds: selected.durationSeconds,
      remainingSeconds: selected.durationSeconds,
      endTime: null,
      durations: { ...room.durations, focus: selected.durationSeconds },
    });
  };

  const toggleTimer = () => {
    if (room.status === "running" && remaining > 0) {
      void saveRoom({ ...room, status: "paused", endTime: null, remainingSeconds: remaining });
    } else {
      const seconds = remaining > 0 ? remaining : room.activeDurationSeconds;
      void saveRoom({
        ...room,
        screen: "timer",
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
      remainingSeconds: room.activeDurationSeconds,
    });
    notifiedEndRef.current = null;
  };

  const skipTimer = () => {
    if (room.mode === "focus") {
      const selected = room.breakTimers.find((timer) => timer.id === room.selectedBreakTimerId);
      if (room.autoStartBreaks && selected) startBreakTimer(selected);
      else showBreakPicker();
    } else {
      const selected = room.focusTimers.find((timer) => timer.id === room.selectedFocusTimerId);
      if (room.autoStartFocus && selected) startFocusTimer(selected);
      else endBreak();
    }
  };

  const stopTimer = () => {
    if (room.mode === "focus") {
      const selected = room.focusTimers.find((timer) => timer.id === room.selectedFocusTimerId);
      void saveRoom({
        ...room,
        screen: "focusSelect",
        status: "paused",
        endTime: null,
        remainingSeconds: selected?.durationSeconds ?? room.activeDurationSeconds,
      });
    } else {
      showBreakPicker();
    }
    notifiedEndRef.current = null;
  };

  const selectPreset = (kind: TimerKind, preset: TimerPreset) => {
    if (kind === "focus") startFocusTimer(preset, false);
    else startBreakTimer(preset, false);
  };

  const updatePreset = (kind: TimerKind, id: string, patch: Partial<TimerPreset>) => {
    const field = kind === "focus" ? "focusTimers" : "breakTimers";
    const timers = room[field].map((timer) => (timer.id === id ? { ...timer, ...patch } : timer));
    const updated = timers.find((timer) => timer.id === id);
    const next = {
      ...room,
      [field]: timers,
      ...(updated && room.screen === "timer" && room.status === "paused" &&
        ((kind === "focus" && room.mode === "focus" && room.selectedFocusTimerId === id) ||
          (kind === "break" && room.mode !== "focus" && room.selectedBreakTimerId === id))
        ? {
            activeTimerName: kind === "break" ? "Break" : updated.name,
            activeDurationSeconds: updated.durationSeconds,
            remainingSeconds: updated.durationSeconds,
            durations: { ...room.durations, [room.mode]: updated.durationSeconds },
          }
        : {}),
    };
    void saveRoom(next);
  };

  const addTimerPreset = (event: React.FormEvent<HTMLFormElement>, kind: TimerKind) => {
    event.preventDefault();
    const minutes = Number(newTimerMinutes);
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440) return;
    const preset: TimerPreset = {
      id: crypto.randomUUID(),
      name: kind === "break" ? "Break" : newTimerName.trim() || "Work",
      durationSeconds: minutes * 60,
    };
    const field = kind === "focus" ? "focusTimers" : "breakTimers";
    void saveRoom({ ...room, [field]: [...room[field], preset] });
    setNewTimerName("");
    setNewTimerMinutes(kind === "focus" ? "25" : "5");
    setAddingTimer(null);
  };

  const removeTimerPreset = (kind: TimerKind, id: string) => {
    const field = kind === "focus" ? "focusTimers" : "breakTimers";
    const timers = room[field].filter((timer) => timer.id !== id);
    if (!timers.length) return;
    const next: RoomState = { ...room, [field]: timers };
    if (kind === "focus" && room.selectedFocusTimerId === id) {
      next.selectedFocusTimerId = timers[0].id;
      next.activeTimerName = timers[0].name;
      next.activeDurationSeconds = timers[0].durationSeconds;
      next.remainingSeconds = timers[0].durationSeconds;
    }
    if (kind === "break" && room.selectedBreakTimerId === id) {
      next.selectedBreakTimerId = timers[0].id;
      next.activeTimerName = "Break";
      next.activeDurationSeconds = timers[0].durationSeconds;
      next.remainingSeconds = timers[0].durationSeconds;
    }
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
        <button className="session-name" type="button">Himalayan Training Session</button>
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

      <div className={`workspace ${room.screen === "breakSelect" ? "break-selection" : ""}`}>
        <section
          className={`timer-stage ${room.screen === "timer" ? "timer-view" : ""}`}
          aria-label="Shared Pomodoro timer"
        >
          {room.screen !== "timer" && (
            <>
              <div className="stage-heading">
                <p className="eyebrow">{room.screen === "breakSelect" ? "BREAK TIME" : "HIMALAYAN TRAINING SESSION"}</p>
                <p className="stage-subtitle">
                  {room.screen === "breakSelect" ? "Select a break timer" : "Select a timer to start"}
                </p>
              </div>
              <div className="stage-options">
                <button
                  type="button"
                  className="option-toggle"
                  onClick={() =>
                    void saveRoom({
                      ...room,
                      ...(room.screen === "breakSelect"
                        ? { autoStartFocus: !room.autoStartFocus }
                        : { autoStartBreaks: !room.autoStartBreaks }),
                    })
                  }
                >
                  <span className={`tiny-switch ${(room.screen === "breakSelect" ? room.autoStartFocus : room.autoStartBreaks) ? "on" : ""}`} />
                  Auto-start
                </button>
                {room.screen === "focusSelect" && (
                  <button type="button" className="muted-option" onClick={() => setPanel("config")}>
                    Break after focus · Configure
                  </button>
                )}
              </div>
            </>
          )}

          {room.screen === "focusSelect" && (
            <div className="preset-grid">
              {room.focusTimers.map((preset) => (
                <button
                  type="button"
                  className="preset-card"
                  key={preset.id}
                  onClick={() => startFocusTimer(preset)}
                >
                  <strong>{formatPresetValue(preset.durationSeconds)}</strong>
                  <span>{preset.durationSeconds >= 60 * 60 ? "hr" : "min"}</span>
                  <small>{preset.name}</small>
                </button>
              ))}
              <button
                type="button"
                className="preset-card create-card"
                onClick={() => {
                  setAddingTimer("focus");
                  setNewTimerMinutes("25");
                  setPanel("config");
                }}
              >
                <strong>+</strong><small>Create new</small>
              </button>
            </div>
          )}

          {room.screen === "breakSelect" && (
            <>
              <div className="preset-grid">
                {room.breakTimers.map((preset) => (
                  <button
                    type="button"
                    className="preset-card"
                    key={preset.id}
                    onClick={() => startBreakTimer(preset)}
                  >
                    <strong>{formatPresetValue(preset.durationSeconds)}</strong>
                    <span>{preset.durationSeconds >= 60 * 60 ? "hr" : "min"}</span>
                    <small>Break</small>
                  </button>
                ))}
                <button
                  type="button"
                  className="preset-card create-card"
                  onClick={() => {
                    setAddingTimer("break");
                    setNewTimerMinutes("5");
                    setPanel("config");
                  }}
                >
                  <strong>+</strong><small>Create new</small>
                </button>
              </div>
              <button type="button" className="break-button" onClick={endBreak}>End break</button>
            </>
          )}

          {room.screen === "timer" && (
            <div className="running-timer">
              <div className={`timer-mode ${room.status === "paused" ? "paused" : ""}`}>
                {room.activeTimerName.toUpperCase()}{room.status === "paused" ? " — PAUSED" : ""}
              </div>
              <div className={`timer-display ${room.status === "paused" ? "is-paused" : ""}`} aria-live="off">
                {formatTime(remaining)}
              </div>
              {room.mode === "focus" && (
                <div className="timer-caption">
                  Next: {formatPresetDuration(room.breakTimers.find((timer) => timer.id === room.selectedBreakTimerId)?.durationSeconds ?? room.durations.shortBreak)} Break
                  {room.autoStartBreaks ? " · Auto-start" : ""}
                </div>
              )}
              <div className="timer-controls screenshot-controls">
                {room.status === "running" && remaining > 0 ? (
                  <button type="button" onClick={toggleTimer}>Pause</button>
                ) : (
                  <>
                    <button type="button" onClick={toggleTimer}>Resume</button>
                    <span>·</span>
                    <button type="button" onClick={resetTimer}>Reset</button>
                    <span>·</span>
                    <button type="button" onClick={stopTimer}>Stop</button>
                  </>
                )}
              </div>
            </div>
          )}

          {room.screen === "focusSelect" && (
            <button type="button" className="break-button" onClick={showBreakPicker}>Have a break</button>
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
              <div className="config-section timer-config-section">
                <h2>TIMERS</h2>
                <section className="profile-group">
                  <div className="profile-group-heading">
                    <div><h3>FOCUS</h3><p>Start the selected focus timer after a break</p></div>
                    <label className="toggle-switch">
                      <input type="checkbox" checked={room.autoStartFocus} onChange={(event) => void saveRoom({ ...room, autoStartFocus: event.target.checked })} />
                      <span />
                    </label>
                  </div>
                  {room.focusTimers.map((preset) => (
                    <TimerProfileRow
                      key={preset.id}
                      kind="focus"
                      preset={preset}
                      selected={room.selectedFocusTimerId === preset.id}
                      canRemove={room.focusTimers.length > 1 && room.selectedFocusTimerId !== preset.id}
                      onSelect={() => selectPreset("focus", preset)}
                      onStart={() => startFocusTimer(preset)}
                      onUpdate={(patch) => updatePreset("focus", preset.id, patch)}
                      onRemove={() => removeTimerPreset("focus", preset.id)}
                    />
                  ))}
                  {addingTimer === "focus" ? (
                    <TimerCreateForm
                      kind="focus"
                      name={newTimerName}
                      minutes={newTimerMinutes}
                      onNameChange={setNewTimerName}
                      onMinutesChange={setNewTimerMinutes}
                      onSubmit={(event) => addTimerPreset(event, "focus")}
                      onCancel={() => setAddingTimer(null)}
                    />
                  ) : (
                    <button className="add-timer-button" type="button" onClick={() => { setAddingTimer("focus"); setNewTimerMinutes("25"); }}>
                      + &nbsp; Add timer
                    </button>
                  )}
                </section>

                <section className="profile-group">
                  <div className="profile-group-heading">
                    <div><h3>BREAK</h3><p>Start the selected break timer after focus</p></div>
                    <label className="toggle-switch">
                      <input type="checkbox" checked={room.autoStartBreaks} onChange={(event) => void saveRoom({ ...room, autoStartBreaks: event.target.checked })} />
                      <span />
                    </label>
                  </div>
                  {room.breakTimers.map((preset) => (
                    <TimerProfileRow
                      key={preset.id}
                      kind="break"
                      preset={preset}
                      selected={room.selectedBreakTimerId === preset.id}
                      badge={room.autoStartBreaks && room.selectedBreakTimerId === preset.id ? "AUTO-START" : undefined}
                      canRemove={room.breakTimers.length > 1 && room.selectedBreakTimerId !== preset.id}
                      onSelect={() => selectPreset("break", preset)}
                      onStart={() => startBreakTimer(preset)}
                      onUpdate={(patch) => updatePreset("break", preset.id, patch)}
                      onRemove={() => removeTimerPreset("break", preset.id)}
                    />
                  ))}
                  {addingTimer === "break" ? (
                    <TimerCreateForm
                      kind="break"
                      name={newTimerName}
                      minutes={newTimerMinutes}
                      onNameChange={setNewTimerName}
                      onMinutesChange={setNewTimerMinutes}
                      onSubmit={(event) => addTimerPreset(event, "break")}
                      onCancel={() => setAddingTimer(null)}
                    />
                  ) : (
                    <button className="add-timer-button" type="button" onClick={() => { setAddingTimer("break"); setNewTimerMinutes("5"); }}>
                      + &nbsp; Add timer
                    </button>
                  )}
                </section>
              </div>
              <div className="config-section sound-section">
                <h2>SOUNDS</h2>
                <p>Play a sound when a timer finishes.</p>
                <label className="setting-row"><span>Timer sounds</span><input type="checkbox" checked={room.soundEnabled} onChange={(event) => void saveRoom({ ...room, soundEnabled: event.target.checked })} /></label>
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

function formatPresetValue(seconds: number) {
  const hours = seconds / 3600;
  return hours >= 1 ? String(Number(hours.toFixed(1))) : String(Math.round(seconds / 60));
}

function formatPresetDuration(seconds: number) {
  const totalMinutes = Math.floor(seconds / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:00`
    : `${String(minutes).padStart(2, "0")}:00`;
}

function TimerProfileRow({
  kind,
  preset,
  selected,
  badge,
  canRemove,
  onSelect,
  onStart,
  onUpdate,
  onRemove,
}: {
  kind: TimerKind;
  preset: TimerPreset;
  selected: boolean;
  badge?: string;
  canRemove: boolean;
  onSelect: () => void;
  onStart: () => void;
  onUpdate: (patch: Partial<TimerPreset>) => void;
  onRemove: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(preset.name);
  const [minutes, setMinutes] = useState(String(Math.round(preset.durationSeconds / 60)));

  const saveEdit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const durationMinutes = Number(minutes);
    if (!Number.isInteger(durationMinutes) || durationMinutes < 1 || durationMinutes > 1440) return;
    onUpdate({
      name: kind === "break" ? "Break" : name.trim() || preset.name,
      durationSeconds: durationMinutes * 60,
    });
    setEditing(false);
  };

  const beginEdit = () => {
    setName(preset.name);
    setMinutes(String(Math.round(preset.durationSeconds / 60)));
    setEditing(true);
  };

  return (
    <div className={`timer-profile-row ${selected ? "selected" : ""}`}>
      <button className="profile-play" type="button" aria-label={`Start ${preset.name} timer`} onClick={onStart}>▷</button>
      {editing ? (
        <form className="profile-edit-form" onSubmit={saveEdit}>
          {kind === "focus" && (
            <input
              aria-label="Timer name"
              value={name}
              maxLength={100}
              onChange={(event) => setName(event.target.value)}
            />
          )}
          <input
            aria-label="Timer duration in minutes"
            type="number"
            min="1"
            max="1440"
            value={minutes}
            onChange={(event) => setMinutes(event.target.value)}
          />
          <button type="submit" aria-label="Save timer">✓</button>
        </form>
      ) : (
        <>
          <button className="profile-name" type="button" onClick={onSelect}>{preset.name}</button>
          {selected && <small className="profile-badge">SELECTED</small>}
          {badge && <small className="profile-badge">{badge}</small>}
          <button className="profile-duration" type="button" onClick={beginEdit}>
            {formatPresetDuration(preset.durationSeconds)}
          </button>
          <button className="profile-edit" type="button" aria-label={`Edit ${preset.name} timer`} onClick={beginEdit}>✎</button>
          {canRemove && <button className="profile-remove" type="button" aria-label={`Delete ${preset.name} timer`} onClick={onRemove}>×</button>}
        </>
      )}
    </div>
  );
}

function TimerCreateForm({
  kind,
  name,
  minutes,
  onNameChange,
  onMinutesChange,
  onSubmit,
  onCancel,
}: {
  kind: TimerKind;
  name: string;
  minutes: string;
  onNameChange: (value: string) => void;
  onMinutesChange: (value: string) => void;
  onSubmit: (event: React.FormEvent<HTMLFormElement>) => void;
  onCancel: () => void;
}) {
  return (
    <form className="timer-create-form" onSubmit={onSubmit}>
      {kind === "focus" && (
        <input
          aria-label="New focus timer name"
          placeholder="Timer name"
          value={name}
          maxLength={100}
          onChange={(event) => onNameChange(event.target.value)}
        />
      )}
      <input
        aria-label="New timer duration in minutes"
        type="number"
        min="1"
        max="1440"
        value={minutes}
        onChange={(event) => onMinutesChange(event.target.value)}
      />
      <span>min</span>
      <button type="submit">Add</button>
      <button type="button" aria-label="Cancel adding timer" onClick={onCancel}>×</button>
    </form>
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
