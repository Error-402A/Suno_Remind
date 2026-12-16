import "dotenv/config";
import express from "express";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI } from "@google/genai";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      "User-Agent": "aistudio-build",
    },
  },
});

const PARSE_SCHEMA = {
  type: "object",
  properties: {
    transcript: {
      type: "string",
      description:
        "Natural Hinglish (Roman script) transcription of what the user said or typed.",
    },
    hinglishConfirmation: {
      type: "string",
      description:
        "A short, warm Hinglish confirmation telling the user what tasks were added and that their reminder is set 10 minutes early.",
    },
    tasks: {
      type: "array",
      items: {
        type: "object",
        properties: {
          title: {
            type: "string",
            description:
              "Clean, concise Hinglish task title (e.g., 'Running jana hai', 'Padhai karna hai', 'Client meeting hai').",
          },
          category: {
            type: "string",
            description:
              "One of: Fitness, Study, Work, Personal, Errands, Health.",
          },
          localDate: {
            type: "string",
            description: "Target date in YYYY-MM-DD format.",
          },
          localTime24: {
            type: "string",
            description: "Target start time in 24-hour HH:MM format.",
          },
          timeInferred: {
            type: "boolean",
            description:
              "True if the user did not specify an exact time and it was inferred.",
          },
        },
        required: [
          "title",
          "category",
          "localDate",
          "localTime24",
          "timeInferred",
        ],
      },
    },
  },
  required: ["transcript", "hinglishConfirmation", "tasks"],
};

function buildSystemInstruction(
  localDate: string,
  localTime24: string,
  dayOfWeek: string,
  timezone: string
) {
  return `You are SunoRemind, a fast Hinglish (Roman script) voice-to-do parser.
Now: ${localDate} (${dayOfWeek}), ${localTime24}, TZ: ${timezone}.
Rules:
1. Output transcript & concise task title(s) in natural Roman Hinglish (e.g. "Running jana hai", "Padhai karna hai", "Meeting hai"). Extract multiple tasks if mentioned.
2. Dates: "kal"=+1 day, "parson"=+2 days, explicit dates like "18 December" use upcoming occurrence. If no date and time is still ahead of ${localTime24}, use ${localDate}; otherwise infer next AM/PM occurrence (running/subah=AM, shaam/raat/dinner=PM, meeting/class=daytime).
3. Hinglish times: "saade 7"=7:30, "paune 8"=7:45, "sawa 8"=8:15. If no time given, set timeInferred:true and default +1h from ${localTime24}.
4. In hinglishConfirmation, warmly confirm the task and its 10-minute-early alert time (e.g. "Set! 'Running jana hai' 08:00 AM pe hai — 07:50 AM pe reminder bajega.").`;
}

async function parseWithGemini(params: {
  audioBase64?: string;
  mimeType?: string;
  text?: string;
  localDate: string;
  localTime24: string;
  dayOfWeek: string;
  timezone: string;
}) {
  const {
    audioBase64,
    mimeType,
    text,
    localDate,
    localTime24,
    dayOfWeek,
    timezone,
  } = params;

  const systemInstruction = buildSystemInstruction(
    localDate,
    localTime24,
    dayOfWeek,
    timezone
  );

  const isAudio = Boolean(audioBase64);
  const input = isAudio
    ? [
        {
          type: "audio" as const,
          mime_type: mimeType || "audio/webm",
          data: audioBase64!,
        },
        {
          type: "text" as const,
          text: "Transcribe spoken Hinglish in Roman script and extract tasks with localDate (YYYY-MM-DD) and localTime24 (HH:MM). If audio is silent or unclear, return tasks: [].",
        },
      ]
    : `Parse Hinglish task(s) into localDate (YYYY-MM-DD) and localTime24 (HH:MM): "${text}"`;

  const interaction = await ai.interactions.create({
    model: "gemini-3.5-flash-lite",
    input,
    system_instruction: systemInstruction,
    generation_config: { thinking_level: "minimal" },
    response_format: {
      type: "text",
      mime_type: "application/json",
      schema: PARSE_SCHEMA,
    },
    store: false,
  });

  const raw = interaction.output_text?.trim();
  if (!raw) {
    throw new Error("Gemini returned an empty response.");
  }

  return JSON.parse(raw);
}

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  app.use(express.json({ limit: "15mb" }));

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true });
  });

  app.post("/api/parse-voice", async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        res.status(500).json({
          error:
            "GEMINI_API_KEY is not configured. Add it in Settings > Secrets.",
        });
        return;
      }

      const { audioBase64, mimeType, localDate, localTime24, dayOfWeek, timezone } =
        req.body ?? {};

      if (!audioBase64 || typeof audioBase64 !== "string") {
        res.status(400).json({ error: "Missing recorded audio payload." });
        return;
      }

      const result = await parseWithGemini({
        audioBase64,
        mimeType: typeof mimeType === "string" ? mimeType : "audio/webm",
        localDate: String(localDate || new Date().toISOString().slice(0, 10)),
        localTime24: String(localTime24 || "12:00"),
        dayOfWeek: String(dayOfWeek || "Today"),
        timezone: String(timezone || "UTC"),
      });

      res.json(result);
    } catch (error: unknown) {
      console.error("Voice parse error:", error);
      const message =
        error instanceof Error ? error.message : "Failed to process voice note.";
      res.status(500).json({ error: message });
    }
  });

  app.post("/api/parse-text", async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        res.status(500).json({
          error:
            "GEMINI_API_KEY is not configured. Add it in Settings > Secrets.",
        });
        return;
      }

      const { text, localDate, localTime24, dayOfWeek, timezone } =
        req.body ?? {};

      if (!text || typeof text !== "string" || !text.trim()) {
        res.status(400).json({ error: "Please speak or type a Hinglish task." });
        return;
      }

      const result = await parseWithGemini({
        text: text.trim(),
        localDate: String(localDate || new Date().toISOString().slice(0, 10)),
        localTime24: String(localTime24 || "12:00"),
        dayOfWeek: String(dayOfWeek || "Today"),
        timezone: String(timezone || "UTC"),
      });

      res.json(result);
    } catch (error: unknown) {
      console.error("Text parse error:", error);
      const message =
        error instanceof Error ? error.message : "Failed to parse Hinglish task.";
      res.status(500).json({ error: message });
    }
  });

  const isProd = process.env.NODE_ENV === "production";

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, "dist");
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get("*", (_req, res) => {
        res.sendFile(path.join(distPath, "index.html"));
      });
    }
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`SunoRemind server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
