"use client";

import * as React from "react";
import {
  assistantChatAction,
  clearAssistantHistoryAction,
  saveAssistantHistoryAction,
  type ChatTurn,
} from "@/app/dashboard/assistant/actions";
import {
  AssistantRevenueChart,
  type RevenueChartPoint,
} from "@/components/dashboard/assistant/AssistantRevenueChart";

/**
 * Message shape. `kind` controls how the bubble renders:
 *   - text          → plain user / agent message
 *   - tool          → chip showing "ran X" (server-side tool execution)
 *   - revenue_chart → inline chart from revenue.summary tool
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
      if (turn.toolName === "revenue.summary") {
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
      if (turn.toolName === "revenue.summary") {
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

/** Quick-action pills along the empty state. Each `seed` is the user
 *  prompt that gets inserted into the chat when the chip is clicked. */
const QUICK_ACTIONS: { label: string; seed: string; icon: "calendar" | "mail" | "plus" | "sparkle" }[] = [
  { label: "סיכום הכנסות", seed: "סכם את ההכנסות של הרבעון האחרון", icon: "sparkle" },
  { label: "טופס ליד מהיר", seed: "צור לי טופס ליד מהיר", icon: "plus" },
  { label: "כתיבת מייל", seed: "עזור לי לכתוב מייל ללקוח", icon: "mail" },
  { label: "לוז יומי", seed: "סכם לי את הלוז של היום", icon: "calendar" },
];

export function AssistantChat({
  firstName,
  initialHistory = [],
}: {
  firstName: string;
  initialHistory?: ChatTurn[];
}) {
  const [messages, setMessages] = React.useState<Message[]>(() =>
    turnsToMessages(initialHistory),
  );
  const [history, setHistory] = React.useState<ChatTurn[]>(initialHistory);
  const [input, setInput] = React.useState("");
  const [sending, setSending] = React.useState(false);
  const scrollRef = React.useRef<HTMLDivElement>(null);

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
    <section className="flex min-w-0 flex-1 flex-col gap-4">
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
          <div className="flex w-full flex-col gap-5 px-10 py-8">
            {messages.map((m) => (
              <MessageBubble key={m.id} msg={m} />
            ))}
          </div>
        )}
      </div>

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
  const greeting = greetingForNow();
  return (
    <div className="flex flex-1 flex-col items-center justify-center px-6 py-10 text-center">
      <OrbHero />
      <h2 className="mt-6 text-[28px] font-bold leading-tight text-[var(--color-fg)]">
        {greeting} {firstName ? `${firstName},` : ""}
        <br />
        במה אוכל לעזור לך היום?
      </h2>
      <p className="mx-auto mt-3 max-w-[520px] text-[13.5px] leading-relaxed text-[var(--color-fg-muted)]">
        סוכן הנתונים האישי שלך. אני יכול לעזור עם יצירת משימות, פגישות, צירוף
        לידים והפקת דוחות ישירות מהממשק בקלי קלות.
      </p>

      <div className="mt-8 flex flex-wrap items-center justify-center gap-2.5">
        {QUICK_ACTIONS.map((q) => (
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

function greetingForNow(): string {
  const h = new Date().getHours();
  if (h < 12) return "בוקר טוב";
  if (h < 17) return "צהריים טובים";
  if (h < 21) return "ערב טוב";
  return "לילה טוב";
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
        <div className="rounded-2xl bg-white px-5 py-3 text-right text-[14px] font-medium text-[var(--color-fg)] ring-1 ring-[var(--color-border-soft)]">
          {msg.body}
        </div>
      </div>
    );
  }
  return null;
}

/* ===========================================================================
 * Input bar
 * ========================================================================= */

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
  React.useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Auto-resize: grow the textarea up to 6 lines as the user types.
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 144)}px`;
  }, [value]);

  return (
    <div className="rounded-3xl bg-white px-5 py-4 shadow-[0_4px_16px_rgba(15,17,21,0.06)]">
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
        placeholder="היי, הקלד בקשה או שאל אותי לגבי נתונים..."
        className="block w-full resize-none bg-transparent text-right text-[14px] text-[var(--color-fg)] outline-none placeholder:text-[var(--color-fg-subtle)]"
      />
      <div className="mt-3 flex items-center justify-between">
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
 * Voice input — Web Speech API (browser-native, no API key).
 *
 * Spec 16.5 — voice support. Uses the browser's `SpeechRecognition`
 * for real-time STT. Hebrew (`he-IL`) is the primary locale; we
 * fall back to the browser's default if unsupported.
 *
 * Click → start listening (red pulsing dot). Click again → stop.
 * The final transcript fires through `onTranscript`.
 *
 * If the browser lacks support (Firefox without extensions, some
 * mobile browsers) the button stays disabled with a tooltip.
 *
 * NOTE: For higher-quality transcription on multiple languages /
 * background noise, route audio through OpenAI Whisper instead. See
 * the "Whisper Intelligence" doc comment in `lib/ai/README.md`.
 * ========================================================================= */

function VoiceMicButton({
  onTranscript,
  disabled,
}: {
  onTranscript: (text: string) => void;
  disabled: boolean;
}) {
  const [listening, setListening] = React.useState(false);
  const [supported, setSupported] = React.useState(true);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const recRef = React.useRef<any>(null);

  React.useEffect(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const SR =
      typeof window !== "undefined"
        ? // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (window as any).SpeechRecognition ||
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (window as any).webkitSpeechRecognition
        : null;
    setSupported(!!SR);
  }, []);

  const toggle = () => {
    if (disabled || !supported) return;
    if (listening) {
      recRef.current?.stop?.();
      return;
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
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
    rec.onend = () => setListening(false);
    rec.onerror = () => setListening(false);
    recRef.current = rec;
    setListening(true);
    rec.start();
  };

  // Stop on unmount so the mic isn't held open.
  React.useEffect(() => {
    return () => {
      try {
        recRef.current?.stop?.();
      } catch {
        /* ignore */
      }
    };
  }, []);

  if (!supported) {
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

  return (
    <button
      type="button"
      onClick={toggle}
      disabled={disabled}
      aria-label={listening ? "הפסק הקלטה" : "התחל הקלטה קולית"}
      aria-pressed={listening}
      title={listening ? "הפסק הקלטה" : "התחל הקלטה קולית (עברית)"}
      className={[
        "relative grid h-10 w-10 place-items-center rounded-full transition-all disabled:opacity-50",
        listening
          ? "bg-[#FFE0E2] text-[#FF2056] ring-2 ring-[#FF2056]"
          : "bg-[var(--color-bg-soft)] text-[var(--color-fg-muted)] hover:bg-[var(--color-border-soft)]",
      ].join(" ")}
    >
      <MicGlyph />
      {listening && (
        <span
          aria-hidden="true"
          className="absolute -top-0.5 -left-0.5 h-2.5 w-2.5 animate-pulse rounded-full bg-[#FF2056] ring-2 ring-white"
        />
      )}
    </button>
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

function OrbHero() {
  // Iridescent sphere that anchors the empty state. Pure CSS gradient
  // shell with a soft white highlight — no inner glyph, the orb is the
  // whole brand mark on this surface.
  return (
    <div className="relative h-32 w-32">
      <span
        aria-hidden="true"
        className="absolute inset-0 rounded-full"
        style={{
          background:
            "radial-gradient(circle at 30% 30%, #C7B8FF, #91A4FF 40%, #FFB6C1 75%, #B6E0FF 100%)",
          boxShadow:
            "0 24px 60px -10px rgba(140, 120, 255, 0.45), inset 0 -10px 20px rgba(255,255,255,0.5)",
        }}
      />
      <span
        aria-hidden="true"
        className="absolute left-3 top-3 h-8 w-8 rounded-full bg-white/70 blur-md"
      />
    </div>
  );
}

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

function QuickActionIcon({
  kind,
}: {
  kind: "calendar" | "mail" | "plus" | "sparkle";
}) {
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
    case "mail":
      return (
        <svg {...p}>
          <rect x="3" y="5" width="18" height="14" rx="2" />
          <path d="m3 7 9 6 9-6" />
        </svg>
      );
    case "plus":
      return (
        <svg {...p}>
          <path d="M12 5v14M5 12h14" />
        </svg>
      );
    case "sparkle":
      // Use the same Label.AI mark as the SparkleRing so the assistant
      // surface speaks one visual language end-to-end.
      return (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src="/assets/ai-icon.svg"
          alt=""
          aria-hidden="true"
          className="h-3.5 w-3.5"
        />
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
