import React from "react";
import { BellRing, Check, Clock } from "lucide-react";
import type { ReminderTask } from "../types";
import { formatClockTime } from "../utils/time";

interface RingingAlertModalProps {
  task: ReminderTask | null;
  onDismiss: (id: string) => void;
  onSnooze: (id: string, minutes: number) => void;
  onComplete: (id: string) => void;
}

export const RingingAlertModal: React.FC<RingingAlertModalProps> = ({
  task,
  onDismiss,
  onSnooze,
  onComplete,
}) => {
  if (!task) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="ringing-alert-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs"
    >
      <div className="w-full max-w-md bg-white border border-[#E5E5E0] rounded-2xl p-6 shadow-2xl">
        <div className="flex items-center gap-3 text-[#EA580C]">
          <div className="w-11 h-11 rounded-xl bg-orange-50 border border-orange-200 flex items-center justify-center shrink-0">
            <BellRing className="w-5 h-5" />
          </div>
          <div>
            <p className="text-xs font-medium text-[#EA580C]">
              10-Minute Early Reminder
            </p>
            <p className="text-xs font-mono tabular-nums text-[#5C5C57]">
              Task starts at {formatClockTime(task.scheduledAt)}
            </p>
          </div>
        </div>

        <h2
          id="ringing-alert-title"
          className="mt-4 text-2xl font-bold text-[#141413] tracking-tight"
        >
          {task.title}
        </h2>
        {task.transcript && (
          <p className="mt-1.5 text-sm text-[#5C5C57]">“{task.transcript}”</p>
        )}

        <div className="mt-6 flex flex-col sm:flex-row gap-2.5">
          <button
            type="button"
            onClick={() => onComplete(task.id)}
            className="flex-1 min-h-[44px] px-4 py-2.5 rounded-xl bg-[#141413] hover:bg-[#2A2A28] text-white text-sm font-medium inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
          >
            <Check className="w-4 h-4" />
            <span>Mark Done</span>
          </button>
          <button
            type="button"
            onClick={() => onSnooze(task.id, 5)}
            className="min-h-[44px] px-4 py-2.5 rounded-xl bg-orange-50 hover:bg-orange-100 text-[#EA580C] border border-orange-200 text-sm font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <Clock className="w-4 h-4" />
            <span>Snooze 5m</span>
          </button>
          <button
            type="button"
            onClick={() => onDismiss(task.id)}
            className="min-h-[44px] px-4 py-2.5 rounded-xl border border-[#E5E5E0] hover:bg-[#F8F8F6] text-[#5C5C57] text-sm font-medium whitespace-nowrap cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      </div>
    </div>
  );
};
