import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { CYNO_AGENT_ID, type CynoConversationView } from "@cyno/shared";
import { writeJsonAtomic } from "../../store/atomic-write";
import type { WriteQueue } from "../../store/write-queue";

/** Quantas letras da primeira fala viram o título da conversa. */
const TITLE_MAX = 60;
/** Teto da lista (as mais antigas saem dela; a sessão da CLI continua no disco da própria CLI). */
const MAX_CONVERSATIONS = 200;

/**
 * Uma conversa do Cyno. `logAgentId` separa o chat dela no log (cada conversa tem os próprios arquivos
 * `conversa-<logAgentId>-AAAAMMDD`); `sessionId` é a sessão da CLI (`provider`) que ela retoma.
 */
export type StoredConversation = {
  id: string;
  /** "" = ninguém falou nela ainda. */
  title: string;
  logAgentId: string;
  sessionId?: string;
  /** A CLI dona da sessão: outra CLI não entende o id (a conversa abre, mas a próxima fala começa sessão nova). */
  provider?: string;
  /** Tem processo e pasta próprios (as conversas de antes dividem a raia principal do Cyno). */
  own?: boolean;
  /** Chegou algo enquanto outra estava aberta. */
  unread?: boolean;
  createdAt: string;
  updatedAt: string;
};

type StoredFile = { activeId: string; items: StoredConversation[] };

export type ConversationsDeps = {
  file: string;
  queue: WriteQueue;
  now: () => Date;
  /** Sessão que o Cyno já tinha antes de existir a lista (migração): vira "Conversa anterior". */
  legacy?: { sessionId?: string; provider?: string };
};

/** O título de uma conversa: a primeira fala, numa linha só e com no máximo `TITLE_MAX` letras. */
export function conversationTitle(text: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > TITLE_MAX ? `${line.slice(0, TITLE_MAX - 1).trimEnd()}…` : line;
}

/**
 * As conversas do Cyno (`data/platform/cyno/conversas.json`): qual está aberta e a sessão da CLI de cada
 * uma. O chat de cada conversa vem do log (por `logAgentId`) e o contexto, da própria CLI (`--resume`).
 * A conversa que já existia antes da lista ("principal") mantém o log de sempre (`cyno`).
 */
export class CynoConversations {
  private constructor(
    private readonly deps: ConversationsDeps,
    private data: StoredFile,
  ) {}

  static async open(deps: ConversationsDeps): Promise<CynoConversations> {
    const now = deps.now().toISOString();
    let data: StoredFile | undefined;
    try {
      data = parse(JSON.parse(await readFile(deps.file, "utf8")));
    } catch {
      // Sem arquivo (ou quebrado): começa pela conversa que já existia.
    }
    const created = data === undefined;
    data ??= {
      activeId: "principal",
      items: [
        {
          id: "principal",
          title: deps.legacy?.sessionId ? "Conversa anterior" : "",
          logAgentId: CYNO_AGENT_ID,
          ...(deps.legacy?.sessionId ? { sessionId: deps.legacy.sessionId, ...(deps.legacy.provider ? { provider: deps.legacy.provider } : {}) } : {}),
          createdAt: now,
          updatedAt: now,
        },
      ],
    };
    const conversations = new CynoConversations(deps, data);
    if (created) conversations.save();
    return conversations;
  }

  /** A conversa aberta agora. */
  active(): StoredConversation {
    return this.data.items.find((item) => item.id === this.data.activeId) ?? this.data.items[0]!;
  }

  get(id: string): StoredConversation | undefined {
    return this.data.items.find((item) => item.id === id);
  }

  /** As mais recentes primeiro (pela última fala; a ainda vazia vem no topo). */
  views(): CynoConversationView[] {
    const activeId = this.active().id;
    return [...this.data.items]
      .sort((a, b) => (b.title === "" ? 1 : 0) - (a.title === "" ? 1 : 0) || b.updatedAt.localeCompare(a.updatedAt))
      .map((item) => ({ id: item.id, title: item.title, createdAt: item.createdAt, updatedAt: item.updatedAt, active: item.id === activeId, empty: item.title === "", ...(item.unread ? { unread: true } : {}), ...(item.provider ? { provider: item.provider } : {}) }));
  }

  /** Renomeia (o título deixa de acompanhar a primeira fala). Devolve false se não existe ou ainda está vazia. */
  rename(id: string, title: string): boolean {
    const item = this.get(id);
    if (!item || item.title === "") return false;
    item.title = conversationTitle(title) || item.title;
    this.save();
    return true;
  }

  /**
   * Tira da lista (o chat e a sessão da CLI continuam no disco; só deixam de aparecer). A aberta não sai.
   * Devolve false se não existe ou é a aberta.
   */
  remove(id: string): boolean {
    if (!this.get(id) || id === this.active().id) return false;
    this.data.items = this.data.items.filter((item) => item.id !== id);
    this.save();
    return true;
  }

  /** "Nova conversa": abre uma vazia (a aberta, se ainda estiver vazia, já serve). `created`: false = reaproveitou. */
  startNew(): { conversation: StoredConversation; created: boolean } {
    const current = this.active();
    if (current.title === "" && current.sessionId === undefined) return { conversation: current, created: false };
    const now = this.deps.now().toISOString();
    const id = randomUUID().replaceAll("-", "").slice(0, 8);
    const conversation: StoredConversation = { id, title: "", logAgentId: `cynoc-${id}`, own: true, createdAt: now, updatedAt: now };
    this.data.items.push(conversation);
    this.data.activeId = id;
    this.trim();
    this.save();
    return { conversation, created: true };
  }

  /** Abre uma conversa da lista. A que estava aberta some da lista se ninguém chegou a falar nela. */
  activate(id: string): StoredConversation | undefined {
    const target = this.get(id);
    if (!target) return undefined;
    const previous = this.active();
    this.data.activeId = id;
    delete target.unread;
    if (previous.id !== id && previous.title === "" && previous.sessionId === undefined) this.data.items = this.data.items.filter((item) => item.id !== previous.id);
    this.save();
    return target;
  }

  /** O dono falou na conversa: a primeira fala vira o título. */
  noteMessage(id: string, text: string): void {
    const item = this.get(id);
    if (!item) return;
    if (item.title === "") item.title = conversationTitle(text) || "Conversa";
    item.updatedAt = this.deps.now().toISOString();
    this.save();
  }

  /** A sessão da CLI da conversa (guardada para retomar depois). */
  noteSession(id: string, sessionId: string, provider: string): void {
    const item = this.get(id);
    if (!item || (item.sessionId === sessionId && item.provider === provider)) return;
    item.sessionId = sessionId;
    item.provider = provider;
    this.save();
  }

  /** Chegou algo numa conversa que não é a aberta. Devolve false se nada mudou. */
  markUnread(id: string): boolean {
    const item = this.get(id);
    if (!item || item.unread || item.id === this.active().id) return false;
    item.unread = true;
    this.save();
    return true;
  }

  all(): StoredConversation[] {
    return [...this.data.items];
  }

  /** A conversa deixou de ter sessão (a CLI trocou, ou a sessão sumiu): a próxima fala abre uma nova. */
  forgetSession(id: string): void {
    const item = this.get(id);
    if (!item || item.sessionId === undefined) return;
    delete item.sessionId;
    delete item.provider;
    this.save();
  }

  private trim(): void {
    if (this.data.items.length <= MAX_CONVERSATIONS) return;
    const activeId = this.data.activeId;
    const keep = [...this.data.items].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).filter((item, index) => index < MAX_CONVERSATIONS || item.id === activeId);
    this.data.items = this.data.items.filter((item) => keep.includes(item));
  }

  private save(): void {
    const snapshot = structuredClone(this.data);
    void this.deps.queue.enqueue(() => writeJsonAtomic(this.deps.file, snapshot)).catch(() => undefined);
  }
}

function parse(raw: unknown): StoredFile | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const { activeId, items } = raw as { activeId?: unknown; items?: unknown };
  if (typeof activeId !== "string" || !Array.isArray(items)) return undefined;
  const list: StoredConversation[] = [];
  for (const item of items) {
    if (typeof item !== "object" || item === null) continue;
    const value = item as Partial<StoredConversation>;
    if (typeof value.id !== "string" || typeof value.logAgentId !== "string" || typeof value.createdAt !== "string" || typeof value.updatedAt !== "string") continue;
    list.push({
      id: value.id,
      title: typeof value.title === "string" ? value.title : "",
      logAgentId: value.logAgentId,
      ...(value.own === true ? { own: true } : {}),
      ...(value.unread === true ? { unread: true } : {}),
      ...(typeof value.sessionId === "string" && value.sessionId ? { sessionId: value.sessionId } : {}),
      ...(typeof value.provider === "string" && value.provider ? { provider: value.provider } : {}),
      createdAt: value.createdAt,
      updatedAt: value.updatedAt,
    });
  }
  if (list.length === 0) return undefined;
  return { activeId: list.some((item) => item.id === activeId) ? activeId : list[0]!.id, items: list };
}
