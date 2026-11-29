/**
 * Copilot resilience test against the fake Gemini (scripts/mock-gemini.py), using the real SDK.
 *   python3 scripts/mock-gemini.py &   then   npm run test:fallback
 */
import { getDataset } from "../src/lib/dataset";
import { geminiModel, resetModelState, runCopilot } from "../src/lib/copilot/agent";
import { sql } from "../src/lib/db";

const MOCK = "http://127.0.0.1:8765";
process.env.GEMINI_BASE_URL = MOCK;
let fails = 0;

async function scenario(mode: string, preferred: string, expect: (r: { ok: boolean; text: string; ms: number; notices: string[] }) => boolean, label: string) {
  await fetch(`${MOCK}/__mode`, { method: "POST", body: JSON.stringify({ mode }) });
  resetModelState();
  const ds = await getDataset();
  const notices: string[] = [];
  const t0 = Date.now();
  let ok = true;
  let text = "";
  try {
    const out = await runCopilot({
      model: geminiModel("dummy", preferred),
      ds,
      asOf: "2025-03-15",
      history: [],
      message: "Are we on track?",
      onEvent: (e) => e.type === "notice" && notices.push(e.text),
    });
    text = out.reply;
  } catch (e) {
    ok = false;
    text = `${(e as Error).constructor.name}: ${(e as Error).message}`;
  }
  const ms = Date.now() - t0;
  const calls = await (await fetch(`${MOCK}/__calls`)).json();
  const pass = expect({ ok, text, ms, notices });
  if (!pass) fails++;
  console.log(`${pass ? "PASS" : "FAIL"}  ${label} [${mode}] ${ms} ms -> ${text.slice(0, 90)}\n      notices: ${notices.join(" | ") || "-"}; calls: ${calls.join(",")}`);
}

async function main() {
  await scenario("ok", "gemini-3.8-flash", (r) => r.ok && r.text.includes("3.8") && r.ms < 2000, "healthy model answers directly");
  await scenario("e503_37", "gemini-3.7-flash", (r) => r.ok && !r.text.includes("3.7") && r.ms < 3000, "503 overloaded -> next model (SDK error objects)");
  await scenario("e504_38", "gemini-3.8-flash", (r) => r.ok && r.text.includes("3.7") && r.ms < 3000, "504 deadline -> next model");
  await scenario("hang38", "gemini-3.8-flash", (r) => r.ok && r.text.includes("3.7") && r.ms < 20000, "hanging model -> parallel model after 8s");
  await scenario("slow_all", "gemini-3.8-flash", (r) => r.ok && r.ms < 45000, "all models slow (12s/call) -> still answers");
  await scenario("no_thinking", "gemini-3.8-flash", (r) => r.ok && r.ms < 3000, "model rejects thinking setting -> retried without");
  await scenario("bad_request", "gemini-3.8-flash", (r) => !r.ok && /INVALID_ARGUMENT|Invalid JSON/.test(r.text) && r.ms < 3000, "real error -> fails fast, no fallback");
  await scenario("all_hang", "gemini-3.8-flash", (r) => !r.ok && r.ms < 52000, "all models hang -> clean stop inside 50s budget");
  console.log(fails ? `\n${fails} FAILURES` : "\nAll fallback scenarios passed");
  await sql.end();
  process.exit(fails ? 1 : 0);
}
main();
