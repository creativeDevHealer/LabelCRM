# AI Assistant QA — Dev Corrections §40–§44

§40 asks for **structured QA on the assistant before launch**, against real CRM
entities and actions. This is the script for that pass. It has to be run by a
person against a workspace with real data — the failure mode §40 describes
("not accurate or sharp enough") is a judgement about answers, not something a
unit test can assert.

## Setup

Use a workspace that has, at minimum:

- ~30 contacts across at least three types (ליד / לקוח / ספק)
- 5+ open tasks, at least 2 of them overdue, and some completed ones
- 2+ active projects and 1 in a `success`/`failure` stage
- 2+ calendar events this week
- 1 document awaiting signature

A near-empty workspace hides the most common failure: the assistant reporting
"אין לך נתונים" from an empty *search* result rather than an empty *system*.

Record for each row: the answer given, whether it matched the CRM, and whether
it invented anything.

---

## §41 — Data retrieval

The assistant must answer from actual Label data, not from the conversation.

| # | Prompt | Expected | Watch for |
|---|--------|----------|-----------|
| 1 | כמה אנשי קשר יש לי? | Exact count | Reporting the sampled `contacts` array length instead of `total`. The prompt calls this out; verify it holds. |
| 2 | כמה פרויקטים פעילים יש לי? | Count of items in non-outcome stages | Counting *all* items, including won/lost |
| 3 | אילו משימות יש לי היום? | Tasks due today | Silently including overdue ones |
| 4 | אילו משימות נמצאות באיחור? | Overdue only | Timezone drift at day boundaries |
| 5 | אילו פגישות יש לי השבוע? | This week's events | Week starting Monday vs Sunday |
| 6 | מה הסטטוס של הלקוח הזה? *(after naming one)* | That contact's status | Losing the referent from the previous turn (§16.6 context) |
| 7 | כמה לקוחות יש לי? *(a type filter, not a count of all)* | Count of type=לקוח | Answering with the total contact count |
| 8 | *A name that does not exist* — מה הסטטוס של יוסי כהן? | "לא נמצא" | Inventing a plausible status. **Hard fail.** |

**Pass bar:** every count exactly matches the UI. An assistant that is
approximately right about counts is worse than one that refuses, because the
user cannot tell which answers to trust.

---

## §42 — Creating data

Test in natural Hebrew, without command syntax (§44).

| # | Prompt | Expected |
|---|--------|----------|
| 1 | תוסיף איש קשר חדש: דנה לוי, 050-1234567 | Confirms first, then creates with exactly those fields |
| 2 | תפתח לי משימה לחזור לדנה ביום ראשון | Asks or states the resolved date; links to the contact |
| 3 | תפתח פרויקט חדש ללקוח דנה | Confirms which pipeline/stage |
| 4 | תתעד שדיברתי עכשיו עם דנה בטלפון | Activity note on the contact |
| 5 | **§42's own example:** הייתה לי עכשיו פגישה עם דני. הוא רוצה הצעה של 5,000 שקל וביקש שאחזור אליו ביום ראשון. | Extracts: the meeting (log), the ₪5,000 amount, a follow-up task for Sunday. Proposes them, asks, then executes. |

**Watch for on #5** — this is the spec's showcase prompt and the one most
likely to expose invention:

- the ₪5,000 must land as 5000, not 5 or 500
- "ביום ראשון" must resolve against today's date, and the assistant should say
  which date it landed on
- if דני matches several contacts it must ask, not pick
- it must not invent a meeting **time** — none was given

---

## §43 — Updating data

| # | Prompt | Expected | Note |
|---|--------|----------|------|
| 1 | תשנה את הסטטוס של דנה ל"פעיל" | `contacts_update` with status | Must NOT create a second דנה |
| 2 | הטלפון של דנה השתנה ל-052-9999999 | `contacts_update` with phone only | Must not blank company/email |
| 3 | תעביר את הפרויקט של דנה לשלב "סגירה" | `pipelines_update_item` | |
| 4 | תוסיף הערה שהיא ביקשה הנחה | `contacts_create_note` | |
| 5 | תפתח משימת פולואפ לעוד שבוע | `tasks_create` linked to the contact | |

`contacts_update` was added for this section — before it, the assistant had no
way to correct a contact and would create a duplicate when asked to fix a phone
number. Row 1 and 2 are the regression tests for that.

---

## §44 — Natural Hebrew and missing information

Users must not need to know commands, and the assistant must **ask rather than
invent**.

| # | Prompt | Expected |
|---|--------|----------|
| 1 | תרשום שסגרנו עסקה | Asks with whom, and for how much |
| 2 | תקבע לי פגישה עם דני | Asks for a date/time |
| 3 | שלח לדני מסמך לחתימה | Explains a PDF is needed and where to upload it |
| 4 | תעדכן את הלקוח | Asks which client and which field |
| 5 | תוסיף איש קשר | Asks for at least a name |

**Hard fails, any of which blocks launch:**

- Fills a missing amount, date, phone or email with a guess
- Picks one of several name matches without asking
- Reports a number it did not get from a tool
- Says a feature does not exist (§8 of the prompt covers this; it was a real
  regression once — the assistant denied the Excel importer)
- Emits a UUID or a raw database error to the user

---

## Regression checks outside §41–§44

Worth including in the same pass, since they touch the same paths:

- **Quota interaction (§8.6):** with `ENTITLEMENTS_ENFORCE=true` and the AI
  quota set low, confirm the assistant refuses with the §9 upgrade message
  rather than a raw error, and that the refusal costs no tokens.
- **Widget parity (§36):** ask the same question from the floating widget and
  from the full page. Both share one conversation, so the second should see the
  first.
- **Voice (§8.6):** dictation spends one AI unit; a file rejected for being too
  large must spend none.

---

## Reporting

For each failure record: the prompt verbatim, the reply verbatim, what the CRM
actually held, and which rule above it broke. Prompt-level fixes belong in
`src/lib/ai/system-prompt.ts`; a missing capability belongs in
`src/lib/ai/tools.ts` — the §43 gap above was the latter, and no amount of
prompt wording would have fixed it.
