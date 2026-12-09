import type { CynoComponent, EngineStatus } from "@cyno/shared";
import { describe, expect, it } from "vitest";
import { componentSize, componentStatus, engineSummary, needsPreparing, pendingDownloads, prepareStep } from "./prepareView";

const component = (overrides: Partial<CynoComponent> = {}): CynoComponent => ({
  id: "navegador",
  label: "Navegador do Cyno",
  purpose: "",
  level: "required",
  method: "download",
  state: "missing",
  downloadBytes: 215_820_284,
  diskBytes: 471_925_977,
  from: "cdn.playwright.dev",
  ...overrides,
});
const git = (overrides: Partial<CynoComponent> = {}) => component({ id: "git", level: "recommended", ...overrides });

describe("tela Preparando o Cyno", () => {
  it("diz o que falta, o andamento e o que já estava no computador", () => {
    expect(componentStatus(component())).toBe("Falta baixar");
    expect(componentStatus(component({ state: "downloading", receivedBytes: 107_910_142 }))).toBe("Baixando… 50% (108 MB de 216 MB)");
    expect(componentStatus(component({ state: "error", error: "sem internet" }))).toBe("Não deu certo: sem internet");
    expect(componentStatus(git({ state: "ready", source: "system", version: "2.43.0" }))).toBe("Já está no computador (versão 2.43.0)");
    expect(componentStatus(git({ method: "command" }))).toContain("rode o comando");
    expect(componentSize(git({ method: "command" }))).toBeUndefined();
  });

  it("só o necessário abre a tela; recomendado desmarcado não baixa", () => {
    const ready = component({ state: "ready" });
    expect(needsPreparing([ready, git()])).toBe(false);
    expect(needsPreparing([component(), git()])).toBe(true);
    expect(pendingDownloads([component(), git()], new Set(["git", "navegador"])).map((item) => item.id)).toEqual(["navegador"]);
    expect(prepareStep([ready, git()])).toBe("download");
    expect(prepareStep([ready, git()], new Set(["git"]))).toBe("done");
  });

  it("oferece baixar, esperar, tentar de novo, rodar um comando ou entrar", () => {
    expect(prepareStep([component()])).toBe("download");
    expect(prepareStep([component({ state: "extracting" })])).toBe("busy");
    expect(prepareStep([component({ state: "error" })])).toBe("retry");
    expect(prepareStep([component({ method: "command" })])).toBe("waiting");
    expect(prepareStep([component({ state: "ready" }), git({ method: "command" })])).toBe("done");
    expect(needsPreparing([])).toBe(false);
  });

  it("resume os motores de assinatura", () => {
    const status = (id: EngineStatus["id"], label: string, state: EngineStatus["state"]): EngineStatus => ({ id, label, blurb: "", supported: true, state });
    expect(engineSummary([status("claude", "Claude Code", "installed"), status("gemini", "Antigravity", "not_installed")])).toEqual({ line: "Claude Code: instalado · Antigravity: não encontrado", found: true });
    expect(engineSummary([status("claude", "Claude Code", "not_installed")]).found).toBe(false);
  });
});
