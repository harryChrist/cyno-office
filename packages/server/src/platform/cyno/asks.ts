import { ASK_LIMITS, askRecordSchema, type AskRecord } from "@cyno/shared";
import { JsonRecords } from "./records";

/**
 * O livro dos pedidos de ajuda dos Maestros ao Cyno (`data/platform/asks.json`). Sem limite de quantas perguntas:
 * o Cyno responde UMA vez por pergunta, e continuar a conversa é abrir outra.
 */
export class AskLedger {
  constructor(
    private readonly records: JsonRecords<AskRecord>,
    private readonly now: () => Date,
  ) {}

  static parse(raw: unknown): AskRecord | undefined {
    const parsed = askRecordSchema.safeParse(raw);
    return parsed.success ? parsed.data : undefined;
  }

  list(): AskRecord[] {
    return this.records.all();
  }

  get(id: string): AskRecord | undefined {
    return this.records.all().find((ask) => ask.id === id);
  }

  /** Perguntas abertas há mais que `expireMs`: viram `sem_resposta` (devolve as que mudaram para o aviso ao Maestro). */
  expire(): AskRecord[] {
    const limit = this.now().getTime() - ASK_LIMITS.expireMs;
    const expired = this.records.all().filter((ask) => ask.status === "aberto" && Date.parse(ask.createdAt) <= limit);
    for (const ask of expired) ask.status = "sem_resposta";
    if (expired.length > 0) this.records.save();
    return expired;
  }

  /** Abre a pergunta. */
  open(input: { workspace: string; requestId?: string; question: string; context?: string }): AskRecord {
    const all = this.records.all();
    const at = this.now().toISOString();
    const next = all.reduce((max, ask) => Math.max(max, Number(ask.id.slice(2)) || 0), 0) + 1;
    const record = askRecordSchema.parse({
      id: `A-${String(next).padStart(4, "0")}`,
      workspace: input.workspace,
      ...(input.requestId ? { requestId: input.requestId } : {}),
      kind: "help",
      message: input.question,
      ...(input.context ? { context: input.context } : {}),
      status: "aberto",
      createdAt: at,
    });
    this.records.add(record);
    return record;
  }

  /** Responde (uma vez). Devolve o registro, ou undefined se a pergunta não existe ou já foi fechada. */
  answer(id: string, text: string): AskRecord | undefined {
    const ask = this.get(id);
    if (!ask || ask.status !== "aberto") return undefined;
    ask.status = "respondido";
    ask.answer = text.slice(0, 4000);
    ask.answeredAt = this.now().toISOString();
    this.records.save();
    return ask;
  }
}
