export type Mode = "focus" | "shortBreak" | "longBreak";
export type TimerStatus = "running" | "paused";
export type RoomScreen = "focusSelect" | "timer" | "breakSelect";

export interface TimerPreset {
  id: string;
  name: string;
  durationSeconds: number;
}

export interface RoomTask {
  id: string;
  text: string;
  completed: boolean;
}

export interface ChatMessage {
  id: string;
  text: string;
}

export interface RoomState {
  status: TimerStatus;
  mode: Mode;
  screen: RoomScreen;
  endTime: number | null;
  remainingSeconds: number;
  activeTimerName: string;
  activeDurationSeconds: number;
  focusTimers: TimerPreset[];
  breakTimers: TimerPreset[];
  selectedFocusTimerId: string;
  selectedBreakTimerId: string;
  durations: Record<Mode, number>;
  tasks: RoomTask[];
  chatMessages: ChatMessage[];
  notes: string;
  autoStartBreaks: boolean;
  autoStartFocus: boolean;
  soundEnabled: boolean;
}

export const DEFAULT_ROOM_STATE: RoomState = {
  status: "paused",
  mode: "focus",
  screen: "focusSelect",
  endTime: null,
  remainingSeconds: 55 * 60,
  activeTimerName: "Work",
  activeDurationSeconds: 55 * 60,
  focusTimers: [
    { id: "meditation", name: "Meditation", durationSeconds: 5 * 60 },
    { id: "work-55", name: "Work", durationSeconds: 55 * 60 },
    { id: "work-90", name: "Work", durationSeconds: 90 * 60 },
  ],
  breakTimers: [
    { id: "break-5", name: "Break", durationSeconds: 5 * 60 },
    { id: "break-10", name: "Break", durationSeconds: 10 * 60 },
    { id: "break-15", name: "Break", durationSeconds: 15 * 60 },
  ],
  selectedFocusTimerId: "work-55",
  selectedBreakTimerId: "break-15",
  durations: {
    focus: 55 * 60,
    shortBreak: 5 * 60,
    longBreak: 15 * 60,
  },
  tasks: [],
  chatMessages: [],
  notes: "",
  autoStartBreaks: false,
  autoStartFocus: false,
  soundEnabled: true,
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export function isRoomState(value: unknown): value is RoomState {
  if (!isRecord(value)) return false;
  const durations = value.durations;
  if (
    !isRecord(durations) ||
    !Array.isArray(value.focusTimers) ||
    !Array.isArray(value.breakTimers) ||
    !Array.isArray(value.tasks) ||
    !Array.isArray(value.chatMessages)
  ) return false;
  if (
    (value.status !== "running" && value.status !== "paused") ||
    !["focus", "shortBreak", "longBreak"].includes(String(value.mode)) ||
    !["focusSelect", "timer", "breakSelect"].includes(String(value.screen)) ||
    !(value.endTime === null || (typeof value.endTime === "number" && Number.isFinite(value.endTime))) ||
    typeof value.remainingSeconds !== "number" ||
    !Number.isFinite(value.remainingSeconds) ||
    !Number.isInteger(value.remainingSeconds) ||
    value.remainingSeconds < 0 ||
    typeof value.activeTimerName !== "string" ||
    value.activeTimerName.length > 100 ||
    typeof value.activeDurationSeconds !== "number" ||
    !Number.isInteger(value.activeDurationSeconds) ||
    value.activeDurationSeconds < 60 ||
    value.activeDurationSeconds > 24 * 60 * 60 ||
    typeof value.selectedFocusTimerId !== "string" ||
    typeof value.selectedBreakTimerId !== "string" ||
    (value.status === "running" && value.endTime === null) ||
    (value.status === "paused" && value.endTime !== null) ||
    typeof value.notes !== "string" ||
    value.notes.length > 20000 ||
    typeof value.autoStartBreaks !== "boolean" ||
    typeof value.autoStartFocus !== "boolean" ||
    typeof value.soundEnabled !== "boolean"
  ) {
    return false;
  }

  const modes: Mode[] = ["focus", "shortBreak", "longBreak"];
  if (
    modes.some(
      (mode) =>
        typeof durations[mode] !== "number" ||
        !Number.isInteger(durations[mode]) ||
        durations[mode] < 60 ||
        durations[mode] > 24 * 60 * 60,
    )
  ) {
    return false;
  }

  const isTimerList = (timers: unknown[]) =>
    timers.length > 0 &&
    timers.length <= 100 &&
    timers.every(
      (timer) =>
        isRecord(timer) &&
        typeof timer.id === "string" &&
        typeof timer.name === "string" &&
        timer.name.length <= 100 &&
        typeof timer.durationSeconds === "number" &&
        Number.isInteger(timer.durationSeconds) &&
        timer.durationSeconds >= 60 &&
        timer.durationSeconds <= 24 * 60 * 60,
    );

  return isTimerList(value.focusTimers) &&
    isTimerList(value.breakTimers) &&
    value.focusTimers.some((timer) => isRecord(timer) && timer.id === value.selectedFocusTimerId) &&
    value.breakTimers.some((timer) => isRecord(timer) && timer.id === value.selectedBreakTimerId) &&
    value.tasks.length <= 1000 &&
    value.chatMessages.length <= 100 &&
    value.tasks.every(
    (task) =>
      isRecord(task) &&
      typeof task.id === "string" &&
      typeof task.text === "string" &&
      task.text.length <= 500 &&
      typeof task.completed === "boolean",
  ) && value.chatMessages.every(
    (message) =>
      isRecord(message) &&
      typeof message.id === "string" &&
      typeof message.text === "string" &&
      message.text.length <= 500,
  );
}

export function normalizeRoomState(value: unknown): RoomState | null {
  if (!isRecord(value)) return null;
  if (isRoomState(value)) return value;

  const legacyDurations = isRecord(value.durations) ? value.durations : {};
  const durations = {
    focus: typeof legacyDurations.focus === "number" ? legacyDurations.focus : DEFAULT_ROOM_STATE.durations.focus,
    shortBreak:
      typeof legacyDurations.shortBreak === "number"
        ? legacyDurations.shortBreak
        : DEFAULT_ROOM_STATE.durations.shortBreak,
    longBreak:
      typeof legacyDurations.longBreak === "number"
        ? legacyDurations.longBreak
        : DEFAULT_ROOM_STATE.durations.longBreak,
  };
  const legacyMode: Mode =
    value.mode === "shortBreak" || value.mode === "longBreak" ? value.mode : "focus";
  const remainingSeconds =
    typeof value.remainingSeconds === "number" ? value.remainingSeconds : DEFAULT_ROOM_STATE.remainingSeconds;
  const screen =
    value.screen === "focusSelect" || value.screen === "timer" || value.screen === "breakSelect"
      ? value.screen
      : value.status === "running" || legacyMode !== "focus" || remainingSeconds < durations.focus
        ? "timer"
        : "focusSelect";
  const focusTimers: unknown[] = Array.isArray(value.focusTimers)
    ? value.focusTimers
    : structuredClone(DEFAULT_ROOM_STATE.focusTimers);
  if (
    !Array.isArray(value.focusTimers) &&
    !focusTimers.some((timer) => isRecord(timer) && timer.durationSeconds === durations.focus)
  ) {
    focusTimers.push({
      id: `legacy-focus-${durations.focus}`,
      name: durations.focus === 5 * 60 ? "Meditation" : "Work",
      durationSeconds: durations.focus,
    });
  }
  const selectedFocus =
    typeof value.selectedFocusTimerId === "string"
      ? value.selectedFocusTimerId
      : focusTimers.find((timer) => isRecord(timer) && timer.durationSeconds === durations.focus);
  const selectedFocusTimerId =
    typeof selectedFocus === "string"
      ? selectedFocus
      : isRecord(selectedFocus) && typeof selectedFocus.id === "string"
        ? selectedFocus.id
        : "work-55";

  const normalized: unknown = {
    ...DEFAULT_ROOM_STATE,
    ...value,
    screen,
    durations,
    activeTimerName:
      typeof value.activeTimerName === "string"
        ? value.activeTimerName
        : legacyMode === "focus"
          ? durations.focus === 5 * 60 ? "Meditation" : "Work"
          : "Break",
    activeDurationSeconds:
      typeof value.activeDurationSeconds === "number" ? value.activeDurationSeconds : durations[legacyMode],
    focusTimers,
    breakTimers: Array.isArray(value.breakTimers) ? value.breakTimers : structuredClone(DEFAULT_ROOM_STATE.breakTimers),
    selectedFocusTimerId,
    selectedBreakTimerId:
      typeof value.selectedBreakTimerId === "string" ? value.selectedBreakTimerId : "break-15",
  };

  return isRoomState(normalized) ? normalized : null;
}
