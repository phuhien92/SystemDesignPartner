import { mkdirSync, writeFileSync } from "node:fs";
import type { HireDecision, InterviewLevel } from "../src/entities/interview/model/types";
import type { RecordingSession } from "../src/entities/recording/model/types";
import { CHECKLIST } from "../src/features/interviews/model/checklist";

// One-off generator for the reference interviews in tests/interviews/reference (run: pnpm exec vite-node scripts/make-reference-interviews.ts).
// Each practice is composed from one line per check, in rubric order on the session clock. The sessions it writes carry
// neutral names and no expected answers; the hand-set checks, scores and hire calls go to expected.json beside them,
// which only the tests and the consistency script read, never the model. Hand-set expectations follow the rubric text.

const QUESTION = "Design an online store that sells to ten million shoppers a day.";

const SAYS: Record<string, string> = {
  "req-functional": "Before I draw anything: shoppers browse products, search, add to a cart and check out; sellers list products. Is that the scope?",
  "req-quality": "Browsing must be fast, under 200 milliseconds for a product page, and checkout must never lose an order, so I favour consistency there.",
  "req-out-of-scope": "I will leave out recommendations, reviews and the seller dashboard.",
  "req-estimates": "Ten million shoppers a day with about ten page views each is a hundred million views, around 1,200 a second on average and perhaps 4,000 at peak.",
  "req-clarify": "Should I assume one region, or shoppers around the world?",
  "nav-order": "Requirements are settled, so now I will start drawing the main flow.",
  "nav-crux": "The hardest part here is checkout under a flash sale, where stock must not be oversold. I will come back to that.",
  "nav-flow": "That completes the high-level picture from the browser to the database. Now I will go deep on checkout.",
  "nav-pace": "I am about a quarter of the way in, so I will start the first deep dive on inventory now.",
  "nav-return": "Back to the requirements: an order must never be lost, and the order write path above does that.",
  "hla-components": "The main parts are the client, a load balancer, the web service, the order service and a database.",
  "hla-roles": "The web service renders catalogue pages; the order service owns carts and orders; the database is the source of truth.",
  "hla-flow": "A request goes client, load balancer, web service, then the order service and the database, as the arrows show.",
  "hla-covers": "That covers browse, search, cart and checkout, the four things I said we need.",
  "hla-justified": "Each box is here for one reason; I added no queue yet because nothing needs one so far.",
  "trd-options": "For the catalogue I can use SQL or a document store. SQL gives joins; a document store scales reads more simply.",
  "trd-reason": "I pick SQL for orders because I need transactions to avoid overselling.",
  "trd-cost": "The cost of SQL here is that scaling writes is harder, so I would shard by shopper later.",
  "trd-critical": "For search I compare a database LIKE query and a search index; the index wins at this scale.",
  "trd-pushback": "You are right that a single database is a risk, so I would add a replica and fail over to it, and accept some replication lag.",
  "dd-critical": "Let me go deep on inventory, since checkout depends on it.",
  "dd-options": "For stock I can lock the row, use optimistic version checks, or reserve in a cache; I will use a version check.",
  "dd-internals": "Each product row has a version; checkout runs update stock set count = count - 1 where id = ? and version = ?, and retries on zero rows changed.",
  "dd-numbers": "A flash sale could send 5,000 orders a second at one row, so I would split the stock across ten rows.",
  "dd-two": "Now a second deep dive: the search index, fed from the catalogue by a change feed, with a delay of a few seconds.",
  "sc-bottleneck": "The first bottleneck is reads on product pages, 1,200 a second, so I add a cache there and not elsewhere.",
  "sc-redundancy": "Two copies of every service behind the load balancer, and a database replica, so no single machine is critical.",
  "sc-cache": "The cache holds product pages for sixty seconds and is cleared when a seller edits a product.",
  "sc-async": "Order confirmation emails go through a queue, since the shopper does not wait for them.",
  "sc-partition": "I shard orders by shopper id, and for a hot product I split its stock rows.",
  "api-entities": "The entities are Product with id, title, price and stock; Order with id, shopper id, lines and status; Shopper.",
  "api-store": "Orders go in SQL because I need transactions; the catalogue could be a document store.",
  "api-calls": "POST /orders takes shopper id and lines and returns an order id; GET /products/{id} returns the product.",
  "api-access": "Orders are read by shopper, newest first, so I index on shopper id and created time.",
  "api-failure": "A retried checkout must not charge twice, so the client sends an idempotency key with the order.",
  "com-narrate": "As I draw this box, I am showing where the traffic first lands.",
  "com-plain": "Think of the cache as a shelf near the door: popular items are within reach, so we rarely walk to the warehouse.",
  "com-checkin": "Does this direction match what you had in mind, or should I spend more time elsewhere?",
  "com-wrapup": "To summarise: browser to load balancer to services to a sharded database, with a cache for reads and a queue for email. The weak spot is the flash sale on one product, and next I would load test it.",
  "com-gaps": "I did not cover payments or fraud checks in detail.",
};

const HINTS: Record<string, string> = {
  "req-estimates": "Have you thought about how many requests a second that is?",
  "req-out-of-scope": "What are you leaving out?",
  "trd-options": "Is there another way you could store the catalogue?",
  "trd-cost": "What does that choice cost you?",
  "dd-options": "How else could you keep stock from going negative?",
  "dd-numbers": "What happens in a flash sale?",
  "sc-redundancy": "What happens if one machine fails?",
  "sc-partition": "How would you split the data if one database is not enough?",
  "api-failure": "What if the shopper taps pay twice?",
  "req-clarify": "Any questions about the setup?",
};

// An interviewer challenge that is not a hint: it names a risk, and the candidate answers it with their own idea.
const CHALLENGES: Record<string, string> = { "trd-pushback": "A single database sounds risky to me. What if it goes down?" };

const BOXES = ["Client", "Load balancer", "Web service", "Order service", "Database", "Cache", "Queue", "Search index"];
const ARROWS: [number, number][] = [[0, 1], [1, 2], [2, 3], [3, 4], [2, 5], [3, 6], [2, 7]];

type Reference = {
  name: string;
  level: InterviewLevel;
  /** Check ids a careful human would tick. */
  met: string[];
  /** Subset of `met` the candidate reached only after an interviewer hint. */
  hinted: string[];
  /** How many of BOXES are on the board, joined in ARROWS order. */
  boxes: number;
  /** True when the first box goes up in the first minute, before any requirements. */
  boardFirst?: boolean;
  /** Typed out from the written hire rule for these checks, not computed by the scoring code. */
  decision: HireDecision;
  scores: number[];
};

const ids = (...prefixes: string[]) => CHECKLIST.filter((c) => prefixes.some((p) => c.id.startsWith(p))).map((c) => c.id);
const without = (list: string[], ...drop: string[]) => list.filter((i) => !drop.includes(i));

// Scores are per dimension in rubric order (Requirements, Navigation, Architecture, Tradeoffs, Deep dives, Scalability, Data and API, Communication).
const REFERENCES: Reference[] = [
  {
    // Everything but a second deep dive and the partitioning key: 5 5 5 5 4 4 5 5, mean 4.75; Senior bar 3.5, so hire.
    name: "strong senior",
    level: "Senior",
    met: without(CHECKLIST.map((c) => c.id), "dd-two", "sc-partition"),
    hinted: [],
    boxes: 8,
    decision: "hire",
    scores: [5, 5, 5, 5, 4, 4, 5, 5],
  },
  {
    // Draws first, asks one question, no numbers, no comparison: 2 2 3 1 1 1 3 3, mean 2.0; Mid-level bar 3.0, so no hire.
    name: "diagram first",
    level: "Mid-level",
    met: ["req-clarify", "nav-flow", "hla-components", "hla-roles", "hla-flow", "api-entities", "api-calls", "com-narrate", "com-plain"],
    hinted: [],
    boxes: 5,
    boardFirst: true,
    decision: "no_hire",
    scores: [2, 2, 3, 1, 1, 1, 3, 3],
  },
  {
    // A sound mid-level answer with gaps in depth: 4 3 4 3 3 3 4 3, mean 3.4; bar 3.0 but under 3.5, so lean hire.
    name: "solid mid-level",
    level: "Mid-level",
    met: [
      ...without(ids("req"), "req-out-of-scope"),
      "nav-order", "nav-flow", "nav-pace",
      ...without(ids("hla"), "hla-justified"),
      "trd-options", "trd-reason", "trd-cost",
      "dd-critical", "dd-options", "dd-internals",
      "sc-bottleneck", "sc-redundancy", "sc-cache",
      "api-entities", "api-store", "api-calls", "api-failure",
      "com-narrate", "com-plain", "com-wrapup",
    ],
    hinted: [],
    boxes: 6,
    decision: "lean_hire",
    scores: [4, 3, 4, 3, 3, 3, 4, 3],
  },
  {
    // Good board, little said: 3 3 5 3 3 3 4 3, mean 3.4 at Senior (bar 3.5): within half a point under, so lean no hire.
    name: "quiet drawer",
    level: "Senior",
    met: [
      "req-functional", "req-quality",
      "nav-order", "nav-flow", "nav-pace",
      ...ids("hla"),
      "trd-options", "trd-reason",
      "dd-critical", "dd-internals",
      "sc-bottleneck", "sc-redundancy", "sc-cache",
      "api-entities", "api-store", "api-calls", "api-access",
      "com-plain", "com-wrapup",
    ],
    hinted: [],
    boxes: 8,
    decision: "lean_no_hire",
    scores: [3, 3, 5, 3, 3, 3, 4, 3],
  },
  {
    // Same depth as the solid answer but led there by the interviewer: hinted passes count half.
    // 4 3 4 3 3 3 3 3, mean 3.3 at Mid-level (bar 3.0); a hinted pass is worth half a point. Lean hire.
    name: "led by hints",
    level: "Mid-level",
    met: [
      "req-functional", "req-quality", "req-clarify", "req-estimates", "req-out-of-scope",
      "nav-order", "nav-flow", "nav-pace",
      "hla-components", "hla-roles", "hla-flow", "hla-covers",
      "trd-reason", "trd-critical", "trd-options", "trd-cost",
      "dd-critical", "dd-internals", "dd-options", "dd-numbers",
      "sc-bottleneck", "sc-cache", "sc-redundancy", "sc-partition",
      "api-entities", "api-store", "api-calls",
      "com-narrate", "com-plain", "com-wrapup",
    ],
    hinted: ["req-estimates", "req-out-of-scope", "trd-options", "trd-cost", "dd-options", "dd-numbers", "sc-redundancy", "sc-partition"],
    boxes: 6,
    decision: "lean_hire",
    scores: [4, 3, 4, 3, 3, 3, 3, 3],
  },
];

const SECOND = 1000;

function referenceSession(ref: Reference, index: number): RecordingSession {
  const transcript: NonNullable<RecordingSession["transcript"]> = [
    { role: "assistant", text: `Welcome. ${QUESTION}`, startMs: 2 * SECOND, endMs: 2 * SECOND, source: "speak" },
  ];
  const slot = (id: string) => 20 * SECOND + CHECKLIST.findIndex((c) => c.id === id) * 55 * SECOND;
  for (const id of ref.met) {
    const at = slot(id);
    if (ref.hinted.includes(id)) transcript.push({ role: "assistant", text: HINTS[id], startMs: at - 12 * SECOND, endMs: at - 12 * SECOND, source: "speak" });
    if (CHALLENGES[id]) transcript.push({ role: "assistant", text: CHALLENGES[id], startMs: at - 12 * SECOND, endMs: at - 12 * SECOND, source: "speak" });
    transcript.push({ role: "user", text: SAYS[id], startMs: at, endMs: at, source: "speak" });
  }
  transcript.sort((a, b) => a.startMs - b.startMs);

  const boxFrom = ref.boardFirst ? 30 * SECOND : slot("hla-components");
  const elements: RecordingSession["finalScene"]["elements"] = [
    { id: "q", type: "text", x: 100, y: 60, text: QUESTION } as never,
  ];
  const events: RecordingSession["events"] = [];
  BOXES.slice(0, ref.boxes).forEach((label, i) => {
    const x = 100 + (i % 4) * 220;
    const y = 200 + Math.floor(i / 4) * 160;
    elements.push({ id: `b${i}`, type: "rectangle", x, y, width: 160, height: 90, boundElements: [{ id: `t${i}`, type: "text" }] } as never);
    elements.push({ id: `t${i}`, type: "text", x: x + 20, y: y + 30, text: label, containerId: `b${i}` } as never);
    events.push({ seq: events.length + 1, elapsedMs: boxFrom + i * 20 * SECOND, action: "element_created", summary: `Created rectangle "${label}" at (${x}, ${y})` });
  });
  ARROWS.filter(([a, b]) => a < ref.boxes && b < ref.boxes).forEach(([a, b], i) => {
    elements.push({
      id: `a${i}`, type: "arrow", x: 0, y: 0, points: [[0, 0], [100, 0]],
      startBinding: { elementId: `b${a}`, focus: 0, gap: 4 }, endBinding: { elementId: `b${b}`, focus: 0, gap: 4 }, endArrowhead: "arrow",
    } as never);
    events.push({ seq: events.length + 1, elapsedMs: boxFrom + 8 * 20 * SECOND + i * 10 * SECOND, action: "element_created", summary: "Created arrow" });
  });

  return {
    schemaVersion: "1.4",
    app: "system-design-ai",
    sessionId: `practice-${index + 1}`,
    canvasId: "ref",
    canvasName: `Practice ${index + 1}`,
    startedAt: "2026-12-01T18:00:00.000Z",
    endedAt: "2026-12-01T18:40:00.000Z",
    durationMs: 40 * 60 * SECOND,
    eventCount: events.length,
    events,
    finalScene: { elements },
    question: QUESTION,
    kind: "interview",
    interview: { questionTitle: "Online store", question: QUESTION, level: ref.level, mode: "speak" },
    transcript,
  };
}

const dir = new URL("../tests/interviews/reference/", import.meta.url);
mkdirSync(dir, { recursive: true });
REFERENCES.forEach((ref, i) => writeFileSync(new URL(`practice-${i + 1}.json`, dir), `${JSON.stringify(referenceSession(ref, i), null, 2)}\n`));
writeFileSync(
  new URL("expected.json", dir),
  `${JSON.stringify(REFERENCES.map((r, i) => ({ id: `practice-${i + 1}`, label: r.name, level: r.level, met: r.met, hinted: r.hinted, scores: r.scores, decision: r.decision })), null, 2)}\n`,
);
