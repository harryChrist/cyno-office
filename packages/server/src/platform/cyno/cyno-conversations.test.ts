import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { useTempDirs } from "../../dev/test-utils";
import { WriteQueue } from "../../store/write-queue";
import { conversationTitle, CynoConversations } from "./cyno-conversations";

const tempDir = useTempDirs();

async function open(file: string, extra: { legacy?: { sessionId?: string; provider?: string } } = {}) {
  let tick = 0;
  const queue = new WriteQueue();
  const conversations = await CynoConversations.open({ file, queue, now: () => new Date(Date.UTC(2026, 10, 28, 12, 0, tick++)), ...extra });
  return { conversations, queue };
}

describe("CynoConversations", () => {
  it("sem arquivo começa pela conversa que já existia: vazia, ou 'Conversa anterior' se já havia sessão", async () => {
    const dir = await tempDir();
    const fresh = await open(path.join(dir, "a.json"));
    expect(fresh.conversations.active()).toMatchObject({ id: "principal", title: "", logAgentId: "cyno" });
    expect(fresh.conversations.active().sessionId).toBeUndefined();

    const legacy = await open(path.join(dir, "b.json"), { legacy: { sessionId: "sessao-velha", provider: "claude" } });
    expect(legacy.conversations.active()).toMatchObject({ title: "Conversa anterior", logAgentId: "cyno", sessionId: "sessao-velha", provider: "claude" });
  });

  it("a primeira fala vira o título (numa linha, cortada) e as seguintes não o trocam", async () => {
    const { conversations } = await open(path.join(await tempDir(), "c.json"));
    conversations.noteMessage(conversations.active().id, "  Quero um\n\nplano de   posts  ");
    conversations.noteMessage(conversations.active().id, "outra coisa");
    expect(conversations.active().title).toBe("Quero um plano de posts");
    expect(conversationTitle("x".repeat(200))).toHaveLength(60);
    expect(conversationTitle("x".repeat(200)).endsWith("…")).toBe(true);
  });

  it("'Nova conversa': reaproveita a vazia; com sessão na aberta, cria outra com log próprio", async () => {
    const { conversations } = await open(path.join(await tempDir(), "d.json"));
    expect(conversations.startNew().created).toBe(false);
    conversations.noteMessage(conversations.active().id, "primeira");
    conversations.noteSession(conversations.active().id, "s1", "claude");
    const { conversation, created } = conversations.startNew();
    expect(created).toBe(true);
    expect(conversation.logAgentId).toMatch(/^cynoc-[0-9a-f]{8}$/);
    expect(conversations.active().id).toBe(conversation.id);
    // Já está numa vazia: outro clique não empilha.
    expect(conversations.startNew().created).toBe(false);
    expect(conversations.views().map((view) => [view.title, view.active, view.empty])).toEqual([["", true, true], ["primeira", false, false]]);
  });

  it("abrir outra conversa descarta a vazia que estava aberta e guarda a sessão de cada uma", async () => {
    const { conversations } = await open(path.join(await tempDir(), "e.json"));
    conversations.noteMessage(conversations.active().id, "A");
    conversations.noteSession(conversations.active().id, "sa", "claude");
    const idA = conversations.active().id;
    conversations.startNew();
    expect(conversations.views()).toHaveLength(2);
    expect(conversations.activate(idA)?.sessionId).toBe("sa");
    expect(conversations.views().map((view) => view.title)).toEqual(["A"]);
    expect(conversations.activate("nao-existe")).toBeUndefined();
  });

  it("esquecer a sessão (outra CLI) mantém a conversa, sem sessão", async () => {
    const { conversations } = await open(path.join(await tempDir(), "f.json"), { legacy: { sessionId: "s", provider: "claude" } });
    conversations.forgetSession("principal");
    expect(conversations.active()).toMatchObject({ title: "Conversa anterior" });
    expect(conversations.active().sessionId).toBeUndefined();
    expect(conversations.active().provider).toBeUndefined();
  });

  it("renomear e tirar da lista: a vazia não renomeia, a aberta não sai, e a view traz o motor", async () => {
    const { conversations } = await open(path.join(await tempDir(), "i.json"));
    expect(conversations.rename("principal", "Nome")).toBe(false);
    conversations.noteMessage(conversations.active().id, "primeira");
    conversations.noteSession(conversations.active().id, "s1", "gemini");
    expect(conversations.rename("principal", "  Plano   do mês ")).toBe(true);
    expect(conversations.active().title).toBe("Plano do mês");
    expect(conversations.views()[0]).toMatchObject({ provider: "gemini", title: "Plano do mês" });
    expect(conversations.rename("nao-existe", "x")).toBe(false);

    const idA = conversations.active().id;
    expect(conversations.remove(idA)).toBe(false);
    conversations.startNew();
    conversations.noteMessage(conversations.active().id, "segunda");
    expect(conversations.remove(idA)).toBe(true);
    expect(conversations.views().map((view) => view.title)).toEqual(["segunda"]);
    expect(conversations.remove("nao-existe")).toBe(false);
  });

  it("grava no disco e volta igual depois de reabrir", async () => {
    const file = path.join(await tempDir(), "g.json");
    const first = await open(file);
    first.conversations.noteMessage(first.conversations.active().id, "persistida");
    first.conversations.noteSession(first.conversations.active().id, "sx", "gemini");
    first.conversations.startNew();
    await first.queue.idle();
    expect(JSON.parse(await readFile(file, "utf8")).items).toHaveLength(2);

    const second = await open(file);
    expect(second.conversations.views().map((view) => [view.title, view.active])).toEqual([["", true], ["persistida", false]]);
    const old = second.conversations.views().find((view) => view.title === "persistida")!;
    expect(second.conversations.get(old.id)).toMatchObject({ sessionId: "sx", provider: "gemini" });
  });

  it("arquivo quebrado: volta ao começo em vez de derrubar", async () => {
    const dir = await tempDir();
    const file = path.join(dir, "h.json");
    await (await import("node:fs/promises")).writeFile(file, "{ isso nao e json");
    const { conversations } = await open(file);
    expect(conversations.active().id).toBe("principal");
  });
});
