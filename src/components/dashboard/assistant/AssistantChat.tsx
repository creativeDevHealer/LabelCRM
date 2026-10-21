"use client";

import * as React from "react";
import ReactMarkdown from "react-markdown";
import {
  assistantChatAction,
  clearAssistantHistoryAction,
  saveAssistantHistoryAction,
  transcribeAudioAction,
  type ChatTurn,
} from "@/app/dashboard/assistant/actions";
import {
  AssistantRevenueChart,
  type RevenueChartPoint,
} from "@/components/dashboard/assistant/AssistantRevenueChart";
import { AiOrb } from "@/components/dashboard/assistant/AiOrb";
import {
  ASSISTANT_QUICK_ACTIONS,
  type AssistantQuickActionIcon,
} from "@/components/dashboard/assistant/quick-actions";
import { greetingAt } from "@/lib/dates/display-zone";

/**
 * Message shape. `kind` controls how the bubble renders:
 *   - text          → plain user / agent message
 *   - tool          → chip showing "ran X" (server-side tool execution)
 *   - revenue_chart → inline chart from revenue_summary tool
 *   - loading       → typing/loading shimmer with the sparkle ring
 */
type Message =
  | { id: string; role: "user" | "assistant"; kind: "text"; body: string }
  | {
      id: string;
      role: "assistant";
      kind: "tool";
      summary: string;
      mutated: boolean;
    }
  | {
      id: string;
      role: "assistant";
      kind: "revenue_chart";
      data: RevenueChartPoint[];
      growthPercent?: number;
      total?: number;
    }
  | { id: string; role: "assistant"; kind: "loading"; body?: string };

function turnsToMessages(turns: ChatTurn[]): Message[] {
  const out: Message[] = [];
  let seq = 0;
  for (const turn of turns) {
    if (turn.role === "user") {
      out.push({
        id: `u-${seq++}`,
        role: "user",
        kind: "text",
        body: turn.content,
      });
    } else if (turn.role === "assistant") {
      out.push({
        id: `a-${seq++}`,
        role: "assistant",
        kind: "text",
        body: turn.content,
      });
    } else if (turn.role === "tool") {
      out.push({
        id: `t-${seq++}`,
        role: "assistant",
        kind: "tool",
        summary: turn.summary,
        mutated: turn.mutated,
      });
      if (turn.toolName === "revenue_summary") {
        try {
          const parsed = JSON.parse(turn.content) as {
            chartData?: RevenueChartPoint[];
            growthPercent?: number;
            total?: number;
          };
          if (parsed.chartData?.length) {
            out.push({
              id: `r-${seq++}`,
              role: "assistant",
              kind: "revenue_chart",
              data: parsed.chartData,
              growthPercent: parsed.growthPercent,
              total: parsed.total,
            });
          }
        } catch {
          /* ignore malformed tool payload */
        }
      }
    }
  }
  return out;
}

function turnsFromToolResults(turns: ChatTurn[]): Message[] {
  const bubbles: Message[] = [];
  let seq = 0;
  for (const turn of turns) {
    if (turn.role === "assistant") {
      bubbles.push({
        id: `a-${Date.now()}-${seq++}`,
        role: "assistant",
        kind: "text",
        body: turn.content,
      });
    } else if (turn.role === "tool") {
      bubbles.push({
        id: `t-${Date.now()}-${seq++}`,
        role: "assistant",
        kind: "tool",
        summary: turn.summary,
        mutated: turn.mutated,
      });
      if (turn.toolName === "revenue_summary") {
        try {
          const parsed = JSON.parse(turn.content) as {
            chartData?: RevenueChartPoint[];
            growthPercent?: number;
            total?: number;
          };
          if (parsed.chartData?.length) {
            bubbles.push({
              id: `r-${Date.now()}-${seq++}`,
              role: "assistant",
              kind: "revenue_chart",
              data: parsed.chartData,
              growthPercent: parsed.growthPercent,
              total: parsed.total,
            });
          }
        } catch {
          /* ignore */
        }
      }
    }
  }
  return bubbles;
}

/** Window event the assistant sidebar fires to prefill the composer
 *  (e.g. the per-task "עזרה מה-AI" wand). detail = the prompt string. */
export const ASSISTANT_PREFILL_EVENT = "labelcrm:assistant-prefill";

export function AssistantChat({
  firstName,
  initialHistory = [],
  compact = false,
}: {
  firstName: string;
  initialHistory?: ChatTurn[];
  /** Dev Corrections §36 — rendered inside the floating widget's panel rather
   *  than as the full page. Drops the page-sized minimum height and the wide
   *  gutters, both of which assume a full viewport column. */
  compact?: boolean;
}) {
  const [messages, setMessages] = React.useState<Message[]>(() =>
    turnsToMessages(initialHistory),
  );
  const [history, setHistory] = React.useState<ChatTurn[]>(initialHistory);
  const [input, setInput] = React.useState("");
  const [sending, setSending] = React.useState(false);
  const scrollRef = React.useRef<HTMLDivElement>(null);

  // Same-page prefill channel — the sidebar's per-task AI button fires
  // this event to drop a prompt into the composer. Prefill, never
  // auto-send, matching the `?q=` and voice flows.
  React.useEffect(() => {
    const onPrefill = (e: Event) => {
      const detail = (e as CustomEvent<string>).detail;
      if (typeof detail === "string" && detail.trim()) setInput(detail);
    };
    window.addEventListener(ASSISTANT_PREFILL_EVENT, onPrefill);
    return () => window.removeEventListener(ASSISTANT_PREFILL_EVENT, onPrefill);
  }, []);

  // Seed the composer from a `?q=` param (e.g. the calendar's "דבר עם AI
  // על הפגישה" button deep-links here with a prep question). We prefill —
  // not auto-send — so the user reviews before triggering CRM actions,
  // matching the voice-input flow. The param is stripped from the URL so
  // a refresh doesn't re-seed.
  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const q = params.get("q");
    if (!q) return;
    setInput(q);
    const url = new URL(window.location.href);
    url.searchParams.delete("q");
    window.history.replaceState({}, "", url.toString());
  }, []);

  // Auto-scroll the conversation to the bottom whenever a new message
  // arrives. Without this the user has to manually scroll to follow
  // the assistant's reply.
  React.useEffect(() => {
    scrollRef.current?.scrollTo({
      top: scrollRef.current.scrollHeight,
      behavior: "smooth",
    });
  }, [messages]);

  const send = async (raw: string) => {
    const text = raw.trim();
    if (!text || sending) return;
    setInput("");
    setSending(true);

    const userMsg: Message = {
      id: `u-${Date.now()}`,
      role: "user",
      kind: "text",
      body: text,
    };
    const loadingId = `l-${Date.now()}`;
    setMessages((p) => [
      ...p,
      userMsg,
      { id: loadingId, role: "assistant", kind: "loading", body: "חושב..." },
    ]);

    // Spec 16 — real LLM round-trip with tool-use loop. The action
    // returns an ordered list of new turns: optionally one or more
    // tool-call/tool-result pairs, ending with the assistant's final
    // text reply.
    const res = await assistantChatAction(history, text);

    const nextHistory: ChatTurn[] = [
      ...history,
      { role: "user", content: text },
      ...res.newTurns,
    ];
    setHistory(nextHistory);
    void saveAssistantHistoryAction(nextHistory);

    setMessages((p) => {
      const next = p.filter((m) => m.id !== loadingId);
      return [...next, ...turnsFromToolResults(res.newTurns)];
    });
    setSending(false);
  };

  const clearChat = async () => {
    if (sending) return;
    await clearAssistantHistoryAction();
    setHistory([]);
    setMessages([]);
    setInput("");
  };

  const empty = messages.length === 0;

  return (
    <section
      className={[
        "flex min-w-0 flex-1 flex-col",
        compact ? "min-h-0 gap-2.5" : "min-h-[60vh] gap-4 xl:min-h-0",
      ].join(" ")}
    >
      {!empty && (
        <div className="flex justify-end px-1">
          <button
            type="button"
            onClick={() => void clearChat()}
            className="text-[12px] font-semibold text-[var(--color-fg-muted)] hover:text-[#FF2056] hover:underline"
          >
            נקה שיחה
          </button>
        </div>
      )}
      <div
        ref={scrollRef}
        className="scrollbar-modern flex min-h-0 flex-1 flex-col items-stretch overflow-y-auto rounded-3xl bg-white"
      >
        {empty ? (
          <EmptyState
            firstName={firstName}
            onPick={(seed) => void send(seed)}
          />
        ) : (
          <div
            // QA BUG-012 — a live log, so a screen reader announces the
            // assistant's reply (and the "thinking" status) as it arrives
            // instead of leaving the user to hunt for it.
            role="log"
            aria-label="השיחה עם העוזר"
            className={[
              "flex w-full flex-col gap-5",
              compact ? "px-3 py-4" : "px-4 py-6 sm:px-10 sm:py-8",
            ].join(" ")}
          >
            {messages.map((m) => (
              <MessageBubble key={m.id} msg={m} />
            ))}
          </div>
        )}
      </div>

      {/* Spec 8 §4.3 — the quick actions used to live only in the empty
          state, and history is shared with the widget, so anyone who had
          ever asked anything never saw them again. Once a conversation
          exists they sit as a strip above the composer instead. */}
      {!empty && (
        <QuickActionStrip onPick={(seed) => void send(seed)} disabled={sending} />
      )}

      <ChatInput
        value={input}
        onChange={setInput}
        onSend={() => void send(input)}
        disabled={sending}
        onVoiceTranscript={(text) => {
          // Spec 16.5 — voice input lands as text in the composer.
          // The user can tweak before sending; we don't auto-send so
          // a misrecognition doesn't trigger a CRM action.
          setInput((prev) => (prev.trim() ? `${prev} ${text}` : text));
        }}
      />
    </section>
  );
}

/* ===========================================================================
 * Empty state
 * ========================================================================= */

function EmptyState({
  firstName,
  onPick,
}: {
  firstName: string;
  onPick: (seed: string) => void;
}) {
  // Israel clock, not the runtime's (QA BUG-003): `getHours()` read UTC on
  // the server and the browser's zone on the client, so the greeting differed
  // between the SSR HTML and hydration (#418) for anyone outside UTC.
  const greeting = greetingAt(new Date());
  return (
    <div className="flex flex-1 flex-col items-center justify-center px-4 py-8 text-center sm:px-6 sm:py-10">
      <AiOrb size={128} />
      <h2 className="mt-6 text-[22px] sm:text-[28px] font-bold leading-tight text-[var(--color-fg)]">
        {/* The SSR render and hydration read the clock moments apart; across
            an hour boundary (11:59 → 12:00) the word can still flip once.
            Keep the server's word for that render rather than erroring. */}
        <span suppressHydrationWarning>{greeting}</span>{" "}
        {firstName ? `${firstName},` : ""}
        <br />
        במה אוכל לעזור לך היום?
      </h2>
      <p className="mx-auto mt-3 max-w-[520px] text-[13.5px] leading-relaxed text-[var(--color-fg-muted)]">
        סוכן הנתונים האישי שלך. אני יכול לעזור עם יצירת משימות, פגישות, צירוף
        לידים והפקת דוחות ישירות מהממשק בקלי קלות.
      </p>

      <div className="mt-8 flex flex-wrap items-center justify-center gap-2.5">
        {ASSISTANT_QUICK_ACTIONS.map((q) => (
          <button
            key={q.label}
            type="button"
            onClick={() => onPick(q.seed)}
            className="inline-flex h-9 items-center gap-2 rounded-full border border-[var(--color-border-soft)] bg-white px-4 text-[12.5px] font-semibold text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
          >
            <QuickActionIcon kind={q.icon} />
            <span>{q.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** The same four actions as the empty state, as a single scrollable row so
 *  they cost one line of height in the widget's small panel. */
function QuickActionStrip({
  onPick,
  disabled,
}: {
  onPick: (seed: string) => void;
  disabled: boolean;
}) {
  return (
    <div
      role="group"
      aria-label="פעולות מהירות"
      className="-mx-1 flex shrink-0 gap-2 overflow-x-auto px-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      {ASSISTANT_QUICK_ACTIONS.map((q) => (
        <button
          key={q.label}
          type="button"
          onClick={() => onPick(q.seed)}
          disabled={disabled}
          className="inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-[var(--color-border-soft)] bg-white px-3 text-[12px] font-semibold text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)] disabled:opacity-50"
        >
          <QuickActionIcon kind={q.icon} />
          <span>{q.label}</span>
        </button>
      ))}
    </div>
  );
}

/* ===========================================================================
 * Message bubbles
 * ========================================================================= */

function MessageBubble({ msg }: { msg: Message }) {
  if (msg.role === "user" && msg.kind === "text") {
    // User message — clusters at the visual LEFT (RTL end) so sent
    // messages flow down the left side of the chat. `justify-end` in
    // RTL flex puts the lone child at the row's RTL end.
    return (
      <div className="flex justify-end">
        <div className="rounded-2xl bg-[#0F1115] px-5 py-3 text-[14px] font-medium text-white">
          {msg.body}
        </div>
      </div>
    );
  }
  if (msg.kind === "loading") {
    // Assistant placeholder while the model "thinks". Clusters at the
    // visual RIGHT (RTL start). DOM order: sparkle FIRST (visual right
    // edge), status pill SECOND (to its left).
    return (
      <div className="flex items-center justify-start gap-3">
        <SparkleRing pulse />
        <div className="inline-flex items-center gap-2 rounded-full bg-white px-4 py-2 text-[12.5px] font-medium text-[var(--color-fg-muted)] ring-1 ring-[var(--color-border-soft)]">
          {msg.body ?? "חושב..."}
        </div>
      </div>
    );
  }
  if (msg.kind === "tool") {
    // Spec 16 — tool-execution chip. Shows the user what action the
    // assistant performed server-side. Green stroke when the tool
    // mutated DB state (created/updated something), neutral
    // otherwise (read-only query).
    return (
      <div className="flex items-center justify-start gap-3">
        <SparkleRing />
        <div
          className={[
            "inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-[12px] font-semibold",
            msg.mutated
              ? "bg-[#D1FADF] text-[#027A48] ring-1 ring-[#12B76A]/30"
              : "bg-[var(--color-bg-soft)] text-[var(--color-fg-muted)] ring-1 ring-[var(--color-border-soft)]",
          ].join(" ")}
        >
          <ToolChipIcon mutated={msg.mutated} />
          <span>{msg.summary}</span>
        </div>
      </div>
    );
  }
  if (msg.kind === "revenue_chart") {
    return (
      <div className="flex flex-col items-start gap-3">
        <div className="flex items-center justify-start gap-3">
          <SparkleRing />
          <span className="text-[12px] font-semibold text-[var(--color-fg-muted)]">
            תרשים הכנסות
          </span>
        </div>
        <AssistantRevenueChart
          data={msg.data}
          growthPercent={msg.growthPercent}
          total={msg.total}
        />
      </div>
    );
  }
  // Generic assistant text reply — visual RIGHT alignment with the
  // sparkle ring at the right edge and the bubble to its left.
  if (msg.role === "assistant" && msg.kind === "text") {
    return (
      <div className="flex items-start justify-start gap-3">
        <SparkleRing />
        <div className="assistant-markdown min-w-0 rounded-2xl bg-white px-4 py-3 text-right text-[14px] font-medium text-[var(--color-fg)] ring-1 ring-[var(--color-border-soft)] sm:px-5">
          <ReactMarkdown>{msg.body}</ReactMarkdown>
        </div>
      </div>
    );
  }
  return null;
}

/* ===========================================================================
 * Input bar
 * ========================================================================= */

/** Dev Corrections §13 — example prompts the placeholder "types". */
const PLACEHOLDER_PROMPTS = [
  "צור לי משימה חדשה...",
  "סכם את הביצועים של השבוע...",
  "צור איש קשר חדש...",
  "קבע לי פגישה למחר...",
  "הצג את המשימות החשובות להיום...",
  "נתח את ביצועי המכירות שלי...",
];

/**
 * Animated typing/deleting placeholder. Types each prompt char-by-char,
 * pauses, deletes, then moves to the next. Runs only while `active`
 * (the composer is empty) — the effect tears down its timer whenever the
 * user types and on unmount. Client-only by construction (useEffect).
 */
function useTypingPlaceholder(active: boolean): string {
  const [text, setText] = React.useState("");
  React.useEffect(() => {
    if (!active) return;
    let promptIdx = 0;
    let len = 0;
    let deleting = false;
    let timer: number;
    const tick = () => {
      const full = PLACEHOLDER_PROMPTS[promptIdx];
      if (!deleting) {
        len += 1;
        setText(full.slice(0, len));
        if (len === full.length) {
          // Full sentence shown — hold before deleting.
          deleting = true;
          timer = window.setTimeout(tick, 1600);
          return;
        }
        timer = window.setTimeout(tick, 70);
      } else {
        len -= 1;
        setText(full.slice(0, len));
        if (len === 0) {
          deleting = false;
          promptIdx = (promptIdx + 1) % PLACEHOLDER_PROMPTS.length;
        }
        timer = window.setTimeout(tick, 30);
      }
    };
    timer = window.setTimeout(tick, 300);
    return () => window.clearTimeout(timer);
  }, [active]);
  return text;
}

function ChatInput({
  value,
  onChange,
  onSend,
  disabled,
  onVoiceTranscript,
}: {
  value: string;
  onChange: (v: string) => void;
  onSend: () => void;
  disabled: boolean;
  onVoiceTranscript: (text: string) => void;
}) {
  const ref = React.useRef<HTMLTextAreaElement>(null);
  // Animate only while the composer is empty; paused once the user types.
  const typingPlaceholder = useTypingPlaceholder(value === "");
  React.useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Auto-resize: grow the textarea up to 6 lines as the user types.
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 144)}px`;
  }, [value]);

  return (
    <div className="rounded-3xl bg-white px-4 py-3 shadow-[0_4px_16px_rgba(15,17,21,0.06)] sm:px-5 sm:py-4">
      <textarea
        ref={ref}
        rows={1}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          // Enter sends, Shift+Enter inserts a newline.
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            onSend();
          }
        }}
        placeholder={typingPlaceholder}
        // The placeholder types and deletes itself, so it cannot double as
        // the field's name (QA BUG-012) — a stable label instead.
        aria-label="כתבו בקשה לעוזר האישי"
        className="block w-full resize-none bg-transparent text-right text-[14px] text-[var(--color-fg)] outline-none placeholder:text-[var(--color-fg-subtle)]"
      />
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="inline-flex h-7 items-center gap-1 rounded-full bg-[var(--color-primary-bg)] px-2.5 text-[11px] font-bold text-[var(--color-primary-strong)]">
            PRO
          </span>
          <span className="text-[12.5px] font-medium text-[var(--color-fg-muted)]">
            Label.AI
          </span>
        </div>
        <div className="flex items-center gap-2">
          <VoiceMicButton onTranscript={onVoiceTranscript} disabled={disabled} />
          <button
            type="button"
            onClick={onSend}
            disabled={disabled || !value.trim()}
            className="inline-flex h-10 items-center gap-2 rounded-full bg-[var(--color-primary)] px-5 text-[13.5px] font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {/* DOM order swapped: label first (visual right, RTL start)
                then icon (visual left, RTL end). */}
            <span>שלח בקשה</span>
            <SendGlyph />
          </button>
        </div>
      </div>
    </div>
  );
}

/* ===========================================================================
 * Voice input — Spec 16.5 / 16.12.
 *
 * Two-tier strategy, chosen at mount:
 *   1. PREFERRED — record the clip with `MediaRecorder` and transcribe
 *      server-side via OpenAI Whisper (`transcribeAudioAction`). Higher
 *      quality, works cross-browser (incl. Firefox), and handles noisy
 *      audio + mixed Hebrew/English far better than the browser engine.
 *   2. FALLBACK — the browser `SpeechRecognition` (Web Speech) engine
 *      when recording/upload isn't available.
 *
 * States:
 *   - idle         → click to start
 *   - recording    → red pulsing dot; click to stop
 *   - transcribing → spinner while Whisper runs (Whisper path only)
 *
 * The final transcript fires through `onTranscript` — never auto-sent,
 * so a misrecognition can't trigger a CRM action.
 * ========================================================================= */

type MicMode = "idle" | "recording" | "transcribing";

function VoiceMicButton({
  onTranscript,
  disabled,
}: {
  onTranscript: (text: string) => void;
  disabled: boolean;
}) {
  const [mode, setMode] = React.useState<MicMode>("idle");
  // "whisper" | "webspeech" | "none" — resolved once on mount.
  const [engine, setEngine] = React.useState<"whisper" | "webspeech" | "none">(
    "none",
  );
  const [error, setError] = React.useState<string | null>(null);

  const recorderRef = React.useRef<MediaRecorder | null>(null);
  const chunksRef = React.useRef<Blob[]>([]);
  const streamRef = React.useRef<MediaStream | null>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const speechRef = React.useRef<any>(null);

  React.useEffect(() => {
    const hasRecorder =
      typeof window !== "undefined" &&
      typeof window.MediaRecorder !== "undefined" &&
      !!navigator.mediaDevices?.getUserMedia;
     
    const SR =
      typeof window !== "undefined"
        ? // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (window as any).SpeechRecognition ||
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (window as any).webkitSpeechRecognition
        : null;
    setEngine(hasRecorder ? "whisper" : SR ? "webspeech" : "none");
  }, []);

  const stopStream = React.useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  }, []);

  // Clean up on unmount so the mic isn't held open.
  React.useEffect(() => {
    return () => {
      try {
        recorderRef.current?.stop?.();
      } catch {
        /* ignore */
      }
      try {
        speechRef.current?.stop?.();
      } catch {
        /* ignore */
      }
      stopStream();
    };
  }, [stopStream]);

  const flashError = (msg: string) => {
    setError(msg);
    setTimeout(() => setError(null), 4000);
  };

  /* --- Whisper path --- */
  const startWhisper = async () => {
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const recorder = new MediaRecorder(stream);
      chunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      recorder.onstop = async () => {
        stopStream();
        const type = recorder.mimeType || "audio/webm";
        const blob = new Blob(chunksRef.current, { type });
        chunksRef.current = [];
        if (blob.size === 0) {
          setMode("idle");
          return;
        }
        setMode("transcribing");
        const ext = type.includes("mp4") || type.includes("mpeg") ? "mp4" : "webm";
        const fd = new FormData();
        fd.append("audio", blob, `recording.${ext}`);
        const res = await transcribeAudioAction(fd);
        setMode("idle");
        if (res.ok) onTranscript(res.text);
        else flashError(res.error);
      };
      recorder.start();
      recorderRef.current = recorder;
      setMode("recording");
    } catch {
      setMode("idle");
      flashError("לא ניתן לגשת למיקרופון. בדוק הרשאות דפדפן.");
    }
  };

  /* --- Web Speech fallback --- */
  const startWebSpeech = () => {
     
    const SR =
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (window as any).SpeechRecognition ||
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (window as any).webkitSpeechRecognition;
    if (!SR) return;
    const rec = new SR();
    rec.lang = "he-IL";
    rec.continuous = false;
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = (e: { results: ArrayLike<{ 0: { transcript: string } }> }) => {
      const last = e.results[e.results.length - 1];
      const text = last?.[0]?.transcript ?? "";
      if (text.trim()) onTranscript(text.trim());
    };
    rec.onend = () => setMode("idle");
    rec.onerror = () => setMode("idle");
    speechRef.current = rec;
    setMode("recording");
    rec.start();
  };

  const toggle = () => {
    if (disabled || engine === "none" || mode === "transcribing") return;
    if (mode === "recording") {
      if (engine === "whisper") recorderRef.current?.stop?.();
      else speechRef.current?.stop?.();
      return;
    }
    if (engine === "whisper") void startWhisper();
    else startWebSpeech();
  };

  if (engine === "none") {
    return (
      <button
        type="button"
        disabled
        title="הדפדפן הזה לא תומך בהקלטה קולית"
        aria-label="הקלטה קולית לא נתמכת"
        className="grid h-10 w-10 place-items-center rounded-full bg-[var(--color-bg-soft)] text-[var(--color-fg-subtle)] opacity-50"
      >
        <MicGlyph />
      </button>
    );
  }

  const recording = mode === "recording";
  const transcribing = mode === "transcribing";
  const title = error
    ? error
    : transcribing
      ? "מתמלל..."
      : recording
        ? "הפסק הקלטה"
        : engine === "whisper"
          ? "התחל הקלטה קולית (תמלול Whisper)"
          : "התחל הקלטה קולית (עברית)";

  return (
    <button
      type="button"
      onClick={toggle}
      disabled={disabled || transcribing}
      aria-label={recording ? "הפסק הקלטה" : "התחל הקלטה קולית"}
      aria-pressed={recording}
      title={title}
      className={[
        "relative grid h-10 w-10 place-items-center rounded-full transition-all disabled:opacity-50",
        error
          ? "bg-[#FFE0E2] text-[#FF2056] ring-1 ring-[#FF2056]"
          : recording
            ? "bg-[#FFE0E2] text-[#FF2056] ring-2 ring-[#FF2056]"
            : "bg-[var(--color-bg-soft)] text-[var(--color-fg-muted)] hover:bg-[var(--color-border-soft)]",
      ].join(" ")}
    >
      {transcribing ? <MicSpinner /> : <MicGlyph />}
      {recording && (
        <span
          aria-hidden="true"
          className="absolute -top-0.5 -left-0.5 h-2.5 w-2.5 animate-pulse rounded-full bg-[#FF2056] ring-2 ring-white"
        />
      )}
    </button>
  );
}

function MicSpinner() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      aria-hidden="true"
      className="animate-spin"
    >
      <path d="M21 12a9 9 0 1 1-6.22-8.56" />
    </svg>
  );
}

/* ===========================================================================
 * Tool chip icon — check for mutating calls, magnifier for reads.
 * ========================================================================= */

function ToolChipIcon({ mutated }: { mutated: boolean }) {
  if (mutated) {
    return (
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M20 6 9 17l-5-5" />
      </svg>
    );
  }
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </svg>
  );
}

/* ===========================================================================
 * Glyphs
 * ========================================================================= */

/**
 * Label.AI sparkle ring next to every assistant bubble.
 *
 * `/assets/ai-icon.svg` already ships the full badge — white disc,
 * pink/purple/yellow gradient ring, and seven blue sparkle spokes — so
 * the component just renders the asset at the right size. When `pulse`
 * is set the whole badge spins slowly for the assistant's "thinking"
 * state; otherwise it stays still (the "stopped" reference state).
 */
function SparkleRing({ pulse }: { pulse?: boolean }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src="/assets/ai-icon.svg"
      alt=""
      aria-hidden="true"
      className={[
        "h-11 w-11 shrink-0",
        pulse ? "animate-spin [animation-duration:1.6s]" : "",
      ].join(" ")}
    />
  );
}

function QuickActionIcon({ kind }: { kind: AssistantQuickActionIcon }) {
  const p = {
    width: 14,
    height: 14,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: "1.8",
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
    className: "text-[var(--color-primary-strong)]",
  };
  switch (kind) {
    case "calendar":
      return (
        <svg {...p}>
          <rect x="3" y="5" width="18" height="16" rx="2" />
          <path d="M3 10h18M8 3v4M16 3v4" />
        </svg>
      );
    case "tasks":
      return (
        <svg {...p}>
          <path d="m4 7 2 2 4-4M4 16l2 2 4-4M14 7h6M14 17h6" />
        </svg>
      );
    case "leads":
      return (
        <svg {...p}>
          <circle cx="10" cy="8" r="4" />
          <path d="M3 20a7 7 0 0 1 14 0M19 8v6M16 11h6" />
        </svg>
      );
    case "plus":
      return (
        <svg {...p}>
          <path d="M12 5v14M5 12h14" />
        </svg>
      );
  }
}

function MicGlyph() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M19 11a7 7 0 0 1-14 0M12 18v3M8 21h8" />
    </svg>
  );
}

function SendGlyph() {
  // Shipped asset — `/assets/send.svg`. Sized to match the previous
  // inline glyph so the button's overall geometry doesn't shift.
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src="/assets/send.svg"
      alt=""
      aria-hidden="true"
      className="h-3.5 w-3.5"
    />
  );
}
