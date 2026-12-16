import { useEffect, useMemo, useState } from "react";
import {
  Bell,
  BellOff,
  CalendarPlus,
  Search,
  Volume2,
  VolumeX,
  Mic,
} from "lucide-react";
import type { ParseResponse, ReminderTask, TaskCategory } from "./types";
import {
  TEN_MINUTES_MS,
  buildLocalTimestamp,
  formatClockTime,
  formatCountdown,
  formatShortDate,
  isSameLocalDay,
} from "./utils/time";
import {
  playAlarmChime,
  speakHinglishReminder,
  startAlarmLoop,
  stopAlarmLoop,
  triggerSystemNotification,
  unlockAudio,
} from "./utils/alarm";
import { downloadTasksICS } from "./utils/calendar";
import {
  loadPreferences,
  loadTasks,
  savePreferences,
  saveTasks,
} from "./utils/storage";
import { VoiceStudio } from "./components/VoiceStudio";
import { TaskRow } from "./components/TaskRow";
import { RingingAlertModal } from "./components/RingingAlertModal";

type FilterTab = "all" | "today" | "upcoming" | "done";

const VALID_CATEGORIES = new Set<TaskCategory>([
  "Fitness",
  "Study",
  "Work",
  "Personal",
  "Errands",
  "Health",
]);

function normalizeCategory(raw: string): TaskCategory {
  return VALID_CATEGORIES.has(raw as TaskCategory)
    ? (raw as TaskCategory)
    : "Personal";
}

export default function App() {
  const [tasks, setTasks] = useState<ReminderTask[]>(() => loadTasks());
  const [prefs, setPrefs] = useState(() => loadPreferences());
  const [filter, setFilter] = useState<FilterTab>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [ringingTaskId, setRingingTaskId] = useState<string | null>(null);
  const [lastTranscript, setLastTranscript] = useState<string | null>(null);
  const [lastConfirmation, setLastConfirmation] = useState<string | null>(null);
  const [notifPermission, setNotifPermission] = useState<NotificationPermission | "unsupported">(() => {
    if (typeof window === "undefined" || !("Notification" in window)) {
      return "unsupported";
    }
    return Notification.permission;
  });

  // Persist tasks and preferences
  useEffect(() => {
    saveTasks(tasks);
  }, [tasks]);

  useEffect(() => {
    savePreferences(prefs);
  }, [prefs]);

  // 1-second precision clock & 10-minute-before reminder engine
  useEffect(() => {
    const id = window.setInterval(() => {
      const current = Date.now();
      setNowMs(current);

      setTasks((prev) => {
        let triggeredTask: ReminderTask | null = null;
        let changed = false;

        const next = prev.map((task) => {
          if (task.completed) return task;
          const dueAt = task.snoozedUntil ?? task.reminderAt;
          const isSnoozedTrigger =
            task.snoozedUntil !== undefined && current >= task.snoozedUntil;
          const isInitialTrigger =
            task.snoozedUntil === undefined &&
            !task.alertFired &&
            current >= dueAt &&
            task.scheduledAt > current - 15 * 60 * 1000;

          if (!triggeredTask && (isSnoozedTrigger || isInitialTrigger)) {
            triggeredTask = task;
            changed = true;
            return {
              ...task,
              alertFired: true,
              snoozedUntil: undefined,
            };
          }
          return task;
        });

        if (triggeredTask) {
          const fired: ReminderTask = triggeredTask;
          setRingingTaskId(fired.id);
          const taskTimeStr = formatClockTime(fired.scheduledAt);
          const reminderTimeStr = formatClockTime(fired.reminderAt);

          if (prefs.soundEnabled) {
            startAlarmLoop();
          }
          if (prefs.voiceAlertEnabled) {
            speakHinglishReminder(fired.title, taskTimeStr);
          }
          triggerSystemNotification(fired.title, taskTimeStr, reminderTimeStr);
        }

        return changed ? next : prev;
      });
    }, 1000);

    return () => window.clearInterval(id);
  }, [prefs.soundEnabled, prefs.voiceAlertEnabled]);

  const handleParsedVoice = (data: ParseResponse) => {
    const createdNow = Date.now();
    const newTasks: ReminderTask[] = data.tasks.map((item) => {
      const scheduledAt = buildLocalTimestamp(item.localDate, item.localTime24);
      const reminderAt = scheduledAt - TEN_MINUTES_MS;
      return {
        id:
          typeof crypto !== "undefined" && "randomUUID" in crypto
            ? crypto.randomUUID()
            : `${createdNow}-${Math.random().toString(36).slice(2, 8)}`,
        title: item.title,
        transcript: data.transcript,
        category: normalizeCategory(item.category),
        scheduledAt,
        reminderAt,
        timeInferred: Boolean(item.timeInferred),
        completed: false,
        alertFired: scheduledAt < createdNow,
        createdAt: createdNow,
      };
    });

    setTasks((prev) => [...newTasks, ...prev]);
    setLastTranscript(data.transcript);
    setLastConfirmation(data.hinglishConfirmation);
  };

  const handleToggleComplete = (id: string) => {
    if (ringingTaskId === id) {
      stopAlarmLoop();
      setRingingTaskId(null);
    }
    setTasks((prev) =>
      prev.map((t) =>
        t.id === id
          ? { ...t, completed: !t.completed, snoozedUntil: undefined }
          : t
      )
    );
  };

  const handleUpdateTask = (id: string, title: string, scheduledAt: number) => {
    const reminderAt = scheduledAt - TEN_MINUTES_MS;
    setTasks((prev) =>
      prev.map((t) =>
        t.id === id
          ? {
              ...t,
              title,
              scheduledAt,
              reminderAt,
              alertFired: scheduledAt < Date.now(),
              snoozedUntil: undefined,
            }
          : t
      )
    );
  };

  const handleDeleteTask = (id: string) => {
    if (ringingTaskId === id) {
      stopAlarmLoop();
      setRingingTaskId(null);
    }
    setTasks((prev) => prev.filter((t) => t.id !== id));
  };

  const handleDismissAlarm = () => {
    stopAlarmLoop();
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    setRingingTaskId(null);
  };

  const handleSnoozeAlarm = (id: string, minutes: number) => {
    stopAlarmLoop();
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    setRingingTaskId(null);
    const nextAt = Date.now() + minutes * 60 * 1000;
    setTasks((prev) =>
      prev.map((t) => (t.id === id ? { ...t, snoozedUntil: nextAt } : t))
    );
  };

  const handleEnableNotifications = async () => {
    unlockAudio();
    if (typeof window === "undefined" || !("Notification" in window)) return;
    try {
      const result = await Notification.requestPermission();
      setNotifPermission(result);
      if (result === "granted") {
        playAlarmChime();
      }
    } catch {
      // Ignore permission rejection
    }
  };

  const handleTestAlarm = () => {
    unlockAudio();
    playAlarmChime();
    if (prefs.voiceAlertEnabled) {
      speakHinglishReminder("Running jana hai", "8:00 AM");
    }
    if (notifPermission === "granted") {
      triggerSystemNotification("Test: Running jana hai", "8:00 AM", "7:50 AM");
    }
  };

  const sortedTasks = useMemo(() => {
    return [...tasks].sort((a, b) => {
      if (a.completed !== b.completed) return a.completed ? 1 : -1;
      return a.scheduledAt - b.scheduledAt;
    });
  }, [tasks]);

  const filteredTasks = useMemo(() => {
    return sortedTasks.filter((task) => {
      if (filter === "today") {
        if (task.completed || !isSameLocalDay(task.scheduledAt, nowMs)) return false;
      } else if (filter === "upcoming") {
        if (task.completed) return false;
      } else if (filter === "done") {
        if (!task.completed) return false;
      }

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          task.title.toLowerCase().includes(q) ||
          task.transcript.toLowerCase().includes(q) ||
          task.category.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [sortedTasks, filter, searchQuery, nowMs]);

  const activeTasks = useMemo(
    () => sortedTasks.filter((t) => !t.completed),
    [sortedTasks]
  );

  const nextUpcomingTask = useMemo(() => {
    return activeTasks.find((t) => (t.snoozedUntil ?? t.reminderAt) > nowMs) ?? null;
  }, [activeTasks, nowMs]);

  const ringingTask = useMemo(
    () => tasks.find((t) => t.id === ringingTaskId) ?? null,
    [tasks, ringingTaskId]
  );

  const activeCount = activeTasks.length;
  const doneCount = tasks.length - activeCount;

  return (
    <div className="min-h-screen bg-[#F8F8F6] text-[#141413] flex flex-col">
      {/* Top Bar Contract: 3 zones separated by gap-8 */}
      <header className="sticky top-0 z-30 bg-[#F8F8F6]/90 backdrop-blur-md border-b border-[#E5E5E0]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-8">
          <a
            href="#top"
            className="font-display text-xl font-bold tracking-tight text-[#141413] whitespace-nowrap shrink-0"
          >
            SunoRemind
          </a>

          <nav
            aria-label="Task filters"
            className="hidden md:flex items-center gap-6 text-sm font-medium text-[#5C5C57]"
          >
            <button
              type="button"
              onClick={() => setFilter("all")}
              className={`py-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                filter === "all"
                  ? "text-[#141413] underline underline-offset-8 decoration-[#EA580C] decoration-2"
                  : "hover:text-[#141413]"
              }`}
            >
              All Tasks
            </button>
            <button
              type="button"
              onClick={() => setFilter("today")}
              className={`py-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                filter === "today"
                  ? "text-[#141413] underline underline-offset-8 decoration-[#EA580C] decoration-2"
                  : "hover:text-[#141413]"
              }`}
            >
              Today
            </button>
            <button
              type="button"
              onClick={() => setFilter("upcoming")}
              className={`py-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                filter === "upcoming"
                  ? "text-[#141413] underline underline-offset-8 decoration-[#EA580C] decoration-2"
                  : "hover:text-[#141413]"
              }`}
            >
              Upcoming
            </button>
            <button
              type="button"
              onClick={() => setFilter("done")}
              className={`py-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                filter === "done"
                  ? "text-[#141413] underline underline-offset-8 decoration-[#EA580C] decoration-2"
                  : "hover:text-[#141413]"
              }`}
            >
              Completed
            </button>
          </nav>

          <div className="shrink-0">
            <button
              type="button"
              onClick={
                notifPermission === "granted"
                  ? handleTestAlarm
                  : handleEnableNotifications
              }
              className={`min-h-[40px] px-4 py-2 rounded-xl text-xs font-medium inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                notifPermission === "granted"
                  ? "bg-white border border-[#E5E5E0] text-[#141413] hover:bg-[#F8F8F6]"
                  : "bg-[#141413] hover:bg-[#2A2A28] text-white"
              }`}
            >
              <Bell className="w-3.5 h-3.5" />
              <span>
                {notifPermission === "granted"
                  ? "Alerts Active"
                  : "Enable Alerts"}
              </span>
            </button>
          </div>
        </div>
      </header>

      {/* Main 2-Column Workspace */}
      <main
        id="top"
        className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 lg:py-8 grid grid-cols-1 lg:grid-cols-12 gap-8 items-start"
      >
        {/* Left Column: Voice Studio & Early Alarm Monitor */}
        <div className="lg:col-span-5 space-y-6">
          <VoiceStudio
            onParsed={handleParsedVoice}
            lastTranscript={lastTranscript}
            lastConfirmation={lastConfirmation}
          />

          {/* Next 10-Min Early Alarm Panel */}
          <section className="bg-white border border-[#E5E5E0] rounded-2xl p-6">
            <div className="flex items-center justify-between gap-4">
              <h2 className="text-base font-bold text-[#141413]">
                Next Early Alarm (-10m)
              </h2>
              <button
                type="button"
                onClick={handleTestAlarm}
                className="min-h-[36px] px-3 py-1.5 rounded-lg border border-[#E5E5E0] hover:bg-[#F8F8F6] text-xs font-medium text-[#141413] whitespace-nowrap transition-colors cursor-pointer"
              >
                Test Alarm
              </button>
            </div>

            {nextUpcomingTask ? (
              <div className="mt-4 pt-4 border-t border-[#E5E5E0]">
                <div className="flex items-baseline justify-between gap-4">
                  <p className="text-sm font-semibold text-[#141413] truncate">
                    {nextUpcomingTask.title}
                  </p>
                  <span className="font-mono tabular-nums text-lg font-semibold text-[#EA580C] whitespace-nowrap">
                    {formatCountdown(
                      nextUpcomingTask.snoozedUntil ?? nextUpcomingTask.reminderAt,
                      nowMs
                    )}
                  </span>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs font-mono tabular-nums text-[#5C5C57]">
                  <span>
                    {formatShortDate(nextUpcomingTask.scheduledAt, nowMs)}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    Alert{" "}
                    {formatClockTime(
                      nextUpcomingTask.snoozedUntil ?? nextUpcomingTask.reminderAt
                    )}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    Task {formatClockTime(nextUpcomingTask.scheduledAt)}
                  </span>
                </div>
              </div>
            ) : (
              <p className="mt-3 text-xs text-[#8A8A82]">
                No upcoming alarms scheduled yet. Record or type a Hinglish task above.
              </p>
            )}

            {/* Sound & Voice Alert Toggles */}
            <div className="mt-5 pt-4 border-t border-[#E5E5E0] flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    unlockAudio();
                    setPrefs((p) => ({ ...p, soundEnabled: !p.soundEnabled }));
                  }}
                  className="min-h-[40px] px-3 py-1.5 rounded-lg bg-[#F8F8F6] hover:bg-[#EFEFEA] text-xs font-medium text-[#141413] inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  {prefs.soundEnabled ? (
                    <Volume2 className="w-3.5 h-3.5 text-[#16A34A]" />
                  ) : (
                    <VolumeX className="w-3.5 h-3.5 text-[#8A8A82]" />
                  )}
                  <span>
                    Chime {prefs.soundEnabled ? "On" : "Muted"}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    setPrefs((p) => ({
                      ...p,
                      voiceAlertEnabled: !p.voiceAlertEnabled,
                    }))
                  }
                  className="min-h-[40px] px-3 py-1.5 rounded-lg bg-[#F8F8F6] hover:bg-[#EFEFEA] text-xs font-medium text-[#141413] inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  {prefs.voiceAlertEnabled ? (
                    <Bell className="w-3.5 h-3.5 text-[#16A34A]" />
                  ) : (
                    <BellOff className="w-3.5 h-3.5 text-[#8A8A82]" />
                  )}
                  <span>
                    Voice {prefs.voiceAlertEnabled ? "On" : "Off"}
                  </span>
                </button>
              </div>
            </div>

            <p className="mt-4 text-xs text-[#8A8A82] leading-relaxed">
              Want OS-level phone clock/calendar alerts even when the browser is closed? Tap{" "}
              <span className="text-[#141413] font-medium">Phone Calendar (.ics)</span>{" "}
              on any task to sync a native 10-minute-before alert.
            </p>
          </section>
        </div>

        {/* Right Column: Hinglish To-Do & Early Reminder Timeline */}
        <section className="lg:col-span-7 space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <h2 className="text-xl font-bold tracking-tight text-[#141413]">
                Aapki To-Do List
              </h2>
              <div className="mt-1 flex items-center gap-2 text-xs text-[#5C5C57] tabular-nums">
                <span>{activeCount} upcoming</span>
                <span aria-hidden="true">·</span>
                <span>{doneCount} completed</span>
              </div>
            </div>

            {activeTasks.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  downloadTasksICS(activeTasks, "sunoremind-all-tasks.ics")
                }
                className="min-h-[40px] px-3.5 py-2 rounded-xl bg-white border border-[#E5E5E0] hover:bg-[#F8F8F6] text-xs font-medium text-[#141413] inline-flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer"
              >
                <CalendarPlus className="w-4 h-4 text-[#EA580C]" />
                <span>Sync All to Phone (.ics)</span>
              </button>
            )}
          </div>

          {/* Interactive Filter Tabs (mobile + desktop) & Search */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div
              role="tablist"
              aria-label="Filter tasks"
              className="flex items-center gap-1 p-1 bg-[#EFEFEA] rounded-xl w-fit"
            >
              {(
                [
                  { id: "all", label: "All" },
                  { id: "today", label: "Today" },
                  { id: "upcoming", label: "Upcoming" },
                  { id: "done", label: "Done" },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={filter === tab.id}
                  onClick={() => setFilter(tab.id)}
                  className={`min-h-[36px] px-3 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap transition-colors cursor-pointer ${
                    filter === tab.id
                      ? "bg-white text-[#141413] shadow-xs"
                      : "text-[#5C5C57] hover:text-[#141413]"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="relative flex-1 sm:max-w-xs">
              <Search className="w-4 h-4 text-[#8A8A82] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search tasks..."
                className="w-full min-h-[40px] pl-9 pr-3 py-1.5 text-xs bg-white border border-[#E5E5E0] rounded-xl text-[#141413] placeholder:text-[#8A8A82] focus:outline-none focus:border-[#EA580C]"
              />
            </div>
          </div>

          {/* Flat Single-Elevation Task Container */}
          <div className="bg-white border border-[#E5E5E0] rounded-2xl overflow-hidden">
            {filteredTasks.length > 0 ? (
              <div className="divide-y divide-[#E5E5E0]">
                {filteredTasks.map((task) => (
                  <TaskRow
                    key={task.id}
                    task={task}
                    nowMs={nowMs}
                    onToggleComplete={handleToggleComplete}
                    onUpdateTask={handleUpdateTask}
                    onDeleteTask={handleDeleteTask}
                  />
                ))}
              </div>
            ) : (
              <div className="px-6 py-14 text-center max-w-sm mx-auto">
                <div className="w-12 h-12 rounded-2xl bg-[#F8F8F6] border border-[#E5E5E0] flex items-center justify-center mx-auto text-[#8A8A82]">
                  <Mic className="w-5 h-5" />
                </div>
                <h3 className="mt-4 text-base font-bold text-[#141413]">
                  {tasks.length === 0
                    ? "Abhi koi task nahi hai"
                    : "No matching tasks"}
                </h3>
                <p className="mt-1.5 text-xs text-[#5C5C57] leading-relaxed">
                  {tasks.length === 0
                    ? "Mic dabaiye aur boliye — jaise “Mujhe 8 bje running jana hai” ya “18 December ko 4 bje meeting hai”. Alert exact 10 min pehle set ho jayega."
                    : "Try switching your filter tab or clearing the search box."}
                </p>
                {filter !== "all" && tasks.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setFilter("all");
                      setSearchQuery("");
                    }}
                    className="mt-4 min-h-[40px] px-4 py-2 rounded-xl bg-[#141413] text-white text-xs font-medium cursor-pointer"
                  >
                    Show All Tasks
                  </button>
                )}
              </div>
            )}
          </div>
        </section>
      </main>

      <RingingAlertModal
        task={ringingTask}
        onDismiss={handleDismissAlarm}
        onSnooze={handleSnoozeAlarm}
        onComplete={handleToggleComplete}
      />
    </div>
  );
}
