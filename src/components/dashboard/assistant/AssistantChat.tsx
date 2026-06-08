"use client";

import * as React from "react";
import { AssistantRevenueChart } from "@/components/dashboard/assistant/AssistantRevenueChart";

/**
 * Message shape. `kind` controls how the bubble renders:
 *   - text         → plain user / agent message
 *   - revenue-chart → assistant returned a chart card
 *   - loading      → typing/loading shimmer with the sparkle ring
 */
type Message =
  | { id: string; role: "user" | "assistant"; kind: "text"; body: string }
  | {
      id: string;
      role: "assistant";
      kind: "revenue-chart";
    }
  | { id: string; role: "assistant"; kind: "loading"; body?: string };

/** Quick-action pills along the empty state. Each `seed` is the user
 *  prompt that gets inserted into the chat when the chip is clicked. */
const QUICK_ACTIONS: { label: string; seed: string; icon: "calendar" | "mail" | "plus" | "sparkle" }[] = [
  { label: "סיכום הכנסות", seed: "סכם את ההכנסות של הרבעון האחרון", icon: "sparkle" },
  { label: "טופס ליד מהיר", seed: "צור לי טופס ליד מהיר", icon: "plus" },
  { label: "כתיבת מייל", seed: "עזור לי לכתוב מייל ללקוח", icon: "mail" },
  { label: "לוז יומי", seed: "סכם לי את הלוז של היום", icon: "calendar" },
];

export function AssistantChat({ firstName }: { firstName: string }) {
  const [messages, setMessages] = React.useState<Message[]>([]);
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
      // "Loading" bubble appears immediately so the user knows the
      // request was received. The mock responder swaps it out with the
      // real reply after a short delay.
      { id: loadingId, role: "assistant", kind: "loading", body: "שולף נתונים..." },
    ]);

    // Mock responder. Keyword-matches the user's prompt and returns
    // either the canned revenue chart card or a generic text reply.
    // Real model wiring slots in here.
    const reply = await mockAiReply(text);
    setMessages((p) => {
      const next = p.filter((m) => m.id !== loadingId);
      return [...next, reply];
    });
    setSending(false);
  };

  const empty = messages.length === 0;

  return (
    <section className="flex min-w-0 flex-1 flex-col gap-4">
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
  if (msg.kind === "revenue-chart") {
    // Chart + intro bubble — outer flex-col aligned to the cross-axis
    // start (visual right in RTL). Inner row puts the sparkle at the
    // right edge and the intro bubble to its left.
    return (
      <div className="flex flex-col items-start gap-3">
        <div className="flex items-center gap-3">
          <SparkleRing />
          <div className="rounded-2xl bg-white px-5 py-3 text-right text-[14px] font-medium text-[var(--color-fg)] ring-1 ring-[var(--color-border-soft)]">
            כמובן, הנה סיכום ביצועי ההכנסות מול היעד ברבעון האחרון.
          </div>
        </div>
        <AssistantRevenueChart />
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
}: {
  value: string;
  onChange: (v: string) => void;
  onSend: () => void;
  disabled: boolean;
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
          <button
            type="button"
            aria-label="הקלטה קולית"
            className="grid h-10 w-10 place-items-center rounded-full bg-[var(--color-bg-soft)] text-[var(--color-fg-muted)] transition-colors hover:bg-[var(--color-border-soft)]"
          >
            <MicGlyph />
          </button>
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
 * Mock AI responder
 * ========================================================================= */

async function mockAiReply(prompt: string): Promise<Message> {
  // Pretend latency so the loading state is visible.
  await new Promise((r) => setTimeout(r, 900));
  const p = prompt.toLowerCase();
  // Keyword routing — the chart is shown when the user asks about
  // revenue/income/quarter; otherwise a generic acknowledgement.
  if (
    p.includes("הכנסות") ||
    p.includes("רבעון") ||
    p.includes("revenue") ||
    p.includes("income")
  ) {
    return {
      id: `a-${Date.now()}`,
      role: "assistant",
      kind: "revenue-chart",
    };
  }
  return {
    id: `a-${Date.now()}`,
    role: "assistant",
    kind: "text",
    body: "אני כאן לעזור. בקרוב אוכל לבצע פעולות כמו יצירת משימות, ניתוח לידים והפקת דוחות ישירות מהשיחה.",
  };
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
