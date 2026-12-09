import type { AgentCommand } from "@cyno/shared";
import { describe, expect, it } from "vitest";
import { commandDurationText, commandHeadline, commandStatusText, commandTimeText, commandTone, filterCommands, groupByAgent, sinceText } from "./scriptsView";

function command(id: string, extra: Partial<AgentCommand> = {}): AgentCommand {
  return { id, agentId: "ana", agentName: "Ana", taskId: "t1", at: "2026-11-19T10:00:00.000Z", command: "ls", subagent: false, status: "ok", ...extra };
}

describe("estado, tom e duração do comando", () => {
  it("rótulos e tons", () => {
    expect(commandStatusText("running")).toBe("Rodando");
    expect(commandStatusText("error")).toBe("Deu erro");
    expect(commandTone("ok")).toBe("ok");
    expect(commandTone("running")).toBe("live");
    expect(commandTone("error")).toBe("danger");
  });

  it("duração curta; vazia enquanto roda ou sem medida", () => {
    expect(commandDurationText({ status: "ok", durationMs: 120 })).toBe("120 ms");
    expect(commandDurationText({ status: "ok", durationMs: 3400 })).toBe("3 s");
    expect(commandDurationText({ status: "error", durationMs: 125_000 })).toBe("2 min");
    expect(commandDurationText({ status: "ok", durationMs: 3_900_000 })).toBe("1 h 05 min");
    expect(commandDurationText({ status: "running", durationMs: 50 })).toBe("");
    expect(commandDurationText({ status: "ok" })).toBe("");
  });
});

describe("hora", () => {
  const now = new Date(2026, 10, 19, 15, 0, 0).getTime();
  it("só a hora hoje, 'ontem' e a data antes", () => {
    expect(commandTimeText(new Date(2026, 10, 19, 9, 5).toISOString(), now)).toBe("09:05");
    expect(commandTimeText(new Date(2026, 10, 18, 23, 59).toISOString(), now)).toBe("ontem 23:59");
    expect(commandTimeText(new Date(2026, 10, 12, 8, 0).toISOString(), now)).toBe("12/11 08:00");
    expect(commandTimeText("lixo", now)).toBe("");
  });

  it("'há quanto tempo' do último comando", () => {
    const at = (minutesAgo: number) => new Date(now - minutesAgo * 60_000).toISOString();
    expect(sinceText(at(0), now)).toBe("agora");
    expect(sinceText(at(5), now)).toBe("há 5 min");
    expect(sinceText(at(180), now)).toBe("há 3 h");
    expect(sinceText(at(60 * 24 * 3), now)).toBe("16/11 15:00");
    expect(sinceText("lixo", now)).toBe("");
  });
});

describe("linha do comando", () => {
  it("é a primeira linha não vazia do comando", () => {
    expect(commandHeadline("\n  npm run build\nnpm test")).toBe("npm run build");
    expect(commandHeadline("")).toBe("");
  });
});

describe("um cartão por agente", () => {
  it("agrupa por agente, conta rodando e erros, e põe primeiro quem rodou comando mais recentemente", () => {
    const groups = groupByAgent([
      command("5", { agentId: "bia", agentName: "Bia", at: "2026-11-19T10:05:00.000Z", status: "running" }),
      command("4", { agentId: "ana", agentName: "Ana", at: "2026-11-19T10:04:00.000Z", status: "error" }),
      command("3", { agentId: "bia", agentName: "Bia", at: "2026-11-19T10:03:00.000Z", status: "error" }),
      command("2", { agentId: "ana", agentName: "Ana", at: "2026-11-19T10:02:00.000Z" }),
      command("1", { agentId: "caio", agentName: "Caio", at: "2026-11-19T09:00:00.000Z" }),
    ]);
    expect(groups.map((group) => [group.agentId, group.commands.map((item) => item.id), group.running, group.errors, group.lastAt])).toEqual([
      ["bia", ["5", "3"], 1, 1, "2026-11-19T10:05:00.000Z"],
      ["ana", ["4", "2"], 0, 1, "2026-11-19T10:04:00.000Z"],
      ["caio", ["1"], 0, 0, "2026-11-19T09:00:00.000Z"],
    ]);
    expect(groupByAgent([])).toEqual([]);
  });
});

describe("filtro", () => {
  const list = [
    command("1", { command: "npm run build", output: "Compilação concluída", agentName: "Ana" }),
    command("2", { command: "ping -n 3 127.0.0.1", status: "error", output: "Falha geral", agentName: "Bia", agentId: "bia" }),
    command("3", { command: "git status", agentName: "Bia", agentId: "bia" }),
  ];

  it("busca sem acento nem maiúsculas no comando, na saída e no nome do agente; todas as palavras", () => {
    const ids = (text: string, onlyErrors = false) => filterCommands(list, { text, onlyErrors }).map((item) => item.id);
    expect(ids("")).toEqual(["1", "2", "3"]);
    expect(ids("PING")).toEqual(["2"]);
    expect(ids("compilacao")).toEqual(["1"]);
    expect(ids("bia git")).toEqual(["3"]);
    expect(ids("bia")).toEqual(["2", "3"]);
    expect(ids("xyzzy")).toEqual([]);
  });

  it("só com erro", () => {
    expect(filterCommands(list, { text: "", onlyErrors: true }).map((item) => item.id)).toEqual(["2"]);
    expect(filterCommands(list, { text: "git", onlyErrors: true })).toEqual([]);
  });
});
