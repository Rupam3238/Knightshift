export type Mode = "focus" | "shortBreak" | "longBreak";
export type TimerStatus = "running" | "paused";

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
  endTime: number | null;
  remainingSeconds: number;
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
  endTime: null,
  remainingSeconds: 25 * 60,
  durations: {
    focus: 25 * 60,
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
  if (!isRecord(durations) || !Array.isArray(value.tasks) || !Array.isArray(value.chatMessages)) return false;
  if (
    (value.status !== "running" && value.status !== "paused") ||
    !["focus", "shortBreak", "longBreak"].includes(String(value.mode)) ||
    !(value.endTime === null || (typeof value.endTime === "number" && Number.isFinite(value.endTime))) ||
    typeof value.remainingSeconds !== "number" ||
    !Number.isFinite(value.remainingSeconds) ||
    !Number.isInteger(value.remainingSeconds) ||
    value.remainingSeconds < 0 ||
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

  return value.tasks.length <= 1000 &&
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
