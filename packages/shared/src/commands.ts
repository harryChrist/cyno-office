import { z } from "zod";

/**
 * Comandos de terminal que os agentes rodaram (o Bash da CLI de cada motor): a página "Scripts". Vêm do log de trabalho
 * (cada chamada de ferramenta de terminal), então valem para todo comando, rápido ou demorado: aqui só há o registro
 * (comando, resultado, trecho da saída), sem saída ao vivo nem botão Parar, porque o comando roda dentro da CLI do agente.
 * Texto do comando e da saída já vem com segredos mascarados.
 */
export type AgentCommand = {
  /** Id da entrada no log (único e ordenável: a ordem dos ids é a ordem em que os comandos foram pedidos). */
  id: string;
  agentId: string;
  agentName: string;
  /** Tarefa (ou conversa do dia) onde o comando rodou. */
  taskId: string;
  /** Quando o agente pediu o comando (ISO). */
  at: string;
  command: string;
  /** Rodou dentro de um subagente do agente. */
  subagent: boolean;
  status: "running" | "ok" | "error";
  durationMs?: number;
  /** Prévia (cortada) da saída. */
  output?: string;
};

/** GET /commands?limit=&agentId=: os comandos mais recentes do workspace, os mais novos primeiro. */
export type AgentCommandsResponse = { commands: AgentCommand[]; limit: number };

export const COMMAND_LIMITS = { defaultLimit: 100, maxLimit: 300 } as const;

export const commandsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(COMMAND_LIMITS.maxLimit).default(COMMAND_LIMITS.defaultLimit),
  agentId: z.string().min(1).max(64).optional(),
});

export function commandsPath(workspaceId: string): string {
  return `/api/w/${encodeURIComponent(workspaceId)}/commands`;
}
