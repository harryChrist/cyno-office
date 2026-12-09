import { resolveEngineModel } from "@cyno/shared";
import { describe, expect, it } from "vitest";
import { AntigravityCliAdapter } from "./antigravity-adapter";

// A lista como o `agy models` a devolve (o mais novo na frente).
const NOW = ["gemini-4-neon-high", "gemini-4-neon-medium", "gemini-4-neon-low", "gemini-4-carbon-medium", "claude-opus-5-5-high"];

describe("modelo que ainda existe", () => {
  it("mantém o pedido que está na lista; o que sumiu vira o do mesmo nível, o mais novo", () => {
    expect(resolveEngineModel(NOW, ["gemini-4-carbon-medium"])).toBe("gemini-4-carbon-medium");
    expect(resolveEngineModel(NOW, ["gemini-3.8-flash-medium"])).toBe("gemini-4-neon-medium");
    expect(resolveEngineModel(NOW, ["gemini-3.8-flash-low"])).toBe("gemini-4-neon-low");
    expect(resolveEngineModel(NOW, ["claude-opus-4-1-high"])).toBe("claude-opus-5-5-high");
    // O padrão do dono vence a troca automática; sem lista, vai o que foi pedido.
    expect(resolveEngineModel(NOW, ["gemini-3.8-flash-medium", "gemini-4-carbon-medium"])).toBe("gemini-4-carbon-medium");
    expect(resolveEngineModel([], ["gemini-3.8-flash-medium"])).toBe("gemini-3.8-flash-medium");
  });

  it("o agente do Antigravity sobe com um modelo que o agy lista, com ou sem modelo escolhido", () => {
    const spec = { agentId: "a", cwd: "/w", systemPrompt: "", mcpConfigFile: "", tools: [] };
    const model = (adapter: AntigravityCliAdapter, extra: object = {}) => {
      const { args } = adapter.command({ ...spec, ...extra }, { sessionId: "s", resume: false });
      return args[args.indexOf("--model") + 1];
    };
    const adapter = new AntigravityCliAdapter({ models: () => NOW, preferred: () => "gemini-4-neon-high" });
    expect(model(adapter)).toBe("gemini-4-neon-high");
    expect(model(adapter, { model: "gemini-4-neon-low" })).toBe("gemini-4-neon-low");
    expect(model(adapter, { model: "gemini-3.8-flash-medium" })).toBe("gemini-4-neon-high");
    expect(model(new AntigravityCliAdapter({ models: () => NOW }))).toBe("gemini-4-neon-medium");
  });
});
