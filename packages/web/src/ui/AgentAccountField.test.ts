import type { EngineAccountsResponse, EngineAccountView } from "@cyno/shared";
import { describe, expect, it } from "vitest";
import { agentAccountChoices, SINGLE_LOGIN_NOTE } from "./AgentAccountField";

const account = (engine: "claude" | "gemini", id: string, label: string, loggedIn = true, isDefault = false): EngineAccountView => ({ id, engine, label, loggedIn, ...(isDefault ? { isDefault: true as const } : {}) });
const list: EngineAccountsResponse = {
  accounts: [account("claude", "padrao", "Padrão", true, true), account("gemini", "padrao", "Padrão", true, true), account("claude", "trabalho", "Trabalho"), account("claude", "pessoal", "Pessoal", false), account("gemini", "google-2", "Google 2")],
};

describe("seletor Conta do agente", () => {
  it("Padrão primeiro e as contas extras do motor (as sem login avisam)", () => {
    expect(agentAccountChoices(list, "claude", "")).toEqual({
      options: [
        { value: "", label: "Padrão" },
        { value: "trabalho", label: "Trabalho" },
        { value: "pessoal", label: "Pessoal (sem login)" },
      ],
    });
    expect(agentAccountChoices(list, "gemini", "")?.options.map((option) => option.value)).toEqual(["", "google-2"]);
  });

  it("não aparece sem contas carregadas, em motor sem contas extras ou quando o motor só tem a padrão", () => {
    expect(agentAccountChoices(undefined, "claude", "")).toBeUndefined();
    expect(agentAccountChoices(list, "freebuff", "")).toBeUndefined();
    expect(agentAccountChoices(list, "mock", "")).toBeUndefined();
    expect(agentAccountChoices({ accounts: list.accounts.filter((item) => item.engine !== "gemini" || item.isDefault) }, "gemini", "")).toBeUndefined();
  });

  it("conta escolhida que sumiu continua na lista dizendo que vale a padrão", () => {
    expect(agentAccountChoices({ accounts: [] }, "claude", "velha")?.options).toEqual([
      { value: "", label: "Padrão" },
      { value: "velha", label: "velha (não existe mais: usa a padrão)" },
    ]);
  });

  it("Antigravity no Windows (login único): não oferece as contas extras e diz por quê; o Claude Code segue igual", () => {
    const win = { ...list, singleLogin: ["gemini" as const] };
    expect(agentAccountChoices(win, "gemini", "")).toEqual({ options: [{ value: "", label: "Padrão" }], note: SINGLE_LOGIN_NOTE });
    expect(agentAccountChoices(win, "gemini", "google-2")?.options[1]).toEqual({ value: "google-2", label: "google-2 (não vale no Windows: usa a conta em uso)" });
    expect(agentAccountChoices(win, "claude", "")?.options).toHaveLength(3);
  });
});
