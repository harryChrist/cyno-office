import {
  BOARD_NETWORK_LIMITS,
  boardFetchBodySchema,
  boardParamsSchema,
  boardSecretParamsSchema,
  setBoardNetworkBodySchema,
  setBoardSecretBodySchema,
  updateBoardBodySchema,
  type Board,
  type BoardFetchResponse,
} from "@cyno/shared";
import type { FastifyInstance } from "fastify";
import { HttpError } from "../platform/http/errors";
import { boardFetch, type BoardFetchDeps } from "../workspace/board/board-fetch";
import type { BoardShareStore } from "../workspace/board/share-store";
import type { RuntimeOf } from "./media";

/**
 * Quadros do workspace, dentro de /api/w/:ws (a página e os dados nunca são servidos como página: texto puro
 * e JSON com nosniff + CSP sandbox, mesmo abertos direto pelo endereço; a tela os mostra num iframe isolado):
 * - GET    /boards            -> Board[] (o mexido por último primeiro)
 * - GET    /boards/:id        -> Board
 * - GET    /boards/:id/page   -> o HTML da página, como text/plain
 * - GET    /boards/:id/data   -> os dados, application/json (o JSON do agente, como está guardado)
 * - PATCH  /boards/:id        -> Board (o dono renomeia: title, description)
 * - DELETE /boards/:id        -> 204 (só o dono; os agentes não apagam)
 * - PUT    /boards/:id/network        -> Board (o dono liga/desliga a internet do quadro e escolhe os endereços)
 * - PUT    /boards/:id/secrets/:name  -> Board (o dono guarda um segredo; o valor nunca volta por rota nenhuma)
 * - DELETE /boards/:id/secrets/:name  -> Board
 * - POST   /boards/:id/fetch          -> BoardFetchResponse (o Quadro.fetch da página, repassado pela tela; veja board-fetch.ts)
 * Quem cria e atualiza são os agentes (ferramentas board_*): não há POST aqui.
 */
export function registerBoardRoutes(scope: FastifyInstance, runtimeOf: RuntimeOf, shares?: () => BoardShareStore, fetchDeps?: BoardFetchDeps): void {
  scope.get("/boards", async (request): Promise<Board[]> => runtimeOf(request).boards.list());

  scope.get("/boards/:id", async (request): Promise<Board> => runtimeOf(request).boards.get(boardParamsSchema.parse(request.params).id));

  scope.get("/boards/:id/page", async (request, reply) => {
    const html = await runtimeOf(request).boards.readPage(boardParamsSchema.parse(request.params).id);
    return reply
      .header("X-Content-Type-Options", "nosniff")
      .header("Content-Security-Policy", "sandbox")
      .header("Cache-Control", "private, no-cache")
      .header("Content-Type", "text/plain; charset=utf-8")
      .send(html);
  });

  scope.get("/boards/:id/data", async (request, reply) => {
    const json = await runtimeOf(request).boards.readData(boardParamsSchema.parse(request.params).id);
    return reply
      .header("X-Content-Type-Options", "nosniff")
      .header("Content-Security-Policy", "sandbox")
      .header("Cache-Control", "private, no-cache")
      .header("Content-Type", "application/json; charset=utf-8")
      .send(json);
  });

  scope.patch("/boards/:id", async (request): Promise<Board> => {
    const { id } = boardParamsSchema.parse(request.params);
    return runtimeOf(request).boards.rename(id, updateBoardBodySchema.parse(request.body ?? {}));
  });

  scope.put("/boards/:id/network", async (request): Promise<Board> => {
    const { id } = boardParamsSchema.parse(request.params);
    return runtimeOf(request).boards.setNetwork(id, setBoardNetworkBodySchema.parse(request.body ?? {}));
  });

  scope.put("/boards/:id/secrets/:name", async (request): Promise<Board> => {
    const { id, name } = boardSecretParamsSchema.parse(request.params);
    return runtimeOf(request).boards.setSecret(id, name, setBoardSecretBodySchema.parse(request.body ?? {}).value);
  });

  scope.delete("/boards/:id/secrets/:name", async (request): Promise<Board> => {
    const { id, name } = boardSecretParamsSchema.parse(request.params);
    return runtimeOf(request).boards.deleteSecret(id, name);
  });

  scope.post("/boards/:id/fetch", { bodyLimit: BOARD_NETWORK_LIMITS.requestBytes * 2 + 64 * 1024 }, async (request): Promise<BoardFetchResponse> => {
    const { id } = boardParamsSchema.parse(request.params);
    const boards = runtimeOf(request).boards;
    const board = boards.get(id);
    if (!board.network) throw new HttpError(403, "A internet deste quadro está desligada. Ligue em Internet e segredos, no topo do quadro.");
    return boardFetch(boardFetchBodySchema.parse(request.body ?? {}), board.network, await boards.readSecrets(id), fetchDeps);
  });

  scope.delete("/boards/:id", async (request, reply) => {
    const { id } = boardParamsSchema.parse(request.params);
    await runtimeOf(request).boards.delete(id);
    // O link público morre junto com o quadro (a rota pública também confere, por garantia).
    await shares?.().remove((request.params as { ws: string }).ws, id);
    return reply.code(204).send();
  });
}
