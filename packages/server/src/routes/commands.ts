import { commandsQuerySchema, type AgentCommandsResponse } from "@cyno/shared";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { WorkspaceRuntime } from "../workspace/runtime";

/**
 * GET /api/w/:ws/commands?limit=&agentId= -> os comandos de terminal que os agentes rodaram (o Bash da CLI de cada motor),
 * os mais novos primeiro, lidos do log de trabalho. Registro só de leitura: veja AgentCommand no shared.
 */
export function registerCommandRoutes(scope: FastifyInstance, runtimeOf: (request: FastifyRequest) => WorkspaceRuntime): void {
  scope.get("/commands", async (request): Promise<AgentCommandsResponse> => {
    const { limit, agentId } = commandsQuerySchema.parse(request.query);
    const runtime = runtimeOf(request);
    const names = new Map(runtime.store.snapshot().agents.map((agent) => [agent.id, agent.name] as const));
    return { commands: await runtime.agentLog.recentCommands(limit, (id) => names.get(id) ?? id, agentId), limit };
  });
}
