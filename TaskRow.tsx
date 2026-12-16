import React, { useState } from "react";
import {
  Check,
  CalendarPlus,
  ExternalLink,
  Pencil,
  Trash2,
  X,
} from "lucide-react";
import type { ReminderTask } from "../types";
import {
  TEN_MINUTES_MS,
  buildLocalTimestamp,
  formatClockTime,
  formatShortDate,
  toLocalDateInput,
  toLocalTimeInput,
} from "../utils/time";
import { buildGoogleCalendarUrl, downloadTasksICS } from "../utils/calendar";

interface TaskRowProps {
  task: ReminderTask;
  nowMs: number;
  onToggleComplete: (id: string) => void;
  onUpdateTask: (id: string, title: string, scheduledAt: number) => void;
  onDeleteTask: (id: string) => void;
}

export const TaskRow: React.FC<TaskRowProps> = ({
  task,
  nowMs,
  onToggleComplete,
  onUpdateTask,
  onDeleteTask,
}) => {
  const [isEditing, setIsEditing] = useState(false);
  const [editTitle, setEditTitle] = useState(task.title);
  const [editDate, setEditDate] = useState(() => toLocalDateInput(task.scheduledAt));
  const [editTime, setEditTime] = useState(() => toLocalTimeInput(task.scheduledAt));

  const effectiveReminderAt = task.snoozedUntil ?? task.reminderAt;
  const dateLabel = formatShortDate(task.scheduledAt, nowMs);
  const taskTimeLabel = formatClockTime(task.scheduledAt);
  const reminderTimeLabel = formatClockTime(effectiveReminderAt);

  // Explicit status text paired with semantic color (no hue-only signaling, no pills)
  let statusText = "Scheduled";
  let statusClass = "text-[#16A34A]";

  if (task.completed) {
    statusText = "Completed";
    statusClass = "text-[#8A8A82]";
  } else if (nowMs >= task.scheduledAt) {
    statusText = "Past due";
    statusClass = "text-[#DC2626]";
  } else if (nowMs >= effectiveReminderAt) {
    statusText = "10m alert active";
    statusClass = "text-[#DC2626]";
  } else if (effectiveReminderAt - nowMs <= 30 * 60 * 1000) {
    statusText = "Due soon";
    statusClass = "text-[#D97706]";
  }

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = editTitle.trim();
    if (!trimmed) return;
    const nextScheduledAt = buildLocalTimestamp(editDate, editTime);
    onUpdateTask(task.id, trimmed, nextScheduledAt);
    setIsEditing(false);
  };

  if (isEditing) {
    return (
      <form onSubmit={handleSave} className="p-4 sm:p-5 space-y-3 bg-[#F8F8F6]/60">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-[#5C5C57]">
            Edit task (10m early alert updates automatically)
          </span>
          <button
            type="button"
            onClick={() => setIsEditing(false)}
            aria-label="Cancel editing"
            className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-[#5C5C57] hover:text-[#141413] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <input
          type="text"
          value={editTitle}
          onChange={(e) => setEditTitle(e.target.value)}
          className="w-full min-h-[42px] px-3 py-2 text-sm bg-white border border-[#E5E5E0] rounded-xl text-[#141413] focus:outline-none focus:border-[#EA580C]"
        />
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="date"
            value={editDate}
            onChange={(e) => setEditDate(e.target.value)}
            className="min-h-[42px] px-3 py-2 text-xs font-mono bg-white border border-[#E5E5E0] rounded-xl text-[#141413]"
          />
          <input
            type="time"
            value={editTime}
            onChange={(e) => setEditTime(e.target.value)}
            className="min-h-[42px] px-3 py-2 text-xs font-mono bg-white border border-[#E5E5E0] rounded-xl text-[#141413]"
          />
          <span className="text-xs font-mono tabular-nums text-[#5C5C57] ml-1">
            Alert:{" "}
            {formatClockTime(
              buildLocalTimestamp(editDate, editTime) - TEN_MINUTES_MS
            )}
          </span>
          <button
            type="submit"
            className="ml-auto min-h-[42px] px-4 py-2 rounded-xl bg-[#EA580C] hover:bg-[#DC4C06] text-white text-xs font-medium whitespace-nowrap cursor-pointer"
          >
            Save Changes
          </button>
        </div>
      </form>
    );
  }

  return (
    <div className="p-4 sm:px-5 sm:py-4 flex items-start gap-3 hover:bg-[#F8F8F6]/70 transition-colors">
      <button
        type="button"
        onClick={() => onToggleComplete(task.id)}
        aria-label={task.completed ? `Mark ${task.title} incomplete` : `Mark ${task.title} complete`}
        className="min-w-[44px] min-h-[44px] -ml-2 -mt-1 flex items-center justify-center shrink-0 cursor-pointer group"
      >
        <span
          className={`w-5 h-5 rounded-md border flex items-center justify-center transition-colors ${
            task.completed
              ? "bg-[#141413] border-[#141413] text-white"
              : "border-[#C8C8C0] bg-white group-hover:border-[#EA580C]"
          }`}
        >
          {task.completed && <Check className="w-3.5 h-3.5" />}
        </span>
      </button>

      <div className="flex-1 min-w-0">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h3
            className={`text-[15px] font-semibold leading-snug ${
              task.completed ? "line-through text-[#8A8A82]" : "text-[#141413]"
            }`}
          >
            {task.title}
          </h3>
          <span className={`text-xs font-medium whitespace-nowrap ${statusClass}`}>
            {statusText}
          </span>
        </div>

        {/* Unboxed Metadata Line with typographic separators */}
        <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#5C5C57] font-mono tabular-nums">
          <span className="text-[#141413] font-medium">{dateLabel}</span>
          <span aria-hidden="true">·</span>
          <span>Task {taskTimeLabel}</span>
          <span aria-hidden="true">·</span>
          <span className="text-[#EA580C] font-medium">
            Alert {reminderTimeLabel} (-10m)
          </span>
          <span aria-hidden="true">·</span>
          <span className="font-sans text-[#8A8A82]">{task.category}</span>
        </div>

        {task.transcript && task.transcript !== task.title && (
          <p className="mt-1.5 text-xs text-[#8A8A82] truncate">
            “{task.transcript}”
          </p>
        )}

        {/* Row Actions */}
        {!task.completed && (
          <div className="mt-3 flex flex-wrap items-center gap-3 text-xs">
            <button
              type="button"
              onClick={() =>
                downloadTasksICS(
                  [task],
                  `${task.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.ics`
                )
              }
              className="inline-flex items-center gap-1.5 py-1 text-[#141413] hover:text-[#EA580C] font-medium whitespace-nowrap transition-colors cursor-pointer"
            >
              <CalendarPlus className="w-3.5 h-3.5" />
              <span>Phone Calendar (.ics)</span>
            </button>
            <span aria-hidden="true" className="text-[#E5E5E0]">
              |
            </span>
            <a
              href={buildGoogleCalendarUrl(task)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 py-1 text-[#5C5C57] hover:text-[#141413] whitespace-nowrap transition-colors"
            >
              <span>Google Cal</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>
        )}
      </div>

      {/* Edit & Delete Controls */}
      <div className="flex items-center gap-1 shrink-0 -mr-2 -mt-1">
        <button
          type="button"
          onClick={() => {
            setEditTitle(task.title);
            setEditDate(toLocalDateInput(task.scheduledAt));
            setEditTime(toLocalTimeInput(task.scheduledAt));
            setIsEditing(true);
          }}
          aria-label={`Edit ${task.title}`}
          className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-[#8A8A82] hover:text-[#141413] hover:bg-[#F8F8F6] transition-colors cursor-pointer"
        >
          <Pencil className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => onDeleteTask(task.id)}
          aria-label={`Delete ${task.title}`}
          className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-[#8A8A82] hover:text-[#DC2626] hover:bg-red-50 transition-colors cursor-pointer"
        >
          <Trash2 className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};
