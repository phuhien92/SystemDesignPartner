// Films the explainer's footage from the real app, driven over the Chrome DevTools Protocol.
//
//   OPENROUTER_API_KEY=... node capture/capture.mjs [framesDir]
//
// The app runs from the repository's build (run `pnpm run build` at the repository root first) with a
// throwaway --user-data-dir under the system temp folder, so nothing from a real data folder is read or
// written. The key is written only into that scratch folder's settings.json, which is deleted at the end.
// Interviewer replies, the three scoring runs and the tutor's answer are the model's own: nothing is stubbed.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, existsSync, readdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..", "..", "..");
const framesDir = path.resolve(process.argv[2] ?? path.join(here, "..", "public", "frames"));
const apiKey = process.env.OPENROUTER_API_KEY;
if (!apiKey) throw new Error("Set OPENROUTER_API_KEY: the clip shows the model's own words.");
if (!existsSync(path.join(repoRoot, "dist-electron", "main.js"))) throw new Error("Run `pnpm run build` at the repository root first.");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const port = 9300 + Math.floor(Math.random() * 600);
const userData = mkdtempSync(path.join(os.tmpdir(), "sdp-explainer-"));
// The scratch folder is the only place the app may write; refuse anything else.
if (path.dirname(userData) !== os.tmpdir()) throw new Error("The scratch data folder must sit directly in the temp folder.");
writeFileSync(path.join(userData, "settings.json"), JSON.stringify({ openRouterApiKey: apiKey, geminiApiKey: "" }));

rmSync(framesDir, { recursive: true, force: true });
mkdirSync(framesDir, { recursive: true });

const electronBin = path.join(repoRoot, "node_modules", ".bin", "electron");
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
delete env.OPENROUTER_API_KEY;
const app = spawn(electronBin, [".", `--user-data-dir=${userData}`, `--remote-debugging-port=${port}`], { cwd: repoRoot, env, stdio: "ignore" });
const cleanup = () => {
  app.kill();
  rmSync(userData, { recursive: true, force: true });
};
process.on("exit", cleanup);
process.on("SIGINT", () => process.exit(1));

// ---------- CDP ----------
let page;
for (let i = 0; i < 60 && !page; i++) {
  await sleep(500);
  try {
    const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
    page = targets.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
  } catch {}
}
if (!page) throw new Error("The app did not open.");
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0;
const pending = new Map();
ws.onmessage = (m) => {
  const msg = JSON.parse(m.data);
  if (msg.id && pending.has(msg.id)) pending.get(msg.id)(msg);
};
const send = (method, params = {}) =>
  new Promise((res) => {
    const i = ++id;
    pending.set(i, res);
    ws.send(JSON.stringify({ id: i, method, params }));
  });
// 1280x720 at 1.5x gives 1920x1080 screenshots.
await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 720, deviceScaleFactor: 1.5, mobile: false });

const evaluate = async (expression) => {
  const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 400));
  return r.result.result?.value;
};
const shot = async (name) => {
  await evaluate("window.getSelection().removeAllRanges(); true");
  const r = await send("Page.captureScreenshot", { format: "png" });
  writeFileSync(path.join(framesDir, `${name}.png`), Buffer.from(r.result.data, "base64"));
  console.log("frame", name);
};
const waitFor = async (what, test, ms = 120000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await evaluate(test)) return;
    await sleep(500);
  }
  const text = await evaluate("document.body.innerText.slice(0,800)").catch(() => "");
  await shot("timeout").catch(() => {});
  throw new Error(`Timed out waiting for ${what}. Page said: ${text}`);
};
const click = (text, scope = "document") =>
  evaluate(
    `(()=>{const b=[...${scope}.querySelectorAll('button')].find(b=>(b.textContent.trim()||b.getAttribute('aria-label')||'').startsWith(${JSON.stringify(text)})); if(!b) throw new Error('no button ' + ${JSON.stringify(text)}); b.click(); return true})()`,
  );
const key = async (k, code, text) => {
  const vk = k === "Enter" ? 13 : k === "Escape" ? 27 : 0;
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, text, windowsVirtualKeyCode: vk });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk });
};
const mouse = (type, x, y, buttons = 1) => send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons, clickCount: 1 });
const drag = async (x1, y1, x2, y2) => {
  await mouse("mouseMoved", x1, y1, 0);
  await mouse("mousePressed", x1, y1);
  // A human-speed drag: 25 moves over half a second.
  for (let i = 1; i <= 25; i++) {
    await mouse("mouseMoved", x1 + ((x2 - x1) * i) / 25, y1 + ((y2 - y1) * i) / 25);
    await sleep(20);
  }
  await mouse("mouseReleased", x2, y2, 0);
  await sleep(150);
};
// Excalidraw's app object, found through React's fiber, to pick tools and clear the selection.
const APP = `(()=>{const el=[...document.querySelectorAll('.excalidraw')].find(e=>e.offsetParent); const k=Object.keys(el).find(k=>k.startsWith('__reactFiber')); let f=el[k]; while(f){ if(f.stateNode && typeof f.stateNode.updateScene==='function') return f.stateNode; f=f.return; } throw new Error('no app'); })()`;
const deselect = () => evaluate(`(${APP}).setAppState({selectedElementIds:{}, selectedGroupIds:{}, selectedLinearElement:null, editingLinearElement:null}); true`);
const tool = (type) => evaluate(`(${APP}).setActiveTool({type:'${type}'}); true`);
const box = async (x, y, w, h, label) => {
  await tool("rectangle");
  await drag(x, y, x + w, y + h);
  await key("Enter", "Enter", "\r");
  await sleep(150);
  await send("Input.insertText", { text: label });
  await key("Escape", "Escape");
  await sleep(150);
  await deselect();
  await sleep(200);
};
const arrow = async (x1, y1, x2, y2) => {
  await tool("arrow");
  await drag(x1, y1, x2, y2);
  await sleep(150);
  await deselect();
  await tool("selection");
  await sleep(200);
};

// The candidate's typed answers are scripted; the replies to them are the model's.
const CANDIDATE = [
  "Core features: browse and search products, a cart, checkout with payment, and order history. Product pages must load in under 200 ms and reads outnumber writes about 100 to 1. Recommendations are out of scope.",
  "The API service reads products from a database, with a cache in front of it for the hot pages. Checkout writes orders to the same database.",
  "Payment is slow and can fail, so checkout puts the order on a queue and a payment worker settles it. The order id is the idempotency key, so a retry never charges twice.",
];
const panelText = `(()=>{const p=document.querySelector('.chatbot-panel'); return p ? p.innerText : ''})()`;
// Types a message, sends it and waits for the reply to arrive and stop growing.
const say = async (text, name) => {
  const before = (await evaluate(panelText)).length;
  await evaluate(`(()=>{const t=[...document.querySelectorAll('textarea')].find(t=>t.placeholder.startsWith('Type a')); t.focus(); return true})()`);
  await send("Input.insertText", { text });
  await sleep(200);
  await click("Send");
  await sleep(400);
  await shot(`${name}-thinking`);
  let last = -1;
  let stable = 0;
  const end = Date.now() + 120000;
  while (Date.now() < end && stable < 4) {
    await sleep(500);
    const len = (await evaluate(panelText)).length;
    if (len > before + text.length + 40 && len === last) stable++;
    else stable = 0;
    last = len;
  }
  if (stable < 4) throw new Error(`No interviewer reply to: ${text.slice(0, 40)}`);
  await shot(`${name}-reply`);
};

try {
  // ---------- Start a practice ----------
  await waitFor("the dashboard", `!![...document.querySelectorAll('button')].find(b=>b.textContent.trim().startsWith('Start a practice'))`, 60000);
  await click("Start a practice");
  await sleep(600);
  // The dialog opens with the app's own sample question filled in; it stays.
  await evaluate(
    `(()=>{const sel=[...document.querySelectorAll('[role=dialog] select')].find(x=>[...x.options].some(o=>o.value==='Senior')); const set=Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set; set.call(sel,'Senior'); sel.dispatchEvent(new Event('change',{bubbles:true})); document.activeElement.blur(); return sel.value})()`,
  );
  await sleep(300);
  await shot("start");

  // ---------- The interview ----------
  await click("Start", "[...document.querySelectorAll('[role=dialog]')].find(d=>d.textContent.includes('Start a practice'))");
  await sleep(2000);
  await evaluate(`(()=>{const b=document.querySelector('button[aria-label="Collapse sidebar"]'); b && b.click(); return true})()`);
  await sleep(600);
  await shot("board-empty");
  await say(CANDIDATE[0], "chat-1");
  await evaluate("document.activeElement && document.activeElement.blur(); true");
  await deselect();
  // The board: client -> API service -> key-value store, with a cache and an id counter.
  await box(250, 260, 110, 64, "Client");
  await shot("board-1");
  await box(430, 260, 140, 64, "API service");
  await arrow(362, 292, 428, 292);
  await shot("board-2");
  await box(640, 260, 160, 64, "Product database");
  await arrow(572, 292, 638, 292);
  await shot("board-3");
  await box(640, 400, 160, 64, "Cache");
  await arrow(545, 326, 690, 398);
  await shot("board-4");
  await say(CANDIDATE[1], "chat-2");
  await evaluate("document.activeElement && document.activeElement.blur(); true");
  await deselect();
  await box(430, 400, 140, 64, "Payment queue");
  await arrow(500, 326, 500, 398);
  await shot("board-5");
  await say(CANDIDATE[2], "chat-3");

  // ---------- End it: the hire call ----------
  await click("End interview");
  await sleep(500);
  await shot("ending");
  await waitFor("the feedback page", `!!document.querySelector('.feedback-hire')`, 900000);
  await sleep(1000);
  await shot("feedback-top");
  console.log((await evaluate("document.body.innerText.slice(0,1200)")) ?? "");

  // ---------- The tutor ----------
  await click("Tutor");
  await sleep(800);
  await evaluate(`(()=>{const t=[...document.querySelectorAll('textarea')].filter(t=>t.offsetParent).pop(); t.focus(); return t.placeholder})()`);
  await send("Input.insertText", { text: "What should I practise next?" });
  await sleep(200);
  await shot("tutor-typed");
  await key("Enter", "Enter", "\r");
  await sleep(500);
  await shot("tutor-thinking");
  await waitFor("the tutor's answer", `!document.body.innerText.includes('Thinking')`, 120000);
  await sleep(1200);
  await shot("tutor-answer");

  // ---------- The replay, scrubbed across the whole session ----------
  await click("Watch replay");
  await waitFor("the replay", `!!document.querySelector('input[type=range][aria-label="Replay position"]')`, 60000);
  await sleep(800);
  const max = Number(await evaluate(`document.querySelector('input[type=range][aria-label="Replay position"]').max`));
  const stops = [0.1, 0.2, 0.28, 0.34, 0.4, 0.46, 0.52, 0.58, 0.64, 0.7, 0.78, 0.86, 0.93, 1];
  for (const [i, f] of stops.entries()) {
    await evaluate(
      `(()=>{const r=document.querySelector('input[type=range][aria-label="Replay position"]'); const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set; set.call(r, String(${Math.round(max * f)})); r.dispatchEvent(new Event('input',{bubbles:true})); r.dispatchEvent(new Event('change',{bubbles:true})); return r.value})()`,
    );
    await sleep(500);
    await shot(`replay-${String(i + 1).padStart(2, "0")}`);
  }
  console.log("frames:", readdirSync(framesDir).length);
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  ws.close();
  cleanup();
  process.exit(process.exitCode ?? 0);
}
