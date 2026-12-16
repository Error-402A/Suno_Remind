let sharedAudioCtx: AudioContext | null = null;
let alarmLoopId: number | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!Ctx) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new Ctx();
  }
  if (sharedAudioCtx.state === "suspended") {
    sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

export function unlockAudio() {
  getAudioContext();
}

export function playAlarmChime() {
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  const notes = [587.33, 739.99, 880, 1174.66]; // D5, F#5, A5, D6 bright bell triad

  notes.forEach((freq, idx) => {
    const start = now + idx * 0.11;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = "triangle";
    osc.frequency.setValueAtTime(freq, start);

    gain.gain.setValueAtTime(0.001, start);
    gain.gain.exponentialRampToValueAtTime(0.24, start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.55);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(start);
    osc.stop(start + 0.6);
  });
}

export function startAlarmLoop() {
  stopAlarmLoop();
  playAlarmChime();
  alarmLoopId = window.setInterval(() => {
    playAlarmChime();
  }, 2400);
}

export function stopAlarmLoop() {
  if (alarmLoopId !== null) {
    window.clearInterval(alarmLoopId);
    alarmLoopId = null;
  }
}

export function speakHinglishReminder(title: string, taskTimeLabel: string) {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(
      `Reminder! 10 minute baad ${taskTimeLabel} par ${title}`
    );
    const voices = window.speechSynthesis.getVoices();
    const indianVoice =
      voices.find((v) => v.lang.toLowerCase().includes("en-in")) ||
      voices.find((v) => v.lang.toLowerCase().includes("hi-in"));
    if (indianVoice) {
      utterance.voice = indianVoice;
      utterance.lang = indianVoice.lang;
    } else {
      utterance.lang = "en-IN";
    }
    utterance.rate = 0.96;
    utterance.pitch = 1.0;
    window.speechSynthesis.speak(utterance);
  } catch {
    // Ignore speech synthesis failures on restricted devices
  }
}

export function triggerSystemNotification(
  title: string,
  taskTimeLabel: string,
  reminderTimeLabel: string
) {
  if (typeof window === "undefined" || !("Notification" in window)) return;
  if (Notification.permission !== "granted") return;

  try {
    const notification = new Notification(`10 min left: ${title}`, {
      body: `Task at ${taskTimeLabel} · Early alert fired at ${reminderTimeLabel}`,
      tag: `sunoremind-${title}-${taskTimeLabel}`,
      requireInteraction: true,
    });
    notification.onclick = () => {
      window.focus();
      notification.close();
    };
  } catch {
    // Some browsers require service worker for notifications; in-app alarm still rings
  }
}
