import os from "node:os";
import path from "node:path";
import type { CynoLiveBlock } from "@cyno/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AntigravityStreamParser, generatedImagePath } from "../../engines/terminals/antigravity-adapter";
import { ClaudeCliAdapter, ClaudeStreamParser } from "../../engines/terminals/claude-adapter";
import { CynoLive } from "./cyno-live";

const stream = (event: unknown, parent: string | null = null) => JSON.stringify({ type: "stream_event", event, parent_tool_use_id: parent });

describe("terminal ao vivo do Cyno", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("os pedaços da CLI viram raciocínio, ferramenta, retorno e resposta; o turno acabou, some", () => {
    const seen: CynoLiveBlock[][] = [];
    const live = new CynoLive((_id, blocks) => seen.push(blocks), 10);
    const parser = new ClaudeStreamParser();
    const feed = (line: string) => parser.parse(line).forEach((event) => live.apply("c1", event));
    feed(stream({ type: "content_block_start", content_block: { type: "thinking", thinking: "" } }));
    feed(stream({ type: "content_block_delta", delta: { type: "thinking_delta", thinking: "Vou olhar " } }));
    feed(stream({ type: "content_block_delta", delta: { type: "thinking_delta", thinking: "as fichas." } }));
    feed(stream({ type: "content_block_start", content_block: { type: "tool_use", id: "t1", name: "mcp__office__list_workspaces" } }));
    feed(JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id: "t1", name: "mcp__office__list_workspaces", input: { filtro: "todos" } }] } }));
    feed(JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t1", content: "1 workspace" }] } }));
    feed(stream({ type: "content_block_start", content_block: { type: "text", text: "" } }));
    feed(stream({ type: "content_block_delta", delta: { type: "text_delta", text: "Você tem um." } }));
    // Subagente (thread) não entra.
    feed(stream({ type: "content_block_delta", delta: { type: "text_delta", text: "de dentro" } }, "pai"));
    vi.advanceTimersByTime(20);
    expect(seen.at(-1)!.map((block) => [block.kind, block.text])).toEqual([
      ["thinking", "Vou olhar as fichas."],
      ["tool", "filtro: todos"],
      ["result", "1 workspace"],
      ["text", "Você tem um."],
    ]);
    // O texto completo foi para o log: o rascunho sai.
    feed(JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "Você tem um." }] } }));
    vi.advanceTimersByTime(20);
    expect(live.blocks("c1").map((block) => block.kind)).toEqual(["thinking", "tool", "result"]);
    live.apply("c1", { type: "turn_end", ok: true, result: "Você tem um." });
    expect(seen.at(-1)).toEqual([]);
    // O retorno da primeira ferramenta chega enquanto a segunda ainda está sendo escrita: os argumentos não se soltam.
    feed(stream({ type: "content_block_start", content_block: { type: "tool_use", id: "t2", name: "mcp__office__list_workspaces" } }));
    feed(stream({ type: "content_block_delta", delta: { type: "input_json_delta", partial_json: '{"de":' } }));
    live.apply("c1", { type: "tool_result", id: "t1", ok: true, output: "pronto" });
    feed(stream({ type: "content_block_delta", delta: { type: "input_json_delta", partial_json: '"hoje"}' } }));
    expect(live.blocks("c1").map((block) => [block.kind, block.text])).toEqual([["tool", '{"de":"hoje"}'], ["result", "pronto"]]);
  });

  it("no Antigravity a resposta também sai aos pedaços, só para quem pede o ao vivo", () => {
    const step = (state: string, text: string) => JSON.stringify({ event: "step_update", step_update: { step_index: 1, state, step_type: "agent_response", text_delta: text } });
    expect(new AntigravityStreamParser().parse(step("ACTIVE", "Você "))).toEqual([]);
    const live = new CynoLive(() => undefined, 10);
    const parser = new AntigravityStreamParser(undefined, () => undefined, true);
    for (const line of [step("ACTIVE", "Você "), step("ACTIVE", "tem um.")]) parser.parse(line).forEach((event) => live.apply("c1", event));
    expect(live.blocks("c1").map((block) => [block.kind, block.text])).toEqual([["text", "Você tem um."]]);
    // O passo terminou: o texto inteiro vai para o log e o rascunho sai.
    parser.parse(step("DONE", "")).forEach((event) => live.apply("c1", event));
    expect(live.blocks("c1")).toEqual([]);
  });

  it("no Antigravity o raciocínio de cada passo e o texto do erro vêm do transcript, só os desta subida", () => {
    const transcript: object[] = [{ step_index: 1, type: "PLANNER_RESPONSE", thinking: "de um turno antigo" }];
    const parser = new AntigravityStreamParser(undefined, () => undefined, true, () => transcript.map((line) => JSON.stringify(line)).join("\n"));
    const live = new CynoLive(() => undefined, 10);
    const feed = (value: object) => parser.parse(JSON.stringify(value)).forEach((event) => live.apply("c1", event));
    const step = (index: number, type: string, state: string, text?: string) => feed({ event: "step_update", step_update: { conversation_id: "conv-1", step_index: index, state, step_type: type, ...(text ? { text_delta: text } : {}) } });
    feed({ event: "init", conversation_id: "conv-1", init: {} });
    step(5, "agent_response", "ACTIVE", "Vou ver.");
    expect(live.blocks("c1").map((block) => block.kind)).toEqual(["text"]);
    transcript.push({ step_index: 5, type: "PLANNER_RESPONSE", thinking: "Preciso das fichas." });
    step(5, "agent_response", "DONE");
    transcript.push({ step_index: 6, type: "ERROR_MESSAGE", error: "API error (attempt 1): No capacity available for model gemini-4-neon-medium on the server" });
    step(6, "error_message", "DONE");
    expect(live.blocks("c1").map((block) => [block.kind, block.title ?? "", block.text])).toEqual([
      ["thinking", "", "Preciso das fichas."],
      ["result", "Erro", "O servidor do Antigravity está sem capacidade para o modelo gemini-4-neon-medium (erro 503); ele tenta de novo sozinho."],
    ]);
    // Sem o texto no arquivo, ainda avisa (e nunca a linha crua em JSON).
    expect(parser.parse(JSON.stringify({ event: "step_update", step_update: { conversation_id: "conv-1", step_index: 7, state: "DONE", step_type: "error_message" } }))).toEqual([expect.objectContaining({ type: "raw", stream: "stderr", text: expect.stringContaining("[erro]") })]);
  });

  it("imagem gerada pelo Antigravity vira um arquivo produzido, só se estiver no cache dele", () => {
    const brain = "/casa/.gemini/antigravity-cli/brain";
    const saved = `Generated image is saved at ${brain}/conv-1/estacao_1796322757191.jpg. Use it.`;
    expect(generatedImagePath(saved, brain, "linux")).toBe(`${brain}/conv-1/estacao_1796322757191.jpg`);
    expect(generatedImagePath("Generated image is saved at /etc/segredo.png.", brain, "linux")).toBeUndefined();
    expect(generatedImagePath(`saved at ${brain}/conv-1/script.sh`, brain, "linux")).toBeUndefined();
    const root = path.join(os.tmpdir(), "brain");
    const parser = new AntigravityStreamParser(undefined, () => undefined, false, () => undefined, root);
    const tool = (state: string, output?: string) => parser.parse(JSON.stringify({ event: "step_update", step_update: { step_index: 3, state, step_type: "tool", tool_info: { name: "generate_image", parameters: {}, ...(output ? { output } : {}) } } }));
    tool("ACTIVE");
    const file = path.join(root, "c", "gato.png");
    expect(tool("DONE", `Generated image is saved at ${file}.`).at(-1)).toEqual({ type: "produced", path: file });
  });

  it("só quem pede o ao vivo leva as opções; uma CLI que não as conhece sobe sem elas", () => {
    const adapter = new ClaudeCliAdapter({ command: "claude" });
    const spec = { agentId: "cyno", cwd: "/tmp/x", systemPrompt: "", mcpConfigFile: "/tmp/x/mcp.json", tools: [] };
    const session = { sessionId: "s", resume: false };
    expect(adapter.command(spec, session).args).not.toContain("--include-partial-messages");
    const args = adapter.command({ ...spec, live: true }, session).args;
    expect(args).toContain("--include-partial-messages");
    expect(args.slice(args.indexOf("--thinking-display"), args.indexOf("--thinking-display") + 2)).toEqual(["--thinking-display", "summarized"]);
    expect(adapter.dropRefusedOptions("erro qualquer")).toBe(false);
    expect(adapter.dropRefusedOptions("error: unknown option '--thinking-display'")).toBe(true);
    expect(adapter.command({ ...spec, live: true }, session).args).not.toContain("--thinking-display");
  });
});
