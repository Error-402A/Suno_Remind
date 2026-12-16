export type TaskCategory =
  | "Fitness"
  | "Study"
  | "Work"
  | "Personal"
  | "Errands"
  | "Health";

export interface ReminderTask {
  id: string;
  title: string;
  transcript: string;
  category: TaskCategory;
  scheduledAt: number;
  reminderAt: number;
  timeInferred: boolean;
  completed: boolean;
  alertFired: boolean;
  snoozedUntil?: number;
  createdAt: number;
}

export interface ParsedTaskPayload {
  title: string;
  category: string;
  localDate: string;
  localTime24: string;
  timeInferred: boolean;
}

export interface ParseResponse {
  transcript: string;
  hinglishConfirmation: string;
  tasks: ParsedTaskPayload[];
}
