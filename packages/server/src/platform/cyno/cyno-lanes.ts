import { CYNO_AGENT_ID } from "@cyno/shared";
import { ConversationSession, type ConversationHooks } from "../../engines/terminals/conversation-session";
import type { terminalLogBridge } from "../../engines/terminals/log-bridge";
import type { TerminalManager } from "../../engines/terminals/manager";
import { HttpError } from "../http/errors";
import type { CynoConversations, StoredConversation } from "./cyno-conversations";

/**
 * Um processo do Cyno e a conversa que está nele. Cada conversa nova tem a própria raia (processo, pasta e sessão
 * da CLI), então trabalham ao mesmo tempo. As conversas de antes disto guardam a sessão na pasta principal do Cyno
 * e dividem a raia `cyno`, uma de cada vez.
 */
export type Lane = {
  agentId: string;
  session: ConversationSession;
  /** A conversa carregada nesta raia (só a compartilhada troca; undefined = ainda não se sabe qual é a sessão dela). */
  conversationId: string | undefined;
  /** Mensagens mandadas cujo turno ainda não acabou. */
  pending: Set<string>;
  bridge?: ReturnType<typeof terminalLogBridge> | undefined;
  /** Os arquivos que as ferramentas escreveram no turno em curso. */
  written?: Set<string> | undefined;
  /** Os que o motor gerou no cache dele (imagens). */
  produced?: Set<string> | undefined;
  /** Os que uma ferramenta de workspace criou a pedido do Cyno (caminho -> nome). */
  delivered?: Map<string, string> | undefined;
};

export type LanesDeps = {
  terminals: TerminalManager;
  conversations: CynoConversations;
  hooks: (lane: Lane) => ConversationHooks;
  /** Uma mensagem que esperava a raia compartilhada não pôde sair. */
  onUndelivered: (conversationId: string, error: unknown) => void;
};

type Waiting = { conversationId: string; tag: string; build: () => string };

/** O "agente" (processo e pasta) de uma conversa. */
export const laneAgentId = (conversation: Pick<StoredConversation, "own" | "logAgentId">): string => (conversation.own ? conversation.logAgentId : CYNO_AGENT_ID);

export class CynoLanes {
  private readonly lanes = new Map<string, Lane>();
  /** Avisos para uma conversa antiga enquanto a raia compartilhada trabalha em outra. */
  private waiting: Waiting[] = [];
  private draining = false;

  constructor(private readonly deps: LanesDeps) {
    const active = deps.conversations.active();
    // No boot a raia compartilhada continua na conversa aberta (o session.json dela é o que está lá).
    if (!active.own) this.of(active).conversationId = active.id;
  }

  all(): Lane[] {
    return [...this.lanes.values()];
  }

  /** A raia da conversa (criada na primeira vez; não sobe processo). */
  of(conversation: StoredConversation): Lane {
    const agentId = laneAgentId(conversation);
    let lane = this.lanes.get(agentId);
    if (!lane) {
      const created = { agentId, conversationId: conversation.own ? conversation.id : undefined, pending: new Set<string>() } as unknown as Lane;
      created.session = new ConversationSession(this.deps.hooks(created));
      this.lanes.set(agentId, created);
      lane = created;
    }
    return lane;
  }

  /** A conversa está nesta raia, agora? */
  holds(conversation: StoredConversation): boolean {
    return this.lanes.get(laneAgentId(conversation))?.conversationId === conversation.id;
  }

  busy(lane: Lane): boolean {
    const status = this.deps.terminals.snapshot()[lane.agentId]?.status;
    return status === "busy" || status === "starting" || lane.session.hasPending || lane.pending.size > 0;
  }

  working(conversation: StoredConversation): boolean {
    const lane = this.lanes.get(laneAgentId(conversation));
    return lane !== undefined && lane.conversationId === conversation.id && this.busy(lane);
  }

  /** Deixa a conversa pronta na raia dela. 409 se a raia compartilhada está trabalhando em outra conversa antiga. */
  async load(conversation: StoredConversation): Promise<Lane> {
    const lane = this.of(conversation);
    if (lane.conversationId === conversation.id) return lane;
    if (this.busy(lane)) throw new HttpError(409, "Outra conversa antiga está trabalhando (as de antes dividem um processo só). Espere ela terminar ou use uma conversa nova");
    await this.switchTo(lane, conversation);
    return lane;
  }

  push(lane: Lane, tag: string, build: () => string): void {
    lane.pending.add(tag);
    lane.session.push(tag, build);
  }

  /** O turno da mensagem acabou (ou ela caiu). Sem tag: o processo parou e nada mais está a caminho. */
  settle(lane: Lane, tag?: string): void {
    if (tag === undefined) lane.pending.clear();
    else lane.pending.delete(tag);
  }

  /** Acorda a conversa sem ser o dono falando. Lança se a CLI não pode acordar. */
  wake(conversation: StoredConversation, tag: string, build: () => string): void {
    const lane = this.of(conversation);
    lane.session.terminal();
    if (lane.conversationId === conversation.id) return this.push(lane, tag, build);
    this.waiting.push({ conversationId: conversation.id, tag, build });
    void this.drain();
  }

  /** Entrega o que esperava a raia compartilhada ficar livre. */
  async drain(): Promise<void> {
    if (this.draining || this.waiting.length === 0) return;
    this.draining = true;
    try {
      while (this.waiting.length > 0) {
        const next = this.waiting[0]!;
        const conversation = this.deps.conversations.get(next.conversationId);
        if (!conversation) {
          this.waiting.shift();
          continue;
        }
        const lane = this.of(conversation);
        if (lane.conversationId !== conversation.id) {
          if (this.busy(lane)) break;
          await this.switchTo(lane, conversation);
        }
        this.waiting.shift();
        this.push(lane, next.tag, next.build);
      }
    } catch (error) {
      const failed = this.waiting.shift();
      if (failed) this.deps.onUndelivered(failed.conversationId, error);
    } finally {
      this.draining = false;
    }
  }

  /** A conversa saiu da lista: o processo próprio dela é parado. */
  async remove(agentId: string): Promise<void> {
    const lane = this.lanes.get(agentId);
    if (!lane) return;
    if (agentId === CYNO_AGENT_ID) return;
    lane.session.detach();
    lane.bridge?.close("Conversa removida");
    this.lanes.delete(agentId);
    await this.deps.terminals.dispose(agentId);
  }

  close(reason: string): void {
    this.waiting = [];
    for (const lane of this.lanes.values()) {
      lane.session.detach();
      lane.bridge?.close(reason);
      lane.bridge = undefined;
    }
  }

  private async switchTo(lane: Lane, conversation: StoredConversation): Promise<void> {
    const terminal = lane.session.terminal();
    // Outra CLI não entende o id da sessão: a conversa segue com o chat, mas a próxima fala começa uma sessão nova.
    const sessionId = conversation.sessionId !== undefined && conversation.provider === terminal.provider ? conversation.sessionId : undefined;
    if (sessionId === undefined) this.deps.conversations.forgetSession(conversation.id);
    await terminal.adoptSession?.(sessionId);
    lane.conversationId = conversation.id;
    lane.session.forgetHistory();
    if (sessionId === undefined) lane.session.startNewConversation();
    else lane.session.cancelNewConversation();
  }
}
