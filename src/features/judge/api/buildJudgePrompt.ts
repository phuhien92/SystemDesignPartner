import type { ChatMessage } from "../../../shared/lib/ai/chatCompletion";
import type { InteractionEvent, RecordingSession } from "../../../entities/recording";
import { CHECKLIST, type EvidenceLine, type Scored } from "../../interviews/model/checklist";
import { QUESTION_ELEMENT_ID } from "../../../entities/interview";
import { RUBRIC_DIMENSIONS } from "../../interviews/model/feedback";
import { audioOnlySegments, formatClock as formatClockMs, transcriptToText } from "../../interviews/model/transcript";

function formatElapsed(ms: number): string {
  const totalSec = Math.floor(ms / 1000);
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${String(min).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
}

const CONVERSATION_ACTIONS: readonly string[] = ["speech", "candidate_question", "interviewer_response"];

const MAX_EVENTS = 200;
const KEEP_EVENTS = 50;

const QUESTION_MARK = "(the question)";

const oneSpace = (text: string) => text.replace(/\s+/g, " ").trim();

/**
 * The ids of the text the app put on the board as the question. Only these are redacted, so a candidate's "Rate
 * limiter service" box survives a question titled "Rate limiter". The app gives the question a fixed id, and the
 * recorder notes it at Start, so it is known even if the question is removed before any event names it. A recording
 * from before that has none, so the question is the free text that was there when recording began (no creation event)
 * and starts with the question, on the final board or in the history of an edit, which survives the element's deletion.
 */
function questionIds(session: RecordingSession): Set<string> {
  const ids = new Set([QUESTION_ELEMENT_ID]);
  const question = oneSpace(session.question ?? "");
  const known = session.finalScene.elements.some((el) => el.id === QUESTION_ELEMENT_ID) || session.events.some((e) => e.elementId === QUESTION_ELEMENT_ID);
  if (known || !question) return ids;
  const created = new Set(session.events.filter((e) => e.action === "element_created").map((e) => e.elementId));
  for (const el of session.finalScene.elements) {
    if (el.type === "text" && !el.containerId && el.text && !created.has(el.id) && oneSpace(String(el.text)).startsWith(question)) ids.add(el.id);
  }
  // The edit summary is `Edited text from "<old>" to "<new>"` and <old> may itself contain quotes, so the known question
  // is matched against what follows the opening quote rather than splitting at a delimiter.
  const opening = 'Edited text from "';
  for (const e of session.events) {
    if (e.action !== "text_edited" || !e.elementId || created.has(e.elementId) || !e.summary.startsWith(opening)) continue;
    if (oneSpace(e.summary.slice(opening.length)).startsWith(question)) ids.add(e.elementId);
  }
  return ids;
}

/**
 * Replaces the question the app wrote with a marker. The board wraps the question onto several lines, so the match
 * ignores how whitespace is broken; whatever the candidate added stays.
 */
function withoutQuestion(text: string, question: string | undefined): string {
  const words = question?.split(/\s+/).filter(Boolean) ?? [];
  if (words.length === 0) return text;
  const escaped = words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return text.replace(new RegExp(escaped.join("\\s+"), "g"), QUESTION_MARK);
}

/**
 * The drawing events an interview's judge may be shown: no conversation, and no copy of the question the app wrote.
 * Editing the question's own text records its original wording in the event summary, so that wording is replaced.
 */
function timelineEvents(session: RecordingSession): InteractionEvent[] {
  if (!session.interview) return session.events;
  const ids = questionIds(session);
  return session.events
    .filter((e) => !CONVERSATION_ACTIONS.includes(e.action) && e.action !== "question_generated")
    .map((e) => (e.elementId && ids.has(e.elementId) ? { ...e, summary: withoutQuestion(e.summary, session.question) } : e));
}

function buildEventTimeline(session: RecordingSession): string {
  const events = timelineEvents(session);
  const maxEvents = MAX_EVENTS;
  const keep = KEEP_EVENTS;

  if (events.length <= maxEvents) {
    return events
      .map((e) => {
        const elapsed = e.elapsedMs != null ? formatElapsed(e.elapsedMs) : "??:??";
        return `${String(e.seq).padStart(4)}  ${elapsed}  ${e.action.padEnd(20)} ${e.summary}`;
      })
      .join("\n");
  }

  const first = events.slice(0, keep);
  const middle = events.slice(keep, events.length - keep);
  const last = events.slice(events.length - keep);
  const line = (e: InteractionEvent) =>
    `${String(e.seq).padStart(4)}  ${e.elapsedMs != null ? formatElapsed(e.elapsedMs) : "??:??"}  ${e.action.padEnd(20)} ${e.summary}`;

  const lines = first.map(line);
  if (session.interview) {
    lines.push(`  ... (${middle.length} events in the middle, summarized every ${BUCKET_MS / 60000} minutes) ...`);
    lines.push(...summarizeBuckets(middle));
  } else {
    // A plain recording keeps the cut it always had; only interviews are scored on the new input.
    lines.push(`  ... (${middle.length} events omitted — summarized below) ...`);
    lines.push(
      `  Middle summary: ${middle.filter((e) => e.action === "speech").length} speech events, ${middle.filter((e) => e.action !== "speech").length} drawing events`,
    );
  }
  lines.push(...last.map(line));
  return lines.join("\n");
}

const BUCKET_MS = 5 * 60_000;

/** The events in a span that wrote words on the board, at most five; the five-minute summary quotes these. */
function typedWords(events: InteractionEvent[]): InteractionEvent[] {
  return events.filter((e) => (e.action === "text_edited" || e.action === "element_created") && /["“]/.test(e.summary)).slice(0, 5);
}

/** The middle of a long timeline grouped by five minutes of the session clock, in order. */
function bucketsOf(events: InteractionEvent[]): [number, InteractionEvent[]][] {
  const buckets = new Map<number, InteractionEvent[]>();
  for (const e of events) {
    const b = Math.floor((e.elapsedMs ?? 0) / BUCKET_MS);
    buckets.set(b, [...(buckets.get(b) ?? []), e]);
  }
  return [...buckets.entries()].sort((a, b) => a[0] - b[0]);
}

/** One line per five minutes of the session clock: counts by action, plus the words typed on the board in that span. */
function summarizeBuckets(events: InteractionEvent[]): string[] {
  return bucketsOf(events)
    .map(([b, list]) => {
      const counts: Record<string, number> = {};
      for (const e of list) counts[e.action] = (counts[e.action] ?? 0) + 1;
      const typed = typedWords(list).map((e) => `[${formatElapsed(e.elapsedMs ?? 0)}] ${e.summary}`);
      const parts = Object.entries(counts).map(([a, n]) => `${n} ${a}`).join(", ");
      return `  ${formatElapsed(b * BUCKET_MS)}-${formatElapsed((b + 1) * BUCKET_MS)}: ${parts}${typed.length ? `; ${typed.join("; ")}` : ""}`;
    });
}

function buildFinalSceneSummary(session: RecordingSession): string {
  const elements = session.finalScene.elements;
  if (elements.length === 0) return "(no elements)";

  const byType: Record<string, number> = {};
  const textContents: string[] = [];

  for (const el of elements) {
    const type = el.type || "unknown";
    byType[type] = (byType[type] || 0) + 1;

    if (type === "text" && el.text) {
      const text = String(el.text).slice(0, 80);
      const x = Math.round(el.x);
      const y = Math.round(el.y);
      textContents.push(`  - "${text}" at (${x}, ${y})`);
    }
  }

  const typeSummary = Object.entries(byType)
    .map(([t, c]) => `${c} ${t}`)
    .join(", ");

  const lines = [`Elements (${elements.length} total): ${typeSummary}`];
  if (textContents.length > 0) {
    lines.push("Text elements:");
    lines.push(...textContents);
  }

  return lines.join("\n");
}

function oneLine(text: string, max = 80): string {
  return text.replace(/\s+/g, " ").trim().slice(0, max);
}

/**
 * The saved board as boxes and the arrows between them, built from each arrow's two saved ends. The question text the
 * app puts on the board is left out: the judge already has it as the question.
 */
export function buildBoardSummary(session: RecordingSession): string {
  const ids = questionIds(session);
  const elements = session.finalScene.elements
    .filter((el) => !el.isDeleted)
    .map((el) => (ids.has(el.id) ? { ...el, text: withoutQuestion(String(el.text), session.question) } : el));
  const labelOf = new Map<string, string>();
  for (const el of elements) {
    if (el.type === "text" && el.containerId && el.text) labelOf.set(el.containerId, oneLine(String(el.text)));
  }
  const notes = elements.filter(
    (el) => el.type === "text" && !el.containerId && el.text && !(ids.has(el.id) && String(el.text).replaceAll(QUESTION_MARK, "").trim() === ""),
  );
  const arrows = elements.filter((el) => el.type === "arrow");
  const boxes = elements.filter((el) => el.type !== "text" && el.type !== "arrow");
  if (boxes.length + arrows.length + notes.length === 0) return "(nothing drawn)";

  const names = new Map<string, string>();
  const lines = [`Boxes and shapes (${boxes.length}):`];
  boxes.forEach((el, i) => {
    const name = `B${i + 1}`;
    names.set(el.id, name);
    const label = labelOf.get(el.id);
    lines.push(`  ${name} ${el.type}${label ? ` "${label}"` : " (no label)"} at (${Math.round(el.x)}, ${Math.round(el.y)})`);
  });
  // An arrow can end on a free note; it is named N1, N2... so the connection stays readable.
  notes.forEach((el, i) => names.set(el.id, `N${i + 1}`));

  const end = (b: { elementId: string } | null | undefined) => {
    const name = b ? names.get(b.elementId) : undefined;
    if (!b || !name) return "(unattached)";
    const label = labelOf.get(b.elementId) ?? (name.startsWith("N") ? oneLine(String(elements.find((e) => e.id === b.elementId)?.text ?? "")) : undefined);
    return label ? `${name} "${label}"` : name;
  };
  lines.push(`Connections (${arrows.length} arrows):`);
  for (const el of arrows) {
    // The arrowheads say which way it points; with none at all it only joins the two ends.
    const head = Boolean(el.endArrowhead);
    const tail = Boolean(el.startArrowhead);
    const [from, to] = tail && !head ? [el.endBinding, el.startBinding] : [el.startBinding, el.endBinding];
    const link = head && tail ? "<->" : head || tail ? "->" : "--";
    const label = labelOf.get(el.id);
    lines.push(`  ${end(from)} ${link} ${end(to)}${label ? ` [label: "${label}"]` : ""}`);
  }
  if (notes.length > 0) {
    lines.push("Notes written on the board (not inside a shape):");
    notes.forEach((el, i) => lines.push(`  N${i + 1} "${oneLine(String(el.text))}" at (${Math.round(el.x)}, ${Math.round(el.y)})`));
  }
  return lines.join("\n");
}

const OLD_FORMAT = `Then give:
- Overall score (1-5), on the same anchors, reflecting the dimension scores
- Strengths — list all notable strengths with specific evidence
- Improvements — list all areas for improvement with concrete examples of what to say/do instead
Be constructive. Write each improvement as one string in this form: "Dimension, mm:ss: what happened. Next time: the exact thing to say or draw."

Respond in valid JSON matching this schema:
{
  "dimensions": [
    { "name": string, "score": number, "observations": [string, string, ...] }
  ],
  "overallScore": number,
  "strengths": [string, string, ...],
  "improvements": [string, string, ...]
}`;

function interviewSections(session: RecordingSession, withLevel: boolean): string {
  if (!session.interview) return "";
  const lines = withLevel ? [`\n## Candidate Level\n\n${session.interview.level}\n`] : [""];
  const turns = session.transcript ?? [];
  const spoken = audioOnlySegments(session.transcription ?? [], turns, session.audioGaps).map((s) => ({ startMs: s.startMs, line: `[${formatClockMs(s.startMs)}] Candidate (recorded audio): ${s.text}` }));
  const chat = turns.map((t) => ({ startMs: t.startMs, line: transcriptToText([t]) }));
  const all = [...chat, ...spoken].sort((a, b) => a.startMs - b.startMs).map((l) => l.line);
  lines.push(`## Transcript\n\nEverything said, with session-clock times (pauses removed):\n\n${all.length > 0 ? all.join("\n") : "(nothing was said)"}\n`);
  return lines.join("\n");
}

/**
 * What a quote may come from: the candidate's own turns and recorded narration, and exactly the drawing records the
 * prompt shows (the board lines and the timeline events it prints or quotes). The question the app wrote is in neither.
 */
export function candidateEvidence(session: RecordingSession): EvidenceLine[] {
  const turns = session.transcript ?? [];
  const spoken = audioOnlySegments(session.transcription ?? [], turns, session.audioGaps).map((s) => ({ text: s.text, atMs: s.startMs }));
  const said = turns.filter((t) => t.role === "user").map((t) => ({ text: t.text, atMs: t.startMs }));
  const board = buildBoardSummary(session).split("\n").map((text) => ({ text }));
  const events = timelineEvents(session);
  const shown = events.length <= MAX_EVENTS
    ? events
    : [
        ...events.slice(0, KEEP_EVENTS),
        ...bucketsOf(events.slice(KEEP_EVENTS, events.length - KEEP_EVENTS)).flatMap(([, list]) => typedWords(list)),
        ...events.slice(events.length - KEEP_EVENTS),
      ];
  const drawn = shown.map((e) => ({ text: e.summary, atMs: e.elapsedMs }));
  return [...said, ...spoken, ...board, ...drawn];
}

const CHECKLIST_TEXT = RUBRIC_DIMENSIONS.map(
  (dimension) =>
    `${dimension}\n${CHECKLIST.filter((c) => c.dimension === dimension)
      .map((c) => `  ${c.id}: ${c.text}`)
      .join("\n")}`,
).join("\n\n");

const CHECKLIST_SYSTEM = `You are a senior system design interviewer checking a practice interview against a checklist.

You are given the interview question, everything said (with session-clock times), the drawing timeline, and the final board as boxes and the arrows between them.

Answer each check below with yes or no. Do not give scores, a rating or a hire call; the app works those out. The level the candidate chose is not shown to you and does not change any check.

${CHECKLIST_TEXT}

Rules:
- Write the evidence first. "quote" is the candidate's own words (or the board element) that meet the check, copied exactly. "at" is its mm:ss on the session clock. If you cannot quote it, the answer is "met": false with an empty quote.
- Only the candidate's words and drawing count; an interviewer's words never meet a check. An idea the interviewer supplied meets a check only if the candidate then developed it in their own words or on the board; set "hinted": true for it. An ordinary follow-up question that supplies no idea is not a hint.
- Ignore length, jargon and a confident tone. Judge only whether the candidate did the thing. A short, plain answer that does it meets the check; a long, fluent one that does not, does not.
- The candidate may type or speak, and both appear as "Candidate:" lines. They count the same: credit clear reasoning shared alongside drawing in either way, and apply the same standard to drawing that is never explained.
- Judge each check on its own. Do not let one answer decide another.
- Never invent a quote, time or source. "At no point did the candidate say X" is a "met": false.

Respond with valid JSON and nothing else, one entry for every check id above:
{
  "checks": [
    { "id": string, "quote": string, "at": "mm:ss" | "", "hinted": boolean, "met": boolean }
  ]
}`;

const ASK = "\n\nBased on the above, provide your evaluation in the required JSON format.";

export function buildJudgePrompt(session: RecordingSession): ChatMessage[] {
  if (session.interview) return buildChecklistPrompt(session);

  const systemMessage = `You are a senior system design interviewer evaluating a candidate's high-level design (HLD) interview performance.

You are given a recording of the candidate's drawing and verbal explanations on an Excalidraw canvas.

The recording contains two types of events:
- Drawing events: element creation, movement, resizing, text editing, etc.
- Speech events: what the candidate said.

Evaluate the candidate on these 8 dimensions:

1. Requirements & Scope — Did they identify functional and non-functional requirements? Did they proactively scope out what is NOT being built? Did they clarify ambiguity before diving in? Did they turn the interviewer's numbers into rough QPS, storage or bandwidth estimates (for example DAU × actions ÷ 86,400; peak 2–5× average; records × size × retention)? Order of magnitude is enough.
2. Problem Navigation — How did they flow through the design? Did they identify the hardest part (the crux) early? Was their ordering of decisions logical? Judge pacing against this budget, scaled to the session's real length: about 15% scoping, 35% high-level design, 35% deep dive, 10% wrap-up. Cite the mm:ss when the first component was drawn and when the first deep dive began.
3. High-Level Architecture — Is the overall structure sound? Are major components identified with clear responsibilities? Does the data flow make sense end-to-end?
4. Tradeoffs & Reasoning — Did they consider alternatives? Did they explain pros/cons and justify their choices with clear reasoning? A strong answer picks the 2–3 hardest or most critical parts and compares at least two options for each before choosing, with a reason.
5. Deep Dives — Did they go deep on the critical-path components? Did they demonstrate technical depth where it mattered most? Did each deep dive compare at least two options before picking one?
6. Scalability — Did they address how the system grows? Caching, load balancing, partitioning, CDN usage, etc. Also check: redundancy and single points of failure; queues for work that need not be synchronous; cache invalidation or TTL; hot keys or hot shards. Lower the score for parts added without a stated bottleneck (sharding before replicas and caching, many services where one would do, a cache with no read-heavy path).
7. Data & API Design — Is the data model appropriate? Are API contracts well-defined? Did they consider failure modes?
8. Communication — Did they articulate their thinking clearly for a future viewer? Did they explain their reasoning out loud as they drew, or did they go silent? Did they use analogies or simple language to make complex ideas accessible? Did they wrap up by summarizing the design end to end, naming its bottlenecks and next improvements, and saying what they did not cover?

For each dimension, provide:
- A score from 1 to 5, where 5 = every relevant check met, with numbers and named tradeoffs; 3 = the design works but skips some of estimates, redundancy or wrap-up; 1 = architecture drawn before requirements or numbers
- Observations — each one captures a specific moment from the recording and explains its impact on this dimension

Be evidence-based. Quote the candidate's actual actions. When something is missing, note that "at no point did the candidate address X" rather than assuming they thought about it.

${OLD_FORMAT}`;

  return [
    { role: "system", content: systemMessage },
    { role: "user", content: `${buildInterviewRecord(session, false)}${ASK}` },
  ];
}

/**
 * The session record: question, transcript, drawing timeline and final board or scene. The level is included for the
 * coaching call and the tutor; the three checklist runs and the plain Judge pass `withLevel` false so scoring never sees it.
 */
export function buildInterviewRecord(session: RecordingSession, withLevel = true): string {
  const durationMin = Math.floor(session.durationMs / 60000);
  const durationSec = Math.floor((session.durationMs % 60000) / 1000);
  const durationStr = `${durationMin}m ${durationSec}s`;
  const question =
    session.question?.trim() ||
    "(full text not recorded; see the question_generated event in the timeline)";

  return `## Session: ${session.canvasName || "Untitled"}

- Duration: ${durationStr}
- Total events: ${session.eventCount}
- Started: ${session.startedAt}
- Ended: ${session.endedAt}

## Interview Question

${question}
${interviewSections(session, withLevel)}
## Event Timeline

${buildEventTimeline(session)}

## ${session.interview ? "Final Board" : "Final Scene"}

${session.interview ? buildBoardSummary(session) : buildFinalSceneSummary(session)}`;
}

function buildChecklistPrompt(session: RecordingSession): ChatMessage[] {
  return [
    { role: "system", content: CHECKLIST_SYSTEM },
    { role: "user", content: `${buildInterviewRecord(session, false)}${ASK}` },
  ];
}

/**
 * The last call writes the feedback around results the app already settled. It sees the voted checks and the hire call
 * and may not change them.
 */
export function buildWriteupPrompt(session: RecordingSession, scored: Scored): ChatMessage[] {
  const level = session.interview?.level ?? "Mid-level";
  const results = scored.dimensions
    .map((d) => `${d.name}: ${d.score}/5\n${d.observations.map((o) => `  - ${o}`).join("\n")}`)
    .join("\n\n");
  const system = `You are a senior system design interviewer writing feedback for a candidate after a practice interview.

The scoring is already done by a fixed checklist; you do not score. You are given each area's result and the evidence behind it, the hire call for the ${level} level with the reason the app's rule gave it, and the session. Explain the result; never change, soften or contradict a score or the hire call.

Write times as "mm:ss" on the session clock. Never invent a link, article, quote or source. Use only evidence in the results, transcript, timeline and board.

Respond in valid JSON matching this schema (and nothing else):
{
  "summary": string,
  "takeaways": [
    { "title": string, "detail": string, "moments": [{ "at": "mm:ss", "label": string }] }
  ],
  "doDifferently": [
    { "title": string, "whatHappened": string, "example": string, "drill": string, "moments": [{ "at": "mm:ss", "label": string }] }
  ],
  "keepDoing": [
    { "title": string, "detail": string, "moments": [{ "at": "mm:ss", "label": string }] }
  ]
}
summary says in a few sentences what decided the hire call. takeaways are the two or three things that mattered most. In doDifferently, "example" is the exact thing to say or draw next time and "drill" is a short exercise to practice it. Base doDifferently on checks that were not seen and keepDoing on checks that were.`;
  const user = `${buildInterviewRecord(session, true)}

## Checklist Result

Hire call for ${level}: ${scored.decision} (${scored.confidence} confidence). Overall ${scored.overallScore}/5.\nWhy: ${scored.reason}

${results}

Write the feedback in the required JSON format.`;
  return [
    { role: "system", content: system },
    { role: "user", content: user },
  ];
}
