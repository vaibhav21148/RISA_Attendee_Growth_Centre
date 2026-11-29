/**
 * Tool-calling loop. The model decides which tools to call; tools compute
 * every number from the live dataset; the model writes the answer.
 * The model is injectable so the loop can be tested without an API key.
 */
import { GoogleGenAI, FunctionCallingConfigMode, ThinkingLevel, type Content, type Part, type ThinkingConfig } from "@google/genai";
import type { Dataset } from "../dataset";
import { systemPrompt } from "./prompt";
import { runTool, toolDeclarations, type Draft } from "./tools";

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}
export interface ToolCall {
  id?: string;
  name: string;
  args: Record<string, unknown>;
}
export interface ModelTurn {
  text: string;
  calls: ToolCall[];
  raw: Content; // exact model content, kept for the next request (preserves thought signatures)
}
export type CopilotEvent =
  | { type: "thinking"; model: string; step: number }
  | { type: "model_done"; model: string; ms: number }
  | { type: "notice"; text: string }
  | { type: "tool"; name: string; args: Record<string, unknown> };

export interface ChatModel {
  name: string;
  onEvent?: (e: CopilotEvent) => void;
  generate(contents: Content[], system: string, opts: { allowTools: boolean; deadline?: number }): Promise<ModelTurn>;
}
export interface TraceStep {
  tool: string;
  args: Record<string, unknown>;
  ok: boolean;
  summary: string;
  ms: number;
}

const MAX_STEPS = 10;

/** Gemini models this key can call with generateContent, best first (newest stable Flash). */
export async function listUsableModels(ai: GoogleGenAI): Promise<string[]> {
  const names: string[] = [];
  for await (const m of await ai.models.list()) {
    const name = (m.name ?? "").replace(/^models\//, "");
    if (!m.supportedActions?.includes("generateContent")) continue;
    if (!/^gemini/.test(name)) continue;
    if (/image|tts|audio|live|embedding|vision|computer|robotics|native/.test(name)) continue;
    names.push(name);
  }
  const score = (n: string) => {
    const v = Number((/gemini-(\d+(?:\.\d+)?)/.exec(n) ?? [])[1] ?? 0);
    return (
      (n.includes("flash") ? 1000 : 0) +
      (n.includes("lite") ? -300 : 0) +
      (/preview|exp/.test(n) ? -100 : 0) +
      (n.includes("latest") ? -50 : 0) +
      v * 10
    );
  };
  return names.sort((a, b) => score(b) - score(a));
}

// ---- model selection ----------------------------------------------------------------
// Per server instance we remember models that recently failed (skip them for 5 minutes)
// and the model that last answered (start with it).
const avoidUntil = new Map<string, number>();
let preferredWorking: { name: string; until: number } | null = null;
let usableCache: { names: string[]; at: number } | null = null;

/** Tests only: forget remembered model health. */
export function resetModelState() {
  avoidUntil.clear();
  preferredWorking = null;
  usableCache = null;
}

const errText = (e: unknown) => String((e as { message?: string })?.message ?? e);
const errStatus = (e: unknown) => Number((e as { status?: number })?.status ?? 0);

/** Overloaded, rate-limited, timed out or a Google-side server error: try another model. */
export const isBusy = (e: unknown) =>
  [429, 500, 502, 503, 504].includes(errStatus(e)) ||
  /UNAVAILABLE|DEADLINE_EXCEEDED|RESOURCE_EXHAUSTED|"code":\s*50[0234]/.test(errText(e)) ||
  /deadline expired|high demand|overloaded|timed out|timeout|aborted|AbortError|fetch failed|ECONNRESET|socket hang up/i.test(errText(e));
export const isNotFound = (e: unknown) => errStatus(e) === 404 || /NOT_FOUND|is not found/.test(errText(e));

/** Wrap an SDK error with the model name (SDK errors have read-only messages). */
class ModelError extends Error {
  status: number;
  constructor(
    public model: string,
    public cause: unknown,
  ) {
    super(`[${model}] ${errText(cause)}`);
    this.status = errStatus(cause);
  }
}

export class OutOfTimeError extends Error {
  constructor() {
    super("OUT_OF_TIME");
  }
}

const HEDGE_AFTER_MS = Number(process.env.COPILOT_HEDGE_MS || 8000); // start a parallel model after this
const MAX_PARALLEL = 3;

export function geminiModel(apiKey: string, preferred: string): ChatModel {
  // We handle retries ourselves; the SDK's built-in retries can wait ~60s per attempt.
  const ai = new GoogleGenAI({
    apiKey,
    apiVersion: process.env.GEMINI_API_VERSION || "v1beta",
    httpOptions: {
      timeout: 45000,
      retryOptions: { attempts: 1 },
      ...(process.env.GEMINI_BASE_URL ? { baseUrl: process.env.GEMINI_BASE_URL } : {}), // local mock for tests
    },
  });
  const usable = async () => {
    if (!usableCache || Date.now() - usableCache.at > 10 * 60_000) usableCache = { names: await listUsableModels(ai), at: Date.now() };
    return usableCache.names;
  };
  const skip = (n: string) => (avoidUntil.get(n) ?? 0) > Date.now();

  const thinkingFor = (name: string): ThinkingConfig | undefined =>
    /gemini-[3-9]/.test(name)
      ? { thinkingLevel: process.env.COPILOT_THINKING === "low" ? ThinkingLevel.LOW : ThinkingLevel.MINIMAL }
      : /gemini-2\.5-flash/.test(name)
        ? { thinkingBudget: process.env.COPILOT_THINKING === "low" ? 512 : 0 }
        : undefined;
  const noThinking = new Set<string>(); // models that rejected the thinking setting

  const model: ChatModel = {
    name: preferredWorking && preferredWorking.until > Date.now() ? preferredWorking.name : preferred,
    async generate(contents, system, { allowTools, deadline }) {
      const end = (deadline ?? Date.now() + 45000) - 1500;
      if (end - Date.now() < 3000) throw new OutOfTimeError();

      const request = async (name: string, signal: AbortSignal) => {
        const go = (thinking: boolean) =>
          ai.models.generateContent({
            model: name,
            contents,
            config: {
              abortSignal: signal,
              systemInstruction: system,
              temperature: 0.2,
              tools: [{ functionDeclarations: toolDeclarations }],
              toolConfig: {
                functionCallingConfig: { mode: allowTools ? FunctionCallingConfigMode.AUTO : FunctionCallingConfigMode.NONE },
              },
              ...(thinking && thinkingFor(name) ? { thinkingConfig: thinkingFor(name) } : {}),
            },
          });
        try {
          return await go(!noThinking.has(name));
        } catch (e) {
          if (!noThinking.has(name) && /thinking/i.test(errText(e)) && !signal.aborted) {
            noThinking.add(name);
            return await go(false);
          }
          throw e;
        }
      };

      // Candidate order: current model (unless recently failed), then other usable models.
      let others: string[] = [];
      try {
        others = await usable();
      } catch {
        /* listing failed: only the current model */
      }
      const order = [model.name, ...others].filter((n, i, a) => a.indexOf(n) === i);
      const queue = [...order.filter((n) => !skip(n)), ...order.filter((n) => skip(n))];

      // Hedged requests: start the first model; if it hasn't answered after HEDGE_AFTER_MS,
      // or fails, start the next one in parallel. First successful answer wins.
      return await new Promise<ModelTurn>((resolve, reject) => {
        const controllers: AbortController[] = [];
        const errors: unknown[] = [];
        let running = 0;
        let settled = false;
        let hedgeTimer: ReturnType<typeof setTimeout> | undefined;
        const overall = setTimeout(() => finish(null, new OutOfTimeError()), Math.max(0, end - Date.now()));

        const finish = (turn: ModelTurn | null, err?: unknown) => {
          if (settled) return;
          settled = true;
          clearTimeout(overall);
          clearTimeout(hedgeTimer);
          controllers.forEach((c) => c.abort());
          if (turn) resolve(turn);
          else reject(err);
        };

        const launch = () => {
          if (settled || running >= MAX_PARALLEL) return;
          const name = end - Date.now() >= 3000 ? queue.shift() : undefined;
          if (!name) {
            if (running === 0) finish(null, errors.at(-1) ?? new OutOfTimeError());
            return;
          }
          if (name !== model.name || errors.length || controllers.length)
            model.onEvent?.({ type: "notice", text: running > 0 ? `Also asking ${name}` : `Using ${name}` });
          const ctrl = new AbortController();
          controllers.push(ctrl);
          running++;
          clearTimeout(hedgeTimer);
          hedgeTimer = setTimeout(launch, HEDGE_AFTER_MS);
          request(name, ctrl.signal)
            .then((res) => {
              const raw: Content = res.candidates?.[0]?.content ?? { role: "model", parts: [{ text: res.text ?? "" }] };
              const calls = (res.functionCalls ?? []).map((c) => ({
                id: c.id,
                name: c.name ?? "",
                args: (c.args ?? {}) as Record<string, unknown>,
              }));
              const text = (raw.parts ?? [])
                .filter((p) => p.text && !p.thought)
                .map((p) => p.text)
                .join("");
              if (name !== model.name) console.warn(`copilot: '${model.name}' slow/unavailable, answered by '${name}'`);
              model.name = name;
              preferredWorking = { name, until: Date.now() + 5 * 60_000 };
              avoidUntil.delete(name);
              finish({ text, calls, raw: { role: "model", parts: raw.parts ?? [] } });
            })
            .catch((e) => {
              running--;
              if (settled || ctrl.signal.aborted) return;
              const err = new ModelError(name, e);
              if (!isBusy(e) && !isNotFound(e)) return finish(null, err); // a real error (e.g. bad request): stop
              errors.push(err);
              avoidUntil.set(name, Date.now() + 5 * 60_000);
              if (preferredWorking?.name === name) preferredWorking = null;
              model.onEvent?.({ type: "notice", text: `${name} ${isNotFound(e) ? "is not available" : "is busy"}` });
              launch(); // replace the failed one straight away
            });
        };
        launch();
      });
    },
  };
  return model;
}

function summarize(result: unknown): { ok: boolean; summary: string } {
  if (result && typeof result === "object" && "error" in result)
    return { ok: false, summary: String((result as { error: unknown }).error) };
  const s = JSON.stringify(result);
  return { ok: true, summary: s.length > 240 ? `${s.slice(0, 240)}…` : s };
}

export async function runCopilot(opts: {
  model: ChatModel;
  ds: Dataset;
  asOf: string;
  history: ChatMessage[];
  message: string;
  onEvent?: (e: CopilotEvent) => void;
  budgetMs?: number;
}) {
  const { model, ds, asOf } = opts;
  const emit = opts.onEvent ?? (() => {});
  model.onEvent = emit;
  const system = systemPrompt(ds, asOf);
  const contents: Content[] = [
    ...opts.history.slice(-12).map((m) => ({
      role: m.role === "assistant" ? "model" : "user",
      parts: [{ text: m.content }],
    })),
    { role: "user", parts: [{ text: opts.message }] },
  ];
  const drafts: Draft[] = [];
  const trace: TraceStep[] = [];
  const modelCalls: { model: string; ms: number }[] = [];
  let reply = "";

  const started = Date.now();
  // one time budget for the whole answer, safely inside the hosting time limit
  const deadline = started + (opts.budgetMs ?? Number(process.env.COPILOT_BUDGET_MS || 50000));
  for (let step = 0; step <= MAX_STEPS; step++) {
    // with under ~18s left, stop looking things up and write the answer
    const allowTools = step < MAX_STEPS && deadline - Date.now() > 18000;
    emit({ type: "thinking", model: model.name, step });
    const tm = Date.now();
    const turn = await model.generate(contents, system, { allowTools, deadline });
    emit({ type: "model_done", model: model.name, ms: Date.now() - tm });
    modelCalls.push({ model: model.name, ms: Date.now() - tm });
    contents.push(turn.raw);
    if (!turn.calls.length || !allowTools) {
      reply = turn.text.trim();
      break;
    }
    const responses: Part[] = [];
    for (const call of turn.calls) {
      emit({ type: "tool", name: call.name, args: call.args });
      const t0 = Date.now();
      let result: unknown;
      try {
        result = await runTool(call.name, call.args, { ds, asOf, drafts });
      } catch (e) {
        result = { error: `Tool failed: ${(e as Error).message}` };
      }
      const { ok, summary } = summarize(result);
      trace.push({ tool: call.name, args: call.args, ok, summary, ms: Date.now() - t0 });
      responses.push({
        functionResponse: {
          id: call.id,
          name: call.name,
          response: ok ? { output: result } : { error: result },
        },
      });
    }
    contents.push({ role: "user", parts: responses });
  }

  if (!reply) reply = "I couldn't produce an answer from the tool results. Please rephrase or narrow the question.";
  return {
    reply,
    trace,
    drafts,
    model: model.name,
    model_calls: modelCalls,
    total_ms: Date.now() - started,
    data_version: ds.version,
    as_of: asOf,
  };
}
