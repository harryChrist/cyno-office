import type { CynoConversationView } from "@cyno/shared";
import { describe, expect, it } from "vitest";
import { conversationGroup, groupConversations, providerLabel, recentConversations } from "./conversationsLogic";

const now = new Date(2026, 10, 28, 16, 30);
const at = (day: number, hour = 12) => new Date(2026, 10, day, hour).toISOString();
const view = (id: string, title: string, updatedAt: string, extra: Partial<CynoConversationView> = {}): CynoConversationView => ({ id, title, createdAt: updatedAt, updatedAt, active: false, empty: title === "", ...extra });

describe("conversationsLogic", () => {
  it("agrupa pelo dia do relógio local: hoje, ontem, esta semana, antes", () => {
    expect(conversationGroup(at(28, 0), now)).toBe("hoje");
    expect(conversationGroup(at(27, 23), now)).toBe("ontem");
    expect(conversationGroup(at(24), now)).toBe("semana");
    expect(conversationGroup(at(21), now)).toBe("antes");
    expect(conversationGroup(at(29), now)).toBe("hoje");
  });

  it("filtra pelo título sem ligar para acento ou maiúscula, mantém a ordem e esconde grupos e conversas vazias", () => {
    const list = [view("a", "Plano do mês", at(28)), view("b", "Farol de Marésia", at(28)), view("c", "Revisão semanal", at(27)), view("d", "", at(28), { active: true }), view("e", "Conversa antiga", at(10))];
    expect(groupConversations(list, "", now).map((group) => [group.label, group.items.map((item) => item.id)])).toEqual([["Hoje", ["a", "b"]], ["Ontem", ["c"]], ["Antes", ["e"]]]);
    expect(groupConversations(list, "MES", now).flatMap((group) => group.items.map((item) => item.id))).toEqual(["a"]);
    expect(groupConversations(list, "revisao", now).flatMap((group) => group.items.map((item) => item.id))).toEqual(["c"]);
    expect(groupConversations(list, "nada disso", now)).toEqual([]);
  });

  it("as recentes da tela inicial: com fala, sem a aberta, no máximo três", () => {
    const list = [view("novo", "", at(28), { active: true }), view("a", "A", at(28)), view("b", "B", at(27)), view("c", "C", at(26)), view("d", "D", at(25))];
    expect(recentConversations(list).map((item) => item.id)).toEqual(["a", "b", "c"]);
    expect(recentConversations([view("x", "X", at(28), { active: true })])).toEqual([]);
  });

  it("nome do motor", () => {
    expect([providerLabel("claude"), providerLabel("gemini"), providerLabel("freebuff"), providerLabel(undefined)]).toEqual(["Claude", "Antigravity", "freebuff", undefined]);
  });
});
