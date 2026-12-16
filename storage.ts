import type { ReminderTask } from "../types";

const STORAGE_KEY = "sunoremind_tasks_v1";
const PREFS_KEY = "sunoremind_prefs_v1";

export interface AppPreferences {
  soundEnabled: boolean;
  voiceAlertEnabled: boolean;
}

export function loadTasks(): ReminderTask[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveTasks(tasks: ReminderTask[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(tasks));
  } catch {
    // Ignore quota errors
  }
}

export function loadPreferences(): AppPreferences {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) {
      return { soundEnabled: true, voiceAlertEnabled: true };
    }
    const parsed = JSON.parse(raw);
    return {
      soundEnabled: parsed.soundEnabled ?? true,
      voiceAlertEnabled: parsed.voiceAlertEnabled ?? true,
    };
  } catch {
    return { soundEnabled: true, voiceAlertEnabled: true };
  }
}

export function savePreferences(prefs: AppPreferences) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore quota errors
  }
}
