/**
 * Tool-calling loop. The model decides which tools to call; tools compute
 * every number from the live dataset; the model writes the answer.
 * The model is injectable so the loop can be tested without an API key.
 */
import { GoogleGenAI, FunctionCallingConfigMode, type Content, type Part } from "@google/genai";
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
export interface ChatModel {
  name: string;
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

export function geminiModel(apiKey: string, model: string): ChatModel {
  const ai = new GoogleGenAI({ apiKey });
  return {
    name: model,
    async generate(contents, system, { allowTools }) {
      const res = await ai.models.generateContent({
        model,
        contents,
        config: {
          systemInstruction: system,
          temperature: 0.2,
          tools: [{ functionDeclarations: toolDeclarations }],
          toolConfig: {
            functionCallingConfig: { mode: allowTools ? FunctionCallingConfigMode.AUTO : FunctionCallingConfigMode.NONE },
          },
        },
      });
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
}) {
  const { model, ds, asOf } = opts;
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
  let reply = "";

  for (let step = 0; step <= MAX_STEPS; step++) {
    const allowTools = step < MAX_STEPS;
    const turn = await model.generate(contents, system, { allowTools });
    contents.push(turn.raw);
    if (!turn.calls.length || !allowTools) {
      reply = turn.text.trim();
      break;
    }
    const responses: Part[] = [];
    for (const call of turn.calls) {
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
  return { reply, trace, drafts, model: model.name, data_version: ds.version, as_of: asOf };
}
