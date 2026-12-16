import React, { useEffect, useRef, useState } from "react";
import { Mic, Square, Send, X, Loader2, ArrowUpRight } from "lucide-react";
import type { ParseResponse } from "../types";
import { getLocalContext } from "../utils/time";
import { unlockAudio } from "../utils/alarm";

interface VoiceStudioProps {
  onParsed: (data: ParseResponse) => void;
  lastTranscript: string | null;
  lastConfirmation: string | null;
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionErrorEventLike {
  error?: string;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  onspeechstart: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

const SAMPLE_PHRASES = [
  "Mujhe 8 bje running jana hai remind me",
  "Mujhe 7 bje se pdhai krna hai remind me",
  "Mujhe 18 December ko 4 bje meeting hai",
];

function pickSupportedMimeType(): string {
  const candidates = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/mp4",
    "audio/ogg;codecs=opus",
  ];
  for (const type of candidates) {
    if (
      typeof MediaRecorder !== "undefined" &&
      MediaRecorder.isTypeSupported(type)
    ) {
      return type;
    }
  }
  return "";
}

function getSpeechRecognitionCtor():
  | (new () => SpeechRecognitionLike)
  | null {
  if (typeof window === "undefined") return null;
  const win = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionLike;
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
  };
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = reader.result;
      if (typeof result !== "string") {
        reject(new Error("Could not read recorded audio."));
        return;
      }
      const commaIdx = result.indexOf(",");
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error("Failed to read audio stream."));
    reader.readAsDataURL(blob);
  });
}

async function fetchWithTimeout(
  url: string,
  options: RequestInit,
  timeoutMs = 20000
): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    window.clearTimeout(timer);
  }
}

export const VoiceStudio: React.FC<VoiceStudioProps> = ({
  onParsed,
  lastTranscript,
  lastConfirmation,
}) => {
  const [isRecording, setIsRecording] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [recordingSec, setRecordingSec] = useState(0);
  const [liveCaption, setLiveCaption] = useState("");
  const [levels, setLevels] = useState<number[]>(() => Array(20).fill(0.14));
  const [textInput, setTextInput] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const modeRef = useRef<"idle" | "speech" | "audio">("idle");
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const liveTranscriptRef = useRef<string>("");
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const cancelledRef = useRef(false);
  const submittedRef = useRef(false);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);
  const pulseTimerRef = useRef<number | null>(null);
  const silenceTimerRef = useRef<number | null>(null);

  const cleanupMedia = () => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (pulseTimerRef.current !== null) {
      window.clearInterval(pulseTimerRef.current);
      pulseTimerRef.current = null;
    }
    if (silenceTimerRef.current !== null) {
      window.clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
    if (recognitionRef.current) {
      const rec = recognitionRef.current;
      recognitionRef.current = null;
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      rec.onspeechstart = null;
      try {
        rec.abort();
      } catch {
        // Ignore already stopped recognition
      }
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    modeRef.current = "idle";
    setLevels(Array(20).fill(0.14));
  };

  useEffect(() => {
    return () => {
      cleanupMedia();
    };
  }, []);

  const submitTextCommand = async (rawText: string, clearInput = false) => {
    const trimmed = rawText.trim();
    if (!trimmed) return;

    unlockAudio();
    setIsProcessing(true);
    setErrorMsg(null);
    try {
      const ctx = getLocalContext();
      const res = await fetchWithTimeout(
        "/api/parse-text",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            text: trimmed,
            ...ctx,
          }),
        },
        20000
      );
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Could not parse Hinglish task.");
      }
      if (clearInput) {
        setTextInput("");
      }
      onParsed(data as ParseResponse);
    } catch (err: unknown) {
      if (err instanceof Error && err.name === "AbortError") {
        setErrorMsg("Request timed out. Please try again.");
      } else {
        setErrorMsg(err instanceof Error ? err.message : "Failed to add task.");
      }
    } finally {
      setIsProcessing(false);
    }
  };

  const submitVoiceBlob = async (blob: Blob, mimeType: string) => {
    setIsProcessing(true);
    setErrorMsg(null);
    try {
      const audioBase64 = await blobToBase64(blob);
      const ctx = getLocalContext();
      const res = await fetchWithTimeout(
        "/api/parse-voice",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            audioBase64,
            mimeType: mimeType.split(";")[0] || "audio/webm",
            ...ctx,
          }),
        },
        25000
      );
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Could not understand audio.");
      }
      if (!data.tasks || data.tasks.length === 0) {
        setErrorMsg("Aawaz clear nahi thi — dobara boliye ya neeche type karein.");
        return;
      }
      onParsed(data as ParseResponse);
    } catch (err: unknown) {
      if (err instanceof Error && err.name === "AbortError") {
        setErrorMsg(
          "Voice upload took too long. Please try speaking again or type below."
        );
      } else {
        setErrorMsg(
          err instanceof Error ? err.message : "Voice processing failed."
        );
      }
    } finally {
      setIsProcessing(false);
    }
  };

  const startAudioRecorderFallback = async () => {
    if (
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === "undefined"
    ) {
      cleanupMedia();
      setIsRecording(false);
      setErrorMsg(
        "Microphone recording is unavailable in this browser. Type your Hinglish task below instead."
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      modeRef.current = "audio";

      const mimeType = pickSupportedMimeType();
      const recorderOptions: MediaRecorderOptions = mimeType
        ? { mimeType, audioBitsPerSecond: 16000 }
        : { audioBitsPerSecond: 16000 };
      const recorder = new MediaRecorder(stream, recorderOptions);

      chunksRef.current = [];
      cancelledRef.current = false;
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          chunksRef.current.push(event.data);
        }
      };

      recorder.onstop = () => {
        const finalMime = recorder.mimeType || mimeType || "audio/webm";
        const recordedChunks = chunksRef.current;
        cleanupMedia();
        setIsRecording(false);
        setRecordingSec(0);
        setLiveCaption("");

        if (cancelledRef.current || recordedChunks.length === 0) {
          return;
        }
        const audioBlob = new Blob(recordedChunks, { type: finalMime });
        void submitVoiceBlob(audioBlob, finalMime);
      };

      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (Ctx) {
        const audioCtx = new Ctx();
        audioCtxRef.current = audioCtx;
        const source = audioCtx.createMediaStreamSource(stream);
        const analyser = audioCtx.createAnalyser();
        analyser.fftSize = 64;
        source.connect(analyser);
        const dataArray = new Uint8Array(analyser.frequencyBinCount);

        const updateBars = () => {
          analyser.getByteFrequencyData(dataArray);
          const next = Array.from({ length: 20 }, (_, i) => {
            const val = dataArray[i % dataArray.length] ?? 0;
            return Math.max(0.14, Math.min(1, val / 180));
          });
          setLevels(next);
          rafRef.current = requestAnimationFrame(updateBars);
        };
        updateBars();
      }

      recorder.start(250);
      setIsRecording(true);
      setRecordingSec(0);
      if (timerRef.current === null) {
        timerRef.current = window.setInterval(() => {
          setRecordingSec((s) => s + 1);
        }, 1000);
      }
    } catch {
      cleanupMedia();
      setIsRecording(false);
      setErrorMsg(
        "Microphone permission blocked. Allow mic access or type your Hinglish reminder below."
      );
    }
  };

  const finalizeSpeechSession = () => {
    if (submittedRef.current) return;
    submittedRef.current = true;
    const spoken = liveTranscriptRef.current.trim();
    cleanupMedia();
    setIsRecording(false);
    setRecordingSec(0);
    setLiveCaption("");

    if (cancelledRef.current) return;
    if (spoken.length >= 2) {
      void submitTextCommand(spoken, false);
    } else {
      setErrorMsg("Kuch sunai nahi diya — mic dabake dobara boliye.");
    }
  };

  const startRecording = async () => {
    unlockAudio();
    setErrorMsg(null);
    setLiveCaption("");
    liveTranscriptRef.current = "";
    cancelledRef.current = false;
    submittedRef.current = false;

    const SpeechCtor = getSpeechRecognitionCtor();

    // Run SpeechRecognition WITHOUT opening getUserMedia simultaneously,
    // so Android Chrome does not lock the microphone hardware.
    if (SpeechCtor) {
      try {
        const recognition = new SpeechCtor();
        recognition.lang = "en-IN";
        recognition.continuous = true;
        recognition.interimResults = true;
        modeRef.current = "speech";
        recognitionRef.current = recognition;

        let finalized = "";
        let activePulse = 0.28;

        recognition.onspeechstart = () => {
          activePulse = 0.78;
        };

        recognition.onresult = (event) => {
          let interim = "";
          let hasFinalChunk = false;
          for (let i = event.resultIndex; i < event.results.length; i++) {
            const part = event.results[i]?.[0]?.transcript ?? "";
            if (event.results[i]?.isFinal) {
              finalized += `${part} `;
              hasFinalChunk = true;
            } else {
              interim += part;
            }
          }
          const combined = `${finalized}${interim}`.trim();
          liveTranscriptRef.current = combined;
          setLiveCaption(combined);
          activePulse = 0.92;

          // Auto-submit shortly after user finishes speaking a complete sentence
          if (silenceTimerRef.current !== null) {
            window.clearTimeout(silenceTimerRef.current);
          }
          if (combined.length >= 3) {
            silenceTimerRef.current = window.setTimeout(
              () => {
                finalizeSpeechSession();
              },
              hasFinalChunk ? 1100 : 1800
            );
          }
        };

        recognition.onerror = (ev) => {
          const errCode = ev?.error || "";
          if (errCode === "no-speech") {
            return;
          }
          // Fall back seamlessly to MediaRecorder if native speech service fails
          if (!liveTranscriptRef.current.trim() && !cancelledRef.current) {
            cleanupMedia();
            void startAudioRecorderFallback();
          }
        };

        recognition.onend = () => {
          if (
            modeRef.current === "speech" &&
            !cancelledRef.current &&
            !submittedRef.current
          ) {
            finalizeSpeechSession();
          }
        };

        recognition.start();
        setIsRecording(true);
        setRecordingSec(0);
        timerRef.current = window.setInterval(() => {
          setRecordingSec((s) => s + 1);
        }, 1000);
        pulseTimerRef.current = window.setInterval(() => {
          activePulse = Math.max(0.24, activePulse * 0.85);
          setLevels(
            Array.from({ length: 20 }, (_, i) => {
              const wave = Math.sin(Date.now() / 120 + i * 0.55) * 0.2 + 0.8;
              return Math.max(0.16, Math.min(1, activePulse * wave));
            })
          );
        }, 90);
        return;
      } catch {
        cleanupMedia();
      }
    }

    await startAudioRecorderFallback();
  };

  const stopRecording = () => {
    if (modeRef.current === "speech") {
      finalizeSpeechSession();
      return;
    }
    if (
      mediaRecorderRef.current &&
      mediaRecorderRef.current.state !== "inactive"
    ) {
      mediaRecorderRef.current.stop();
    }
  };

  const cancelRecording = () => {
    cancelledRef.current = true;
    liveTranscriptRef.current = "";
    if (modeRef.current === "speech") {
      cleanupMedia();
      setIsRecording(false);
      setRecordingSec(0);
      setLiveCaption("");
      return;
    }
    if (
      mediaRecorderRef.current &&
      mediaRecorderRef.current.state !== "inactive"
    ) {
      mediaRecorderRef.current.stop();
    }
  };

  const formattedSec = `${String(Math.floor(recordingSec / 60)).padStart(
    2,
    "0"
  )}:${String(recordingSec % 60).padStart(2, "0")}`;

  return (
    <section className="bg-white border border-[#E5E5E0] rounded-2xl p-6">
      <div className="space-y-2">
        <h1 className="text-2xl sm:text-[28px] leading-tight font-bold tracking-tight text-[#141413] text-balance">
          Bolo, aur 10 min pehle yaad dilayenge
        </h1>
        <p className="text-sm text-[#5C5C57] leading-relaxed">
          Speak naturally in Hinglish. Every task gets an automatic alarm exact
          10 minutes before start time.
        </p>
      </div>

      {/* Primary Voice Capture Surface */}
      <div className="mt-6 pt-6 border-t border-[#E5E5E0]">
        <div className="flex items-center gap-4">
          {!isRecording ? (
            <button
              type="button"
              onClick={startRecording}
              disabled={isProcessing}
              aria-label="Start recording Hinglish voice reminder"
              className="w-16 h-16 shrink-0 rounded-2xl bg-[#EA580C] hover:bg-[#DC4C06] active:scale-[0.98] disabled:opacity-60 text-white flex items-center justify-center transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#EA580C]"
            >
              {isProcessing ? (
                <Loader2 className="w-7 h-7 animate-spin" />
              ) : (
                <Mic className="w-7 h-7" />
              )}
            </button>
          ) : (
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={stopRecording}
                aria-label="Stop recording and create task"
                className="w-16 h-16 rounded-2xl bg-[#141413] hover:bg-[#2A2A28] active:scale-[0.98] text-white flex items-center justify-center transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#141413]"
              >
                <Square className="w-6 h-6 fill-current" />
              </button>
              <button
                type="button"
                onClick={cancelRecording}
                aria-label="Cancel recording"
                className="min-w-[44px] min-h-[44px] rounded-xl border border-[#E5E5E0] text-[#5C5C57] hover:text-[#141413] hover:bg-[#F8F8F6] flex items-center justify-center transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          )}

          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between text-xs font-medium text-[#5C5C57] mb-2">
              <span>
                {isProcessing
                  ? "Adding task..."
                  : isRecording
                    ? "Sun raha hoon — boliye..."
                    : "Tap mic & say your task in Hinglish"}
              </span>
              <span className="font-mono tabular-nums text-[#141413]">
                {isRecording ? formattedSec : "T-10m"}
              </span>
            </div>

            <div className="h-9 flex items-center gap-1" aria-hidden="true">
              {levels.map((lvl, idx) => (
                <div
                  key={idx}
                  className={`flex-1 rounded-sm transition-transform duration-75 ${
                    isRecording ? "bg-[#EA580C]" : "bg-[#E5E5E0]"
                  }`}
                  style={{
                    height: "100%",
                    transform: `scaleY(${isRecording ? lvl : 0.16})`,
                  }}
                />
              ))}
            </div>
          </div>
        </div>

        {/* Live Caption while speaking */}
        {isRecording && liveCaption && (
          <p className="mt-3 text-xs text-[#141413] bg-[#F8F8F6] border border-[#E5E5E0] rounded-xl px-3 py-2">
            <span className="text-[#8A8A82]">Hearing: </span>
            {liveCaption}
          </p>
        )}
      </div>

      {/* Hinglish Text Input Fallback / Quick Add */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submitTextCommand(textInput, true);
        }}
        className="mt-5 flex items-center gap-2"
      >
        <input
          type="text"
          value={textInput}
          onChange={(e) => setTextInput(e.target.value)}
          disabled={isProcessing || isRecording}
          placeholder="Type: 8 bje running jana hai..."
          className="flex-1 min-w-0 min-h-[44px] px-3.5 py-2 text-sm bg-[#F8F8F6] border border-[#E5E5E0] rounded-xl text-[#141413] placeholder:text-[#8A8A82] focus:outline-none focus:border-[#EA580C] focus:bg-white transition-colors"
        />
        <button
          type="submit"
          disabled={!textInput.trim() || isProcessing || isRecording}
          className="min-h-[44px] px-4 py-2 rounded-xl bg-[#141413] hover:bg-[#2A2A28] disabled:opacity-40 text-white text-sm font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
        >
          <Send className="w-4 h-4" />
          <span>Add</span>
        </button>
      </form>

      {/* Error Message */}
      {errorMsg && (
        <div
          role="alert"
          className="mt-4 p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 leading-relaxed"
        >
          {errorMsg}
        </div>
      )}

      {/* Last Parsed Hinglish Feedback */}
      {(lastTranscript || lastConfirmation) && !errorMsg && (
        <div className="mt-4 pt-4 border-t border-[#E5E5E0] space-y-1">
          {lastTranscript && (
            <p className="text-xs text-[#5C5C57]">
              Heard:{" "}
              <span className="text-[#141413] font-medium">
                “{lastTranscript}”
              </span>
            </p>
          )}
          {lastConfirmation && (
            <p className="text-xs font-medium text-[#16A34A]">
              {lastConfirmation}
            </p>
          )}
        </div>
      )}

      {/* One-Click Hinglish Examples */}
      <div className="mt-5 pt-4 border-t border-[#E5E5E0]">
        <p className="text-xs font-medium text-[#8A8A82] mb-2">
          Try a Hinglish example
        </p>
        <div className="space-y-1.5">
          {SAMPLE_PHRASES.map((phrase) => (
            <button
              key={phrase}
              type="button"
              disabled={isProcessing || isRecording}
              onClick={() => void submitTextCommand(phrase, false)}
              className="w-full text-left px-3 py-2 min-h-[40px] rounded-lg text-xs text-[#5C5C57] hover:text-[#141413] hover:bg-[#F8F8F6] disabled:opacity-50 flex items-center justify-between gap-2 transition-colors cursor-pointer"
            >
              <span className="truncate">“{phrase}”</span>
              <ArrowUpRight className="w-3.5 h-3.5 shrink-0 text-[#8A8A82]" />
            </button>
          ))}
        </div>
      </div>
    </section>
  );
};
