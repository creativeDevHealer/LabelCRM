# Label.AI — Spec 16 implementation notes

This folder contains the OpenAI integration that powers `/dashboard/assistant`.

## What's shipped

| Spec | Implemented |
|---|---|
| 16.1 Architecture awareness | ✅ System prompt + tool descriptions cover contacts (incl. activity notes via `contacts_get`), tasks, meetings, pipeline, documents and WhatsApp conversations. Not readable: custom fields, team members, broadcasts, notifications. Google-synced meetings are withheld by design (`workspace-isolation.ts`) |
| 16.2 CRM Operator (perform actions) | ✅ Tool registry exposes `tasks_create/update`, `pipelines_create_item/update_item`, `meetings_create`, `contacts_create_note`, `system_create_self_notification` |
| 16.3 Confirmation before execution | ✅ Enforced in code: every tool in `MUTATING_TOOLS` (`confirmation.ts`) is refused without `userConfirmed: true`; the system prompt tells the model to describe + ask first |
| 16.4 Autonomous documentation | ✅ `contacts_create_note` lets the model add activity entries after actions |
| 16.5 Voice input | ✅ Two-tier in `AssistantChat.tsx` → `VoiceMicButton`: records via `MediaRecorder` and transcribes server-side through OpenAI Whisper (`transcribeAudioAction`), falling back to the browser Web Speech API (Hebrew `he-IL`) when recording is unavailable. Mic shows a red pulsing dot while recording and a spinner while Whisper runs. |
| 16.6 Context awareness | ✅ Full conversation history (`ChatTurn[]`) round-trips with every action call, including tool-call/tool-result turns the model needs but the UI doesn't render |
| 16.7 Ambiguity resolution | ✅ System prompt explicitly forbids guessing; model asks "which David?" when `contacts_search` returns multiple |
| 16.8 Action engine | ✅ Tool registry pattern — adding new actions is just registering a new tool definition + executor |
| 16.9 Business logic awareness | ✅ System prompt encodes the workflow chains (meeting → activity → process update → follow-up) |
| 16.10 Proactive assistance | ✅ System prompt directs the model to query overdue tasks / stuck deals / expiring docs when asked "what's up" |
| 16.11 CRM knowledge layer | ✅ Read-only tools (`*.list`) answer "how many opportunities", "what meetings today", etc. directly from live data |
| 16.15 Missing information detection | ✅ System prompt instructs the model to ask before attempting actions with insufficient data |
| 16.16 AI as primary UI | ✅ Chat surface + tool execution loop; user can now do most CRM operations conversationally |

### UI map (product-knowledge layer)

`system-prompt.ts` carries a "מפת הממשק" section listing the sidebar
navigation and the Excel/CSV import-export dialog (which pages have it,
which of them allow import vs. export-only, the two tabs, supported file
types, the permission gate). Rule 8 tells the model to route "how do I…"
questions there and never to declare a feature missing.

This exists because the model only knew its tool registry: asked whether
leads could be uploaded from a CSV, it correctly said it couldn't accept
files in chat, then wrongly added that the app had no such screen —
[`ExcelImportExportDialog.tsx`](../../components/dashboard/ExcelImportExportDialog.tsx)
is exactly that screen. **When navigation or the import/export dialog
changes, update the UI map** — nothing in the code enforces the sync.

## Dashboard AI insights

The dashboard "תובנות Label AI" widget is powered by `lib/ai/insights.ts`.
`lib/db/dashboard.ts` computes a compact, pre-aggregated
`DashboardInsightMetrics` summary (never raw rows) and the client calls
`generateDashboardInsightsAction` after the initial render. The model
returns strict JSON that we validate into `DashboardAiInsight[]`. On any
failure (no key, network, bad JSON) it falls back to the deterministic
heuristic insights, so the widget is never empty. The widget shows a
refresh control and re-generates whenever the date range changes.

## What's stubbed / requires more infra

| Spec | Status |
|---|---|
| 16.12 Whisper Intelligence | ✅ **Voice transcription shipped** (`transcribeAudioAction` → `whisper-1`). Still open as a follow-up: an audio *upload* pipeline for meeting recordings + a place to surface transcripts/summaries (proposed: a "Recording" tab on the meeting drawer). The transcription primitive it would build on is now in place. |
| 16.13 Voice Center Intelligence | ⚠️ **Not implemented** — needs external infra. Requires a telephony provider integration (Twilio / Vonage / Israeli equivalent) to deliver call recordings. Once recordings arrive as MP3/WAV URLs, the Whisper action can consume them and the chat model can fire CRM updates from the summary. Blocked on provider credentials. |
| 16.14 WhatsApp Intelligence | ✅ **Read access shipped** — `whatsapp_list_chats` / `whatsapp_get_conversation` read the WAHA inbox (`whatsapp_chats` / `whatsapp_messages`) without marking chats read, gated on the plan's `whatsapp` feature. Chats match contacts by canonical phone (`lib/whatsapp/phone.ts`, the twin of SQL `normalise_il_phone`). Sending from the assistant is not implemented. |

## Required env vars

| Var | Required | Purpose |
|---|---|---|
| `OPENAI_API_KEY` | ✅ Required | Server-side OpenAI API key. NEVER expose to the browser. |
| `OPENAI_CHAT_MODEL` | Optional | Override the chat model. Default `gpt-4o-mini` (cheap, fast). Use `gpt-4o` for richer tool reasoning. |

Add `OPENAI_API_KEY=sk-...` to `.env.local` and restart `next dev`.

## How to add a new CRM action

1. Add a tool definition to `CRM_TOOLS` in `tools.ts` with a clear `name`, `description`, and JSON-schema `parameters`. Naming convention: `<domain>_<action>` (OpenAI rejects dots).
2. Add a case to the `switch` in `executeToolCall` that calls your executor.
3. Add the executor (`async function exec_*`) that calls into the existing DAL (`src/lib/db/*`) and returns `{ result, summary, mutated }`.

The system prompt doesn't need updating — the model reads tool descriptions on each call. But if the new tool requires a confirmation workflow not covered by the generic spec-16.3 rule, mention it in `system-prompt.ts`.

## Cost notes

- `gpt-4o-mini` charges ~$0.15 per 1M input tokens / $0.60 per 1M output. A typical chat turn (history + tool results) runs ~2-5k input tokens → < $0.001 per turn.
- Each tool-use loop iteration is a separate API call. Most conversations finish in 1-2 iterations; the safety cap is `MAX_ITERATIONS = 6`.
- For voice transcription via browser Web Speech: **free** (no OpenAI calls). For Whisper later: $0.006/minute of audio.

## Debugging

If the model refuses to call tools or asks for confirmation it shouldn't:
- Check the system prompt — it controls behavior heavily.
- Check the tool description — vague descriptions lead to vague tool calls.
- Inspect the conversation history in Network → Server Actions → look at the request body to `assistantChatAction`.

If a tool fails:
- Errors are caught in `executeToolCall` and returned to the model as `{ error: "..." }` in the tool result content. The model usually handles this gracefully by reporting to the user.
- Watch the server logs for stack traces.
