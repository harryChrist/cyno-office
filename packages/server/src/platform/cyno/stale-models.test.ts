import type { EngineInfo } from "@cyno/shared";
import { describe, expect, it } from "vitest";
import { closestModel, findStaleModels } from "./stale-models";

const gemini = (ids: string[], patch: Partial<EngineInfo> = {}): EngineInfo => ({ engine: "gemini", label: "Antigravity", available: true, models: ids.map((id) => ({ id })), freeModel: false, ...patch });
const claude = (ids: string[], patch: Partial<EngineInfo> = {}): EngineInfo => ({ engine: "claude", label: "Claude Code", available: true, models: ids.map((id) => ({ id })), freeModel: false, ...patch });

describe("closestModel", () => {
  it("acha o parecido quando só a versão muda", () => {
    expect(closestModel("gemini-3.8-flash-medium", ["gemini-3.9-flash-low", "gemini-3.9-flash-medium", "gemini-3.9-pro-medium"])).toBe("gemini-3.9-flash-medium");
  });

  it("não sugere nada quando nada se parece", () => {
    expect(closestModel("gemini-3.8-flash-medium", ["claude-opus-5-5", "gpt-9"])).toBeUndefined();
    expect(closestModel("x", [])).toBeUndefined();
  });
});

describe("findStaleModels", () => {
  const list = ["gemini-3.9-flash-medium", "gemini-3.9-pro-medium"];

  it("aponta quem usa um modelo que o motor não lista, com a sugestão", () => {
    const stale = findStaleModels([gemini(list)], [
      { agent: "Bia", agentId: "bia", workspace: "Principal", engine: "gemini", model: "gemini-3.8-flash-medium" },
      { agent: "Leo", agentId: "leo", workspace: "Principal", engine: "gemini", model: "gemini-3.9-pro-medium" },
    ]);
    expect(stale).toEqual([{ agent: "Bia", agentId: "bia", workspace: "Principal", engine: "gemini", model: "gemini-3.8-flash-medium", suggestion: "gemini-3.9-flash-medium" }]);
  });

  it("agente sem modelo usa o padrão do motor, que também pode ter sumido", () => {
    expect(findStaleModels([gemini(list)], [{ agent: "Sem modelo", agentId: "sem-modelo", workspace: "Principal", engine: "gemini" }])).toMatchObject([{ agent: "Sem modelo", agentId: "sem-modelo", workspace: "Principal", model: "gemini-3.8-flash-medium", suggestion: "gemini-3.9-flash-medium" }]);
    expect(findStaleModels([claude(["sonnet", "opus"])], [{ agent: "Sem modelo", agentId: "sem-modelo", workspace: "Principal", engine: "claude" }])).toEqual([]);
  });

  it("sem como saber, não acusa: motor indisponível, texto livre, lista vazia, simulado ou motor ausente", () => {
    const use = { agent: "Bia", agentId: "bia", workspace: "Principal", engine: "gemini" as const, model: "gemini-3.8-flash-medium" };
    expect(findStaleModels([gemini(list, { available: false })], [use])).toEqual([]);
    expect(findStaleModels([gemini(list, { freeModel: true })], [use])).toEqual([]);
    expect(findStaleModels([gemini([])], [use])).toEqual([]);
    expect(findStaleModels([], [use])).toEqual([]);
    expect(findStaleModels([gemini(list)], [{ agent: "Simulado", agentId: "simulado", workspace: "Principal", engine: "mock", model: "x" }])).toEqual([]);
  });
});
