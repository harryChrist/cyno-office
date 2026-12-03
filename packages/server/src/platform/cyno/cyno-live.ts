import { CYNO_LIVE_BLOCKS, CYNO_LIVE_TEXT_MAX, describeWork, maskSecrets, type CynoLiveBlock } from "@cyno/shared";
import type { TerminalEvent } from "../../engines/terminals/types";

/** Quanto do retorno de uma ferramenta aparece (o começo é o que diz o que veio). */
const RESULT_MAX = 600;
/** De quanto em quanto tempo a tela é avisada enquanto o texto sai. */
export const CYNO_LIVE_DELAY_MS = 150;

type Block = CynoLiveBlock & { /** Nome cru da ferramenta, para casar o começo com a chamada completa. */ tool?: string };

const tail = (text: string) => (text.length > CYNO_LIVE_TEXT_MAX ? `…${text.slice(-CYNO_LIVE_TEXT_MAX)}` : text);
const head = (text: string) => (text.length > RESULT_MAX ? `${text.slice(0, RESULT_MAX)}…` : text);

function argumentsOf(input: Record<string, unknown> | undefined): string {
  if (!input || Object.keys(input).length === 0) return "";
  return Object.entries(input)
    .map(([key, value]) => `${key}: ${typeof value === "string" ? value : JSON.stringify(value)}`)
    .join("\n");
}

/**
 * O que está saindo no terminal de cada conversa do Cyno AGORA (raciocínio, resposta sendo escrita, ferramenta e
 * retorno). É só para a tela: vive na memória, some quando o turno acaba e nunca vai para o log.
 */
export class CynoLive {
  private readonly conversations = new Map<string, Block[]>();
  /** O bloco que o modelo está escrevendo (um retorno pode chegar no meio e entrar depois dele). */
  private readonly writing = new Map<string, number>();
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private next = 0;

  constructor(
    private readonly publish: (conversationId: string, blocks: CynoLiveBlock[]) => void,
    private readonly delayMs = CYNO_LIVE_DELAY_MS,
  ) {}

  blocks(conversationId: string): CynoLiveBlock[] {
    return (this.conversations.get(conversationId) ?? [])
      .filter((block) => block.text.trim() !== "" || block.kind === "tool")
      .map(({ id, kind, title, text }) => ({ id, kind, ...(title ? { title } : {}), text: maskSecrets(text) }));
  }

  apply(conversationId: string, event: TerminalEvent): void {
    switch (event.type) {
      case "turn_start":
      case "turn_end":
      case "turn_cut":
      case "dropped":
        this.clear(conversationId);
        return;
      case "status":
        if (event.status === "stopped" || event.status === "error") this.clear(conversationId);
        return;
      case "live": {
        const open = this.list(conversationId).find((block) => block.id === this.writing.get(conversationId));
        if (event.start || !open || open.kind !== event.kind) {
          this.writing.set(conversationId, this.push(conversationId, { kind: event.kind, text: tail(event.text), ...(event.name ? { tool: event.name, title: describeWork(event.name).text } : {}) }));
        } else {
          open.text = tail(open.text + event.text);
          this.schedule(conversationId);
        }
        return;
      }
      case "text": {
        // O texto completo vai para o log (e para a lista de trabalho): o rascunho dele sai daqui.
        const list = this.list(conversationId);
        const index = list.findLastIndex((block) => block.kind === "text");
        if (index === -1) return;
        list.splice(index, 1);
        this.schedule(conversationId);
        return;
      }
      case "tool_use": {
        const title = describeWork(event.name, event.input).text;
        const open = this.list(conversationId).findLast((block) => block.kind === "tool" && block.tool === event.name);
        if (open) {
          open.title = title;
          open.text = tail(argumentsOf(event.input));
          this.schedule(conversationId);
        } else this.push(conversationId, { kind: "tool", tool: event.name, title, text: tail(argumentsOf(event.input)) });
        return;
      }
      case "tool_result":
        this.push(conversationId, { kind: "result", title: event.ok ? "Retorno" : "Erro", text: head(event.output ?? "") });
        return;
      case "raw":
        if (event.stream === "stderr") {
          const error = event.text.startsWith("[erro] ");
          this.push(conversationId, { kind: "result", title: error ? "Erro" : "Terminal", text: head(error ? event.text.slice("[erro] ".length) : event.text) });
        }
        return;
      default:
        return;
    }
  }

  clear(conversationId: string): void {
    clearTimeout(this.timers.get(conversationId));
    this.timers.delete(conversationId);
    this.writing.delete(conversationId);
    if (this.conversations.delete(conversationId)) this.publish(conversationId, []);
  }

  close(): void {
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    this.writing.clear();
    this.conversations.clear();
  }

  private list(conversationId: string): Block[] {
    return this.conversations.get(conversationId) ?? [];
  }

  private push(conversationId: string, block: Omit<Block, "id">): number {
    const id = (this.next += 1);
    this.conversations.set(conversationId, [...this.list(conversationId), { id, ...block }].slice(-CYNO_LIVE_BLOCKS));
    this.schedule(conversationId);
    return id;
  }

  /** Junta os pedacinhos: um aviso a cada `delayMs`, com o retrato do momento. */
  private schedule(conversationId: string): void {
    if (this.timers.has(conversationId)) return;
    const timer = setTimeout(() => {
      this.timers.delete(conversationId);
      this.publish(conversationId, this.blocks(conversationId));
    }, this.delayMs);
    timer.unref();
    this.timers.set(conversationId, timer);
  }
}
