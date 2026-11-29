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
  generate(contents: Content[], system: string, opts: { allowTools: boolean }): Promise<ModelTurn>;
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

let resolvedModel: string | null = null; // remembered per server instance

const isBusy = (e: unknown) => {
  const err = e as { status?: number; message?: string };
  return (
    err.status === 503 ||
    err.status === 429 ||
    /UNAVAILABLE|high demand|overloaded|RESOURCE_EXHAUSTED|timed? ?out|timeout|aborted|AbortError/i.test(String(err.message ?? e))
  );
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const isNotFound = (e: unknown) => {
  const err = e as { status?: number; message?: string };
  return err.status === 404 || /NOT_FOUND|is not found/.test(String(err.message ?? e));
};

export function geminiModel(apiKey: string, preferred: string): ChatModel {
  // We retry ourselves (with model fallback); the SDK's own retries can wait ~60s per attempt.
  const ai = new GoogleGenAI({
    apiKey,
    apiVersion: process.env.GEMINI_API_VERSION || "v1beta",
    httpOptions: { timeout: 25000, retryOptions: { attempts: 1 } },
  });
  const model: ChatModel = {
    name: resolvedModel ?? preferred,
    async generate(contents, system, { allowTools }) {
      // keep "thinking" short: answers need several round trips and must fit Vercel's time limit
      const thinkingFor = (name: string): ThinkingConfig | undefined =>
        /gemini-[3-9]/.test(name)
          ? { thinkingLevel: ThinkingLevel.LOW }
          : /gemini-2\.5-flash/.test(name)
            ? { thinkingBudget: 512 }
            : undefined;
      let useThinking = true;
      const call = async (name: string) => {
        const request = (thinking: boolean) =>
          ai.models.generateContent({
            model: name,
            contents,
            config: {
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
          return await request(useThinking);
        } catch (e) {
          // a model that rejects the thinking setting: retry once without it
          if (useThinking && /thinking/i.test(String((e as Error).message))) {
            useThinking = false;
            return await request(false);
          }
          throw e;
        }
      };
      let res;
      try {
        res = await call(model.name);
      } catch (e) {
        if (isNotFound(e)) {
          // configured model unavailable for this key: pick the best one the key can use
          const options = (await listUsableModels(ai)).filter((n) => n !== model.name);
          if (!options.length) throw e;
          resolvedModel = options[0];
          model.name = options[0];
          console.warn(`Gemini model '${preferred}' not found; using '${model.name}'`);
          res = await call(model.name);
        } else if (isBusy(e)) {
          // overloaded / rate-limited / timed out: one short retry, then try other models the key can use
          model.onEvent?.({ type: "notice", text: `${model.name} is busy; retrying` });
          await sleep(1500);
          try {
            res = await call(model.name);
          } catch (e2) {
            if (!isBusy(e2) && !isNotFound(e2)) throw e2;
            const options = (await listUsableModels(ai)).filter((n) => n !== model.name).slice(0, 3);
            let lastErr: unknown = e2;
            for (const alt of options) {
              model.onEvent?.({ type: "notice", text: `Trying ${alt}` });
              try {
                res = await call(alt);
                console.warn(`Gemini model '${model.name}' busy; answered with '${alt}'`);
                model.name = alt;
                break;
              } catch (e3) {
                lastErr = e3;
                if (!isBusy(e3) && !isNotFound(e3)) throw e3;
              }
            }
            if (!res) throw lastErr;
          }
        } else throw e;
      }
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
  for (let step = 0; step <= MAX_STEPS; step++) {
    // after ~40s stop calling tools and answer with what has been gathered
    const allowTools = step < MAX_STEPS && Date.now() - started < 40000;
    emit({ type: "thinking", model: model.name, step });
    const tm = Date.now();
    const turn = await model.generate(contents, system, { allowTools });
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
