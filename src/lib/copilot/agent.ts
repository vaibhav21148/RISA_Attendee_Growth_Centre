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

// ---- model selection: remember models that hang or are missing, per server instance ----
const avoidUntil = new Map<string, number>(); // model -> time until which we skip it
let preferredWorking: { name: string; until: number } | null = null; // last model that answered
let usableCache: { names: string[]; at: number } | null = null;

const isBusy = (e: unknown) => {
  const err = e as { status?: number; message?: string };
  return (
    [429, 500, 502, 503, 504].includes(err.status ?? 0) ||
    /UNAVAILABLE|DEADLINE_EXCEEDED|Deadline expired|INTERNAL|high demand|overloaded|RESOURCE_EXHAUSTED|timed? ?out|timeout|aborted|AbortError/i.test(
      String(err.message ?? e),
    )
  );
};
const isNotFound = (e: unknown) => {
  const err = e as { status?: number; message?: string };
  return err.status === 404 || /NOT_FOUND|is not found/.test(String(err.message ?? e));
};

export class OutOfTimeError extends Error {
  constructor() {
    super("OUT_OF_TIME");
  }
}

export function geminiModel(apiKey: string, preferred: string): ChatModel {
  // We retry ourselves (with model fallback); the SDK's own retries can wait ~60s per attempt.
  const ai = new GoogleGenAI({
    apiKey,
    apiVersion: process.env.GEMINI_API_VERSION || "v1beta",
    httpOptions: {
      timeout: 25000,
      retryOptions: { attempts: 1 },
      ...(process.env.GEMINI_BASE_URL ? { baseUrl: process.env.GEMINI_BASE_URL } : {}), // local mock for tests
    },
  });
  const usable = async () => {
    if (!usableCache || Date.now() - usableCache.at > 10 * 60_000) usableCache = { names: await listUsableModels(ai), at: Date.now() };
    return usableCache.names;
  };
  const skip = (n: string) => (avoidUntil.get(n) ?? 0) > Date.now();
  const start = preferredWorking && preferredWorking.until > Date.now() ? preferredWorking.name : preferred;

  // keep "thinking" short: answers need several round trips and must fit the time limit
  const thinkingFor = (name: string): ThinkingConfig | undefined =>
    /gemini-[3-9]/.test(name)
      ? { thinkingLevel: process.env.COPILOT_THINKING === "low" ? ThinkingLevel.LOW : ThinkingLevel.MINIMAL }
      : /gemini-2\.5-flash/.test(name)
        ? { thinkingBudget: process.env.COPILOT_THINKING === "low" ? 512 : 0 }
        : undefined;
  let useThinking = true;

  const model: ChatModel = {
    name: start,
    async generate(contents, system, { allowTools, deadline }) {
      const timeLeft = () => (deadline ? deadline - Date.now() - 1500 : 25000);
      const request = (name: string, timeoutMs: number, thinking: boolean) =>
        ai.models.generateContent({
          model: name,
          contents,
          config: {
            abortSignal: AbortSignal.timeout(timeoutMs),
            systemInstruction: system,
            temperature: 0.2,
            tools: [{ functionDeclarations: toolDeclarations }],
            toolConfig: {
              functionCallingConfig: { mode: allowTools ? FunctionCallingConfigMode.AUTO : FunctionCallingConfigMode.NONE },
            },
            ...(thinking && thinkingFor(name) ? { thinkingConfig: thinkingFor(name) } : {}),
          },
        });

      // Try the current model, then up to 3 other usable models. A model that is slow
      // (15s, no answer), overloaded or missing is skipped for 5 minutes.
      const tried = new Set<string>();
      let lastErr: unknown = null;
      let candidate: string | undefined = model.name;
      if (skip(candidate)) {
        // known to be busy/missing recently: start with a healthy alternative if there is one
        try {
          candidate = (await usable()).find((n) => !skip(n)) ?? candidate;
        } catch {
          /* keep the current model */
        }
      }
      for (let attempt = 0; attempt < 4 && candidate; attempt++) {
        tried.add(candidate);
        const budget = Math.min(attempt === 0 ? 15000 : 20000, timeLeft());
        if (budget < 4000) throw new OutOfTimeError();
        if (candidate !== model.name) model.onEvent?.({ type: "notice", text: `Using ${candidate}` });
        try {
          let res;
          try {
            res = await request(candidate, budget, useThinking);
          } catch (e) {
            // a model that rejects the thinking setting: retry once without it
            if (useThinking && /thinking/i.test(String((e as Error).message))) {
              useThinking = false;
              res = await request(candidate, Math.min(budget, timeLeft()), false);
            } else throw e;
          }
          if (candidate !== model.name) console.warn(`Gemini '${model.name}' unavailable; answered with '${candidate}'`);
          model.name = candidate;
          preferredWorking = { name: candidate, until: Date.now() + 5 * 60_000 };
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
          return { text, calls, raw: { role: "model", parts: raw.parts ?? [] } };
        } catch (e) {
          if (e instanceof Error && !e.message.startsWith("[")) e.message = `[${candidate}] ${e.message}`;
          if (!isBusy(e) && !isNotFound(e)) throw e;
          lastErr = e;
          avoidUntil.set(candidate, Date.now() + 5 * 60_000);
          if (preferredWorking?.name === candidate) preferredWorking = null;
          model.onEvent?.({ type: "notice", text: `${candidate} ${isNotFound(e) ? "is not available" : "is busy or slow"}` });
          let list: string[] = [];
          try {
            list = await usable();
          } catch {
            /* listing failed: no alternatives */
          }
          candidate = list.find((n) => !tried.has(n) && !skip(n));
        }
      }
      throw lastErr ?? new Error("No Gemini model answered");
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
