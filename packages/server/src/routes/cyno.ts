import { CYNO_CONVERSATIONS_PATH, CYNO_HISTORY_PATH, cynoHistoryQuerySchema, cynoPreviewQuerySchema, type CynoHistoryResponse, renameCynoConversationBodySchema, type CynoConversationPreview, type CynoConversationsResponse, CYNO_SETTINGS_PATH, updateCynoSettingsBodySchema, type CynoSettingsResponse, JOINT_PATH, jointCancelBodySchema, type JointsResponse, type JointView, CONFIRMATIONS_PATH, PROPOSALS_PATH, type ConfirmationsResponse, type ProposalsResponse, SENT_REQUESTS_PATH, type SentRequestsResponse, CARDS_PATH, PLATFORM_REPORTS_PATH, type PlatformReport, CYNO_ATTACHMENTS_PATH, CYNO_LIBRARY_PATH, type MediaItem, CYNO_PATH, type CynoAttachment, cynoFileKind, type CynoConversationFilesResponse, WAITING_PATH, updateCardSummaryBodySchema, type Card, type CardsResponse, type WaitingResponse, CYNO_WS_PATH, WS_HEARTBEAT_WIRE, cynoMessageBodySchema, cynoModelBodySchema, type CynoMessageResponse, type CynoServerEvent, type CynoSnapshot, type CynoState, CYNO_SHARED_PATH, cynoAttachmentUrl, type CynoAttachmentLink } from "@cyno/shared";
import type { WebSocket } from "@fastify/websocket";
import { createReadStream } from "node:fs";
import { fromThisMachine } from "../platform/auth/routes";
import { AttachmentLinks } from "../platform/cyno/attachment-links";
import { attachment } from "../platform/http/attachment";
import { cleanMime } from "../workspace/media/media-service";
import { parseRange, sendMediaFile } from "./media";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { HttpError } from "../platform/http/errors";
import { renderPlatformReportHtml } from "../platform/reports/render-html";
import { renderPlatformReportMarkdown, renderPlatformReportText } from "../platform/reports/platform-reports";
import type { AttentionService } from "../platform/attention/service";
import type { CynoService } from "../platform/cyno/cyno-service";
import { hasPeriodFormat } from "../workspace/reports/period";

/**
 * O Cyno (o agente da plataforma, fora dos workspaces). Todas as rotas ficam atrás da senha do app
 * (o portão do `onRequest` vale também para o websocket):
 * - GET  /api/cyno                   -> CynoSnapshot (estado e as entradas recentes do chat/atividade)
 * - POST /api/cyno/messages          -> { id } (o dono fala; acorda o Cyno se ele dorme) · 409 sem motor de CLI
 * - GET  /api/cyno/attachments/:id/link -> CynoAttachmentLink (para copiar) · GET /api/cyno/shared/:id?e&s abre sem senha, só nesta máquina, por 24 h
 * - POST /api/cyno/attachments/:id/copy -> { name } (salva uma cópia nos Downloads deste computador e a mostra) · 403 de outro aparelho
 * - GET  /api/cyno/library            -> MediaItem[] (as entregas do Cyno) · GET /api/cyno/library/:id/file (os bytes, como na Mídia)
 * - GET/PATCH /api/cyno/settings     -> CynoSettingsResponse (minutos até dormir e resumo opcional)
 * - POST /api/cyno/new-conversation  -> CynoState (abre outra conversa vazia; a atual fica na lista)
 * - GET  /api/cyno/conversations      -> CynoConversationsResponse (as conversas, a aberta marcada)
 * - GET  /api/cyno/conversations/:id/preview -> CynoConversationPreview (as falas, sem abrir a conversa; `?before=<id>&limit=<n>` traz a página anterior a uma fala)
 * - PATCH /api/cyno/conversations/:id { title } -> CynoConversationsResponse (renomeia) · 409 se ainda está vazia
 * - DELETE /api/cyno/conversations/:id -> CynoConversationsResponse (tira da lista; a sessão da CLI continua no disco) · 409 se é a aberta
 * - POST /api/cyno/conversations/:id/open -> CynoSnapshot (abre uma conversa da lista: o chat volta e a CLI retoma a sessão dela) · 409 se o Cyno trabalha
 * - PUT  /api/cyno/model             -> CynoState (motor/modelo/esforço; reinicia quando livre)
 * - GET  /api/cyno/cards            -> CardsResponse (a ficha de cada workspace, calculada por código)
 * - PUT  /api/cyno/cards/:ws         -> Card (a frase "o que este workspace faz"; só o dono grava por aqui)
 * - DELETE /api/cyno/cards/:ws/proposal -> Card (o dono ignora a sugestão de frase de uma IA)
 * - GET  /api/cyno/waiting           -> WaitingResponse (o "Esperando você" de todos os workspaces)
 * - GET  /api/cyno/requests         -> SentRequestsResponse (os pedidos que o Cyno enviou aos Maestros, com o estado de cada um, por código)
 * - GET  /api/cyno/joints             -> JointsResponse (os projetos conjuntos, com o estado de cada parte, por código)
 * - POST /api/cyno/joints/:id/cancel|pause|resume -> JointView (o dono cancela, pausa ou retoma o conjunto inteiro)
 * - POST /api/cyno/joints/:id/parts/:ref/retry -> JointView (refaz uma parte que falhou ou foi cancelada)
 * - GET  /api/cyno/history?before=<id>&limit=<n> -> CynoHistoryResponse (a página de entradas anteriores a `before`, para o chat que rolou para cima)
 * - GET  /api/cyno/confirmations    -> ConfirmationsResponse (as ações perigosas que o Cyno pediu, com a validade)
 * - POST /api/cyno/confirmations/:id/approve -> Confirmation (O OK do dono: executa SÓ os parâmetros gravados, uma vez)
 * - POST /api/cyno/confirmations/:id/reject  -> Confirmation (recusa; nada acontece e o Cyno é avisado)
 * - GET  /api/cyno/proposals         -> ProposalsResponse (as propostas de workspace)
 * - POST /api/cyno/proposals/:id/approve -> WorkspaceProposal ("Criar workspace": cria tudo por código; falhou = desfaz)
 * - POST /api/cyno/proposals/:id/reject  -> WorkspaceProposal
 * - GET  /api/cyno/ws                -> websocket: `cyno:snapshot`, depois `cyno:log` e `cyno:status` ao vivo (e os `attention:*`)
 */
export function registerCynoRoutes(app: FastifyInstance, cyno: CynoService, options: { heartbeatMs: number; attention?: AttentionService }): void {
  app.get(CYNO_PATH, async (): Promise<CynoSnapshot> => cyno.snapshot());

  app.post(`${CYNO_PATH}/messages`, async (request, reply): Promise<CynoMessageResponse> => {
    const { text, attachments } = cynoMessageBodySchema.parse(request.body ?? {});
    reply.code(202);
    return { id: await cyno.send(text, attachments) };
  });

  // Anexos do chat: o corpo são os bytes crus, gravados em fluxo (sem teto de tamanho, como na biblioteca de mídia).
  void app.register(async (upload) => {
    upload.removeAllContentTypeParsers();
    upload.addContentTypeParser("*", (_request, payload, done) => done(null, payload));
    upload.post(CYNO_ATTACHMENTS_PATH, { bodyLimit: Number.MAX_SAFE_INTEGER }, async (request, reply): Promise<CynoAttachment> => {
      const { fileName } = request.query as { fileName?: string };
      const saved = await cyno.attachments.save(request.body as NodeJS.ReadableStream, String(fileName ?? ""), cleanMime(request.headers["content-type"]));
      reply.code(201);
      return saved;
    });
  });

  app.get(`${CYNO_CONVERSATIONS_PATH}/:id/files`, async (request): Promise<CynoConversationFilesResponse> => ({ files: await cyno.conversationFiles(idOf(request.params)), local: fromThisMachine(request) }));

  // Salvar nos Downloads grava e abre uma janela NESTE computador: só é aceito quando o pedido vem dele.
  app.post(`${CYNO_ATTACHMENTS_PATH}/:id/copy`, async (request) => {
    if (!fromThisMachine(request)) throw new HttpError(403, "Só dá para salvar nos Downloads no computador onde o Cyno está rodando");
    return { name: await cyno.saveAttachmentCopy(idOf(request.params)) };
  });

  app.get(CYNO_LIBRARY_PATH, async (): Promise<MediaItem[]> => cyno.library.list());
  app.get(`${CYNO_LIBRARY_PATH}/:id/file`, async (request, reply) => sendMediaFile(cyno.library, idOf(request.params), request, reply));

  app.delete(`${CYNO_ATTACHMENTS_PATH}/:id`, async (request, reply) => {
    if (!(await cyno.attachments.remove(idOf(request.params)))) throw new HttpError(404, "Anexo não encontrado");
    return reply.code(204).send();
  });

  const sendAttachment = async (request: FastifyRequest, reply: FastifyReply, id: string) => {
    const found = await cyno.attachments.find(id);
    if (!found) throw new HttpError(404, "Anexo não encontrado");
    // O que a tela mostra dentro do chat vai com o tipo certo (texto sempre como texto puro); o resto, como download.
    const kind = cynoFileKind(found.meta);
    const download = (request.query as { download?: string }).download === "1" || kind === "other";
    reply
      .header("x-content-type-options", "nosniff")
      .header("cross-origin-resource-policy", "same-site")
      .header("content-type", kind === "text" ? "text/plain; charset=utf-8" : kind === "other" ? "application/octet-stream" : found.meta.mime)
      .header("content-disposition", download ? attachment(found.meta.name) : "inline")
      .header("accept-ranges", "bytes");
    // O leitor de PDF do navegador não abre dentro de uma caixa isolada; o resto vai isolado.
    if (kind !== "pdf") reply.header("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    const range = request.headers.range;
    if (range) {
      const wanted = parseRange(range, found.meta.size);
      if (!wanted) return reply.code(416).header("content-range", `bytes */${found.meta.size}`).send();
      reply.code(206).header("content-range", `bytes ${wanted.start}-${wanted.end}/${found.meta.size}`).header("content-length", wanted.end - wanted.start + 1);
      return reply.send(createReadStream(found.file, { start: wanted.start, end: wanted.end }));
    }
    reply.header("content-length", found.meta.size);
    return reply.send(createReadStream(found.file));
  };

  app.get(`${CYNO_ATTACHMENTS_PATH}/:id`, (request, reply) => sendAttachment(request, reply, idOf(request.params)));

  // "Copiar o link": o navegador do computador não está logado no Cyno, então pedido daqui leva um link assinado.
  const links = new AttachmentLinks(() => Date.now());
  app.get(`${CYNO_ATTACHMENTS_PATH}/:id/link`, async (request): Promise<CynoAttachmentLink> => {
    const id = idOf(request.params);
    if (!(await cyno.attachments.find(id))) throw new HttpError(404, "Anexo não encontrado");
    if (!fromThisMachine(request)) return { url: cynoAttachmentUrl(id) };
    const { expiresAt, signature } = links.sign(id);
    return { url: `${CYNO_SHARED_PATH}/${id}?e=${expiresAt}&s=${signature}`, expiresAt: new Date(expiresAt).toISOString() };
  });
  app.get(`${CYNO_SHARED_PATH}/:id`, async (request, reply) => {
    const id = idOf(request.params);
    const { e, s } = request.query as { e?: string; s?: string };
    if (!fromThisMachine(request) || !links.valid(id, Number(e), String(s ?? ""))) {
      return reply.code(403).type("text/plain; charset=utf-8").send("Este link venceu ou não vale aqui. No Cyno, use Copiar o link de novo.");
    }
    return sendAttachment(request, reply, id);
  });

  app.get(CYNO_SETTINGS_PATH, async (): Promise<CynoSettingsResponse> => cyno.settingsView());

  app.patch(CYNO_SETTINGS_PATH, async (request): Promise<CynoSettingsResponse> => cyno.updateSettings(updateCynoSettingsBodySchema.parse(request.body ?? {})));

  app.post(`${CYNO_PATH}/new-conversation`, async (): Promise<CynoState> => cyno.newConversation());

  app.get(CYNO_HISTORY_PATH, async (request): Promise<CynoHistoryResponse> => {
    const { before, limit } = cynoHistoryQuerySchema.parse(request.query ?? {});
    return cyno.history(before, limit);
  });

  app.get(CYNO_CONVERSATIONS_PATH, async (): Promise<CynoConversationsResponse> => ({ conversations: cyno.conversationViews() }));

  app.get(`${CYNO_CONVERSATIONS_PATH}/:id/preview`, async (request): Promise<CynoConversationPreview> => {
    const { before, limit } = cynoPreviewQuerySchema.parse(request.query ?? {});
    return cyno.conversationPreview(idOf(request.params), { ...(before === undefined ? {} : { before }), limit });
  });

  app.patch(`${CYNO_CONVERSATIONS_PATH}/:id`, async (request): Promise<CynoConversationsResponse> => {
    const { title } = renameCynoConversationBodySchema.parse(request.body ?? {});
    return { conversations: cyno.renameConversation(idOf(request.params), title) };
  });

  app.delete(`${CYNO_CONVERSATIONS_PATH}/:id`, async (request): Promise<CynoConversationsResponse> => ({ conversations: cyno.deleteConversation(idOf(request.params)) }));

  app.post(`${CYNO_CONVERSATIONS_PATH}/:id/open`, async (request): Promise<CynoSnapshot> => cyno.openConversation(idOf(request.params)));

  app.put(`${CYNO_PATH}/model`, async (request): Promise<CynoState> => {
    const { choice } = cynoModelBodySchema.parse(request.body ?? {});
    return cyno.setChoice(choice);
  });

  app.get(CARDS_PATH, async (): Promise<CardsResponse> => ({ cards: cyno.cardList() }));

  app.put(`${CARDS_PATH}/:ws`, async (request): Promise<Card> => {
    const { ws } = request.params as { ws: string };
    const { summary } = updateCardSummaryBodySchema.parse(request.body ?? {});
    await cyno.writeSummary(ws, summary, "dono");
    return cardOf(cyno, ws);
  });

  app.delete(`${CARDS_PATH}/:ws/proposal`, async (request): Promise<Card> => {
    const { ws } = request.params as { ws: string };
    await cyno.dismissSummaryProposal(ws);
    return cardOf(cyno, ws);
  });

  // A semana da plataforma (a soma dos workspaces): json, html (página isolada, sem script), md ou text. `period` = "latest" ou "2026-W46".
  app.get(`${PLATFORM_REPORTS_PATH}/week/:period`, async (request, reply) => {
    const { period } = request.params as { period: string };
    const { format = "json" } = request.query as { format?: string };
    if (!["json", "html", "md", "text"].includes(format)) throw new HttpError(400, "Formato inválido (use json, html, md ou text)");
    if (period !== "latest" && !hasPeriodFormat("week", period)) throw new HttpError(400, "Semana inválida (use latest ou algo como 2026-W46)");
    const report = await cyno.platformReport(period);
    if (!report) throw new HttpError(404, "Ainda não há semana da plataforma fechada para esse período");
    if (format === "json") return report satisfies PlatformReport;
    reply.header("x-content-type-options", "nosniff");
    if (format === "html") return reply.header("content-type", "text/html; charset=utf-8").header("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox").send(renderPlatformReportHtml(report));
    if (format === "md") return reply.header("content-type", "text/markdown; charset=utf-8").send(renderPlatformReportMarkdown(report));
    return reply.header("content-type", "text/plain; charset=utf-8").send(renderPlatformReportText(report));
  });

  app.get(SENT_REQUESTS_PATH, async (): Promise<SentRequestsResponse> => ({ requests: cyno.requestViews() }));

  // Projetos que envolvem mais de um workspace: o estado de cada parte (por código) e as ações do dono sobre o conjunto.
  app.get(JOINT_PATH, async (): Promise<JointsResponse> => ({ joints: cyno.jointViews() }));
  app.post(`${JOINT_PATH}/:id/cancel`, async (request): Promise<JointView> => {
    const { reason } = jointCancelBodySchema.parse(request.body ?? {});
    const id = idOf(request.params);
    await cyno.cancelJoint(id, reason ?? "Cancelado pelo dono");
    return jointOf(cyno, id);
  });
  app.post(`${JOINT_PATH}/:id/pause`, async (request): Promise<JointView> => {
    const id = idOf(request.params);
    await cyno.setJointPaused(id, true);
    return jointOf(cyno, id);
  });
  app.post(`${JOINT_PATH}/:id/resume`, async (request): Promise<JointView> => {
    const id = idOf(request.params);
    await cyno.setJointPaused(id, false);
    return jointOf(cyno, id);
  });
  app.post(`${JOINT_PATH}/:id/parts/:ref/retry`, async (request): Promise<JointView> => {
    const params = request.params as { id: string; ref: string };
    await cyno.retryJointPart(params.id, params.ref);
    return jointOf(cyno, params.id);
  });

  // Só o dono, com a sessão (o portão de senha vale aqui; o token MCP de um agente só abre /mcp): são as únicas rotas que executam ações perigosas.
  app.get(CONFIRMATIONS_PATH, async (): Promise<ConfirmationsResponse> => ({ confirmations: cyno.confirmations() }));
  app.post(`${CONFIRMATIONS_PATH}/:id/approve`, async (request) => cyno.approveConfirmation(idOf(request.params)));
  app.post(`${CONFIRMATIONS_PATH}/:id/reject`, async (request) => cyno.rejectConfirmation(idOf(request.params)));
  app.get(PROPOSALS_PATH, async (): Promise<ProposalsResponse> => ({ proposals: cyno.proposals() }));
  app.post(`${PROPOSALS_PATH}/:id/approve`, async (request) => cyno.approveProposal(idOf(request.params)));
  app.post(`${PROPOSALS_PATH}/:id/reject`, async (request) => cyno.rejectProposal(idOf(request.params)));

  app.get(WAITING_PATH, async (): Promise<WaitingResponse> => ({ items: cyno.waiting() }));

  app.get(CYNO_WS_PATH, { websocket: true }, (socket: WebSocket) => {
    const send = (event: CynoServerEvent) => {
      if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(event));
    };
    // Assina antes do snapshot: nada cai entre o retrato e o ao vivo (o cliente junta por id).
    const queued: CynoServerEvent[] = [];
    let ready = false;
    const unsubscribe = cyno.subscribe((event) => (ready ? send(event) : queued.push(event)));
    // Os alertas de atenção (`attention:*`) saem pelo mesmo socket; o estado inicial vem por GET /api/attention.
    const unsubscribeAttention = options.attention?.subscribe((event) => (ready ? send(event) : queued.push(event)));
    void cyno
      .snapshot()
      .then((snapshot) => {
        send({ type: "cyno:snapshot", ...snapshot });
        ready = true;
        for (const event of queued.splice(0)) send(event);
      })
      .catch((error: unknown) => {
        app.log.error({ err: error }, "não foi possível montar o snapshot do Cyno");
        socket.close(1011, "erro ao carregar o Cyno");
      });

    let alive = true;
    socket.on("pong", () => {
      alive = true;
    });
    const heartbeat = setInterval(() => {
      if (!alive) {
        socket.terminate();
        return;
      }
      alive = false;
      socket.ping();
      // O aviso de vida em texto: é o que a página consegue ver (o ping de protocolo fica escondido dela).
      if (socket.readyState === socket.OPEN) socket.send(WS_HEARTBEAT_WIRE);
    }, options.heartbeatMs);
    heartbeat.unref();
    socket.on("close", () => {
      clearInterval(heartbeat);
      unsubscribe();
      unsubscribeAttention?.();
    });
    socket.on("error", (error) => app.log.debug({ err: error }, "erro no WebSocket do Cyno"));
  });
}

const idOf = (params: unknown): string => String((params as { id?: unknown }).id ?? "");

function jointOf(cyno: CynoService, id: string): JointView {
  const joint = cyno.jointViews().find((candidate) => candidate.id === id.trim().toUpperCase());
  if (!joint) throw new HttpError(404, "Projeto conjunto não encontrado");
  return joint;
}

function cardOf(cyno: CynoService, workspace: string): Card {
  const card = cyno.cards.card(workspace);
  if (!card) throw new HttpError(404, "Workspace não encontrado");
  return card;
}
