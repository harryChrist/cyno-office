import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { copyFile, mkdir, readFile, rm } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { cleanFolderName, type MediaItem,
  CYNO_PREVIEW_PAGE,
  type AgentLogEntry,
  conversationLogId,
  CYNO_AGENT_ID,
  CYNO_IDLE_MINUTES,
  CYNO_NAME,
  CYNO_PLATFORM_ID,
  CYNO_USAGE_LABEL,
  cynoChoiceOf,
  cynoSettingsSchema,
  describeModelChoice,
  expandAvulsas,
  engineBlockLabel,
  MAESTRO_AVATAR,
  type Agent,
  type AgentLogBody,
  type AskRecord,
  type AgentEngine,
  type Card,
  type PlatformReport,
  type JointProject,
  type JointView,
  type WaitingItem,
  type Workspace,
  type AgentUsageResponse,
  type AgentUsageTally,
  type CynoAttachment, type CynoConversationFile,
  type CynoConversationPreview,
  type CynoHistoryResponse,
  type CynoConversationView,
  type CynoServerEvent,
  type CynoSettings,
  type CynoSettingsResponse,
  type UpdateCynoSettingsBody,
  type CynoSnapshot,
  type SentRequestView,
  type CynoState,
  type CynoStatus,
  type EngineBlock,
  type EngineInfo,
  type ModelChoice,
  type OfficeState,
  type ServerEvent,
} from "@cyno/shared";
import type { FastifyBaseLogger } from "fastify";
import { terminalLogBridge } from "../../engines/terminals/log-bridge";
import type { ConversationHooks } from "../../engines/terminals/conversation-session";
import { TerminalManager, type TerminalsConfig } from "../../engines/terminals/manager";
import type { TerminalAgent, TerminalEvent } from "../../engines/terminals/types";
import type { EngineAvailability } from "../../engines/usage/availability";
import type { SubscriptionUsageTracker } from "../../engines/usage/subscription-usage";
import { UsageHistory } from "../../engines/usage/usage-history";
import { runnerLogHooks } from "../../workspace/agent-log/hooks";
import { AgentLogService } from "../../workspace/agent-log/service";
import { agendaTools } from "../../mcp/agenda-tools";
import { cynoMuralTools } from "../../mcp/mural-tools";
import type { MuralService } from "../mural/mural-service";
import { platformTools } from "../../mcp/cyno/platform-tools";
import type { AgendaService } from "../agenda/agenda-service";
import { usageReport } from "../../mcp/usage-report";
import type { McpTool } from "../../mcp/protocol";
import type { McpTokens } from "../../mcp/tokens";
import { writeJsonAtomic } from "../../store/atomic-write";
import { platformPaths, type PlatformPaths } from "../../store/paths";
import { WriteQueue } from "../../store/write-queue";
import { dayKeyOf, zonedParts } from "../../engines/usage/usage-time";
import { attachmentTools } from "../../mcp/cyno/attachment-tools";
import { guideTools } from "../../mcp/cyno/guide-tools";
import { settingsTools, type PlatformSettingsPort } from "../../mcp/cyno/settings-tools";
import type { FactsMap } from "../cards/compact";
import { errorMessage } from "../../util/text";
import { HttpError } from "../http/errors";
import type { ModelDefaultsStore } from "../models/defaults-store";
import type { WorkspaceManager } from "../workspaces/manager";
import type { WorkspaceRuntime } from "../../workspace/runtime";
import type { SummaryWrite } from "../../workspace/card/summary-store";
import { CardIndex, pendingWithAgents, type CardSource } from "../cards/card-index";
import { platformTodayOf } from "../today/platform-today";
import { platformDayStatsOf } from "../day-stats/platform-day-stats";
import { dayOrError } from "../../mcp/day-stats-tools";
import { metricsText } from "../../mcp/metrics-tools";
import { reportText, type ReportInput } from "../../mcp/report-tools";
import { renderPlatformReportMarkdown, renderPlatformReportText, type PlatformReports } from "../reports/platform-reports";
import { renderDayStats, renderPlatformDayStats } from "../../workspace/day-stats/text";
import { renderPlatformToday, renderToday } from "../../workspace/today/today-text";
import { activity } from "../../workspace/activity/log";
import { cynoStructureTools } from "../../mcp/cyno/structure-tools";
import { maestroToolBridge, scopedGetTeam, scopedStructureTools } from "../../mcp/cyno/scoped";
import type { ToolFiles } from "../../mcp/protocol";
import { isPathInside } from "../os";
import { showInFileManager, type Revealer } from "../system/reveal";
import { attachmentNote, CynoAttachments } from "./attachments";
import { mimeOfFileName } from "../../workspace/media/sniff";
import { MediaService } from "../../workspace/media/media-service";
import { readMediaFile } from "../../store/files";
import { CynoStructure } from "./cyno-structure";
import { CynoConversations, type StoredConversation } from "./cyno-conversations";
import { CynoLanes, laneAgentId, type Lane } from "./cyno-lanes";
import { CynoLive } from "./cyno-live";
import { createdFiles, writtenPath } from "./created-files";
import { CYNO_ACCESS, cynoPrompt } from "./cyno-prompt";
import { CynoRequests } from "./cyno-requests";
import { JointCoordinator } from "./joint-coordinator";
import { jointTools } from "../../mcp/cyno/joint-tools";

/** Etiqueta das mensagens de conversa do dono (a mesma do Maestro: o histórico de gastos conta como "chat"). */
const CHAT_TAG_PREFIX = "chat:";
/** Etiqueta das mensagens de pergunta de um Maestro (`ask:A-0001`). */
const ASK_TAG_PREFIX = "ask:";
/** Arquivo (na pasta do Cyno) que lembra o pedido de "Nova conversa" até a próxima mensagem sair (sobrevive a um reinício). */
const NEW_CONVERSATION_FLAG = "nova-conversa.json";
/** Arquivo (na pasta do Cyno) com a lista de conversas e a sessão da CLI de cada uma. */
const CONVERSATIONS_FILE = "conversas.json";
/**
 * Quantas entradas do log o snapshot entrega (as mais recentes): o chat abre só com elas, ancorado embaixo, e as anteriores
 * vêm por `history()` quando a pessoa rola para cima.
 */
const SNAPSHOT_ENTRIES = 120;
/** A pré-visualização de uma conversa no painel: quantas falas na primeira página e quanto de cada uma. */
const PREVIEW_MESSAGES = CYNO_PREVIEW_PAGE;
const PREVIEW_CHARS = 400;
/** Quantas falas com anexo a lista "Arquivos" de uma conversa alcança. */
const FILES_ENTRIES_MAX = 1000;

export type CynoServiceDeps = {
  /** DATA_DIR (o Cyno vive em `data/platform/`). */
  dataDir: string;
  tokens: McpTokens;
  terminals: TerminalsConfig;
  usage?: SubscriptionUsageTracker;
  availability?: EngineAvailability;
  engines?: () => Promise<EngineInfo[]>;
  modelDefaults: ModelDefaultsStore;
  workspaces: Pick<WorkspaceManager, "list" | "find" | "listHub" | "create" | "remove" | "update" | "rename" | "models">;
  /** Modo simulado ligado (só testes): libera o motor "mock" nas ferramentas de estrutura. */
  simulated?: boolean;
  /** Variáveis de ambiente do `run_host_command` (testes); ausente = as do processo, já sem chaves de API. */
  hostEnv?: NodeJS.ProcessEnv;
  /** As ações perigosas do Cyno pedem OK num cartão? Padrão: sim (ver `CynoStructureHost.requireApproval`). */
  requireApproval?: boolean;
  /** "Sua agenda": as ferramentas `agenda_*` do Cyno e os eventos ao vivo dela pelo websocket do Cyno. */
  agenda?: AgendaService;
  /** O mural da plataforma: as ferramentas `mural_*` do Cyno, os avisos passivos e os eventos ao vivo. */
  mural?: MuralService;
  /** `get_away_summary`: o resumo do "enquanto você estava fora" em texto (mesma conta do cartão). */
  awayText?: () => Promise<string>;
  /** A semana da plataforma (`get_report` com `scope: "platform"`); ausente = só os relatórios de cada workspace. */
  platformReports?: Pick<PlatformReports, "ensure">;
  /** Ociosidade em ms antes de dormir (testes e `CYNO_IDLE_MS`); ausente = `settings.idleMinutes`. */
  idleMs?: number;
  /** Debounce do recálculo das fichas em ms (testes); ausente = 2 s. */
  cardDebounceMs?: number;
  /** Mostra a cópia salva (testes passam um falso); ausente = o gerenciador de arquivos do computador. */
  reveal?: Revealer;
  /** Onde "salvar uma cópia" grava (testes); ausente = a pasta Downloads do usuário. */
  downloadsDir?: string;
  log: FastifyBaseLogger;
  now: () => Date;
};

/**
 * O Cyno, o agente da plataforma: uma CLI (headless) sem workspace, na pasta `data/platform/cyno/`,
 * montada com as mesmas peças do Maestro (`TerminalManager`, `ConversationSession`), com servidor MCP
 * (escopo "platform"), chat e gastos próprios.
 *
 * - NUNCA sobe no boot: a primeira mensagem do dono acorda; ocioso por `idleMinutes` o processo para
 *   (a conversa continua em `session.json`) e a próxima mensagem retoma a MESMA conversa.
 * - Cada conversa nova tem o próprio processo (veja `CynoLanes`): várias trabalham ao mesmo tempo, e o que
 *   uma pediu volta para ela.
 * - NUNCA limpa nem renova a conversa sozinho: só o botão "Nova conversa" (`newConversation`).
 * - O que ele faz (ferramentas, narração, resposta) vai para o log da conversa do dia (formato do log
 *   dos agentes, `logs/conversa-cyno-AAAAMMDD.jsonl`) e ao vivo para o websocket `/api/cyno/ws`.
 * - Sem Bash embutido, sem subagentes, config isolada (nunca herda `~/.claude` nem `~/.gemini`).
 */
export class CynoService {
  readonly paths: PlatformPaths;
  /** Histórico de gastos do Cyno (a página Gastos soma isto como "Cyno · plataforma"). */
  readonly usageHistory: UsageHistory;
  private readonly queue = new WriteQueue();
  private readonly agentLog: AgentLogService;
  private readonly terminals: TerminalManager;
  /** O que está saindo agora no terminal de cada conversa (só tela). */
  private readonly live = new CynoLive((conversationId, blocks) => {
    if (conversationId === this.conversations.active().id) this.emit({ type: "cyno:live", blocks });
  });
  /** A biblioteca do Cyno: onde moram as entregas dele (a pasta de trabalho é só rascunho). */
  readonly library: MediaService;
  /** Os arquivos anexados no chat. */
  readonly attachments: CynoAttachments;
  /** Um processo por conversa. */
  private lanes!: CynoLanes;
  /** A conversa de onde veio a chamada de ferramenta em andamento. */
  private readonly origin = new AsyncLocalStorage<string>();
  private lastWorking = "";
  /** As fichas dos workspaces (por código, sem IA): o digest, o delta e a página inicial. */
  readonly cards: CardIndex;
  /** Pedidos enviados aos Maestros, perguntas dos Maestros (`ask_cyno`) e os avisos passivos. */
  private requests!: CynoRequests;
  /** As conversas do Cyno: qual está aberta e a sessão da CLI de cada uma. */
  private conversations!: CynoConversations;
  /** Projetos que envolvem mais de um workspace: uma parte em cada um, liberadas por código. */
  private joints!: JointCoordinator;
  /** Montar e mudar workspaces: propostas, ações perigosas em duas fases e `run_host_command`. */
  private structure!: CynoStructure;
  private offCards: (() => void) | undefined;
  private offAgenda: (() => void) | undefined;
  private offMural: (() => void) | undefined;
  private readonly listeners = new Set<(event: CynoServerEvent) => void>();
  private readonly log: FastifyBaseLogger;
  private closed = false;
  private offAvailability: (() => void) | undefined;
  private lastStatus = "";
  /** A configuração viva do terminal (o manager lê `idleMs` a cada subida: mudar aqui vale na próxima). */
  private readonly terminalConfig: TerminalsConfig;
  private digestTimer: NodeJS.Timeout | undefined;
  private sweepTimer: NodeJS.Timeout | undefined;
  /** As configurações gerais; ligadas depois, porque parte delas só existe depois que o Cyno abre. */
  private platformSettings: PlatformSettingsPort | undefined;
  private lastDigestKey = "";

  private constructor(
    private readonly deps: CynoServiceDeps,
    private settings: CynoSettings, libraryItems: MediaItem[]) {
    this.log = deps.log.child({ cyno: true });
    this.paths = platformPaths(deps.dataDir);
    const libraryDir = path.join(this.paths.cynoDir, "library");
    // A tela dessa biblioteca ainda não existe: quem mostra os arquivos dela é o chat, por isso nada é publicado.
    this.library = new MediaService(libraryItems, { dir: libraryDir, file: path.join(libraryDir, "media.json"), filesDir: path.join(libraryDir, "files"), queue: this.queue, publish: () => undefined, log: this.log, now: deps.now });
    this.attachments = new CynoAttachments(path.join(this.paths.cynoDir, "uploads"), async () => [this.paths.cynoDir, ...(this.conversations?.all() ?? []).filter((item) => item.own).map((item) => this.folderOf(item.logAgentId))], this.library);
    this.terminalConfig = { ...deps.terminals, idleMs: deps.idleMs ?? settings.idleMinutes * 60_000, maestroPty: undefined };
    this.agentLog = new AgentLogService({
      paths: { logsDir: this.paths.logsDir, taskLogFile: (logId) => this.paths.logFile(logId) },
      queue: this.queue,
      publish: (event) => this.onLogEvent(event),
      tasks: () => [],
      log: this.log,
      now: deps.now,
    });
    this.usageHistory = new UsageHistory({
      dir: this.paths.usageDir,
      queue: this.queue,
      agents: () => this.office().agents.map((agent) => ({ ...agent, name: CYNO_USAGE_LABEL })),
      tasks: () => [],
      log: this.log,
      now: deps.now,
    });
    this.terminals = new TerminalManager({
      workspaceId: CYNO_PLATFORM_ID,
      workspaceName: () => "plataforma",
      paths: { agentDir: (agentId) => this.folderOf(agentId) },
      state: { read: () => this.office() },
      publish: (event) => this.onTerminalPublish(event),
      tokens: deps.tokens,
      ...(deps.usage ? { usage: deps.usage } : {}),
      access: () => CYNO_ACCESS,
      promptFor: (agent) => cynoPrompt(agent),
      subagents: false,
      live: true,
      scope: "platform",
      onTerminalEvent: (agentId, provider, event) => this.usageHistory.observe(agentId, provider, event),
      // Ocioso por tanto tempo = o processo para; a próxima mensagem retoma a conversa.
      config: this.terminalConfig,
      log: this.log,
      now: deps.now,
    });
    this.cards = new CardIndex({
      sources: () => this.sources(),
      subscribeList: (listener) => deps.workspaces.listHub.subscribe((event) => (event.type === "workspaces:list" ? listener() : undefined)),
      now: deps.now,
      ...(deps.cardDebounceMs !== undefined ? { debounceMs: deps.cardDebounceMs } : {}),
      // O cursor do delta vai para o disco: depois de um reinício, a próxima mensagem leva o que mudou na queda.
      onSeen: (seen) => void this.queue.enqueue(() => writeJsonAtomic(this.paths.cardsSeenFile, seen)).catch((error: unknown) => this.log.error({ err: error }, "falha ao gravar o cursor das fichas")),
    });
    this.offCards = this.cards.subscribe((workspaces) => this.emit({ type: "cyno:cards", workspaces }));
    this.offAgenda = deps.agenda?.subscribe((event) => this.emit(event));
    this.offMural = deps.mural?.subscribe(() => this.emit({ type: "mural:changed" }));
  }

  /** Abre o serviço: lê as configurações e o pedido de "Nova conversa" que ficou pendente. Não sobe nenhum processo. */
  static async open(deps: CynoServiceDeps): Promise<CynoService> {
    const paths = platformPaths(deps.dataDir);
    let settings = cynoSettingsSchema.parse({});
    try {
      const parsed = cynoSettingsSchema.safeParse(JSON.parse(await readFile(paths.settingsFile, "utf8")));
      if (parsed.success) settings = parsed.data;
    } catch {
      // Sem arquivo (ou quebrado): os padrões.
    }
    const library = await readMediaFile(path.join(paths.cynoDir, "library", "media.json"));
    const service = new CynoService(deps, settings, library);
    service.conversations = await CynoConversations.open({ file: path.join(paths.cynoDir, CONVERSATIONS_FILE), queue: service.queue, now: deps.now, legacy: await legacySession(paths.cynoDir) });
    service.lanes = new CynoLanes({
      terminals: service.terminals,
      conversations: service.conversations,
      hooks: (lane) => service.hooks(lane),
      onUndelivered: (conversationId, error) => service.chat({ kind: "status", status: "failed", message: `A mensagem não chegou ao Cyno: ${errorMessage(error)}` }, conversationId),
    });
    try {
      const seen = JSON.parse(await readFile(paths.cardsSeenFile, "utf8")) as unknown;
      if (seen && typeof seen === "object" && !Array.isArray(seen)) service.cards.restoreSeen(seen as FactsMap);
    } catch {
      // Sem cursor gravado: o primeiro delta só marca o ponto de partida.
    }
    service.requests = await CynoRequests.open(
      {
        workspaces: deps.workspaces,
        now: deps.now,
        log: service.log,
        chat: (body, conversation) => service.chat(body, conversation),
        current: () => service.currentConversation().id,
        emit: (event) => service.emit(event),
        wake: (tag, build, conversation) => service.wakeFor(tag, build, conversation),
        // Os pedidos foram recalculados: os projetos conjuntos conferem as partes (por código, ninguém acorda).
        onChange: () => service.joints?.refresh(),
      },
      { requests: paths.requestsFile, asks: paths.asksFile },
      service.queue,
    );
    service.joints = await JointCoordinator.open({
      workspaces: deps.workspaces,
      requests: service.requests,
      dir: paths.jointDir,
      queue: service.queue,
      now: deps.now,
      log: service.log,
      chat: (body, conversation) => service.chat(body, conversation),
      current: () => service.currentConversation().id,
      emit: (event) => service.emit(event),
    });
    // Conjuntos que ficaram a meio caminho (reinício): confere já o que mudou enquanto o servidor estava fora.
    service.joints.refresh();
    service.structure = await CynoStructure.open(
      {
        workspaces: deps.workspaces,
        engines: async () => (await deps.engines?.()) ?? [],
        simulated: deps.simulated === true,
        paths,
        now: deps.now,
        log: service.log,
        ...(deps.hostEnv ? { env: deps.hostEnv } : {}),
        ...(deps.requireApproval !== undefined ? { requireApproval: deps.requireApproval } : {}),
        chat: (body) => service.chat(body),
        emit: (event) => service.emit(event),
        wake: (tag, build) => service.wakeFor(tag, build),
        record: (input) => activity(input),
      },
      service.queue,
    );
    if (await service.pendingNewConversation()) {
      // "Nova conversa" que ficou pendente na versão anterior: vira uma conversa própria.
      service.conversations.startNew();
      await rm(service.flagFile(), { force: true }).catch(() => undefined);
    }
    service.startDigestTimer();
    service.sweepAttachments();
    // Cota que voltou (ou "Tentar agora"): as mensagens que esperavam seguem.
    service.offAvailability = deps.availability?.onChange(() => {
      for (const lane of service.lanes.all()) lane.session.flushHeld();
      service.emitStatus();
    });
    return service;
  }

  // ---------- Estado ----------

  /** Escolha de motor/modelo/esforço atual (dos modelos padrão globais). */
  choice(): ModelChoice {
    return cynoChoiceOf(this.deps.modelDefaults.get());
  }

  state(): CynoState {
    const conversation = this.conversations.active();
    const terminals = this.terminals.snapshot();
    const info = terminals[laneAgentId(conversation)];
    const here = this.lanes.holds(conversation);
    const status = here ? statusOf(info?.status) : "sleeping";
    const block = this.blockOf(laneAgentId(conversation));
    const lane = here ? this.lanes.of(conversation) : undefined;
    return {
      status,
      choice: this.choice(),
      everStarted: Object.values(terminals).some((item) => item.everStarted === true) || this.conversations.all().some((item) => item.sessionId !== undefined),
      newConversation: (conversation.title === "" && this.conversations.all().length > 1) || lane?.session.newConversationDue === true,
      idleMinutes: Math.max(1, Math.round((this.deps.idleMs ?? this.settings.idleMinutes * 60_000) / 60_000)) || CYNO_IDLE_MINUTES,
      ...(block ? { block } : {}),
      ...(here && info?.error && status === "sleeping" ? { error: info.error } : {}),
      updatedAt: this.deps.now().toISOString(),
    };
  }

  async snapshot(): Promise<CynoSnapshot> {
    const active = this.conversations.active();
    const entries = await this.agentLog.recentForAgent(active.logAgentId, SNAPSHOT_ENTRIES);
    const live = this.live.blocks(active.id);
    return { state: this.state(), entries, ...(live.length > 0 ? { live } : {}) };
  }

  /** Uma página do que veio antes da entrada `before` na conversa aberta (o chat rolou para cima). */
  async history(before: string, limit: number): Promise<CynoHistoryResponse> {
    return this.agentLog.olderForAgent(this.conversations.active().logAgentId, before, limit);
  }

  /** A lista de conversas (a aberta marcada), das mais recentes para as mais antigas. */
  conversationViews(): CynoConversationView[] {
    return this.conversations.views().map((view) => {
      const conversation = this.conversations.get(view.id);
      return conversation && this.lanes.working(conversation) ? { ...view, working: true } : view;
    });
  }

  /**
   * As falas de uma conversa, sem abri-la (a pré-visualização do painel): as mais recentes e, com `before`, a página que veio
   * antes dessa fala (o painel rolou para cima). Só as falas (`chat`), sem as ferramentas no meio.
   */
  async conversationPreview(id: string, options: { before?: string; limit?: number } = {}): Promise<CynoConversationPreview> {
    const target = this.conversations.get(id);
    if (!target) throw new HttpError(404, "Conversa não encontrada");
    const isSpeech = (entry: AgentLogEntry) => entry.kind === "chat" && entry.thread === undefined;
    // Sem `before`: "depois de qualquer id" (os ids são base 36 minúsculo, então "~" vem depois de todos).
    const page = await this.agentLog.olderForAgent(target.logAgentId, options.before ?? "~", options.limit ?? PREVIEW_MESSAGES, isSpeech);
    const messages = page.entries.flatMap((entry) =>
      entry.kind === "chat" ? [{ id: entry.id, from: entry.from, text: previewOf(entry.text, entry.attachments), at: entry.at }] : [],
    );
    return { id, messages, hasMore: page.hasMore };
  }

  /** Os arquivos enviados numa conversa, dos mais novos para os mais antigos (os apagados vêm marcados). */
  async conversationFiles(id: string): Promise<CynoConversationFile[]> {
    const target = this.conversations.get(id);
    if (!target) throw new HttpError(404, "Conversa não encontrada");
    const page = await this.agentLog.olderForAgent(target.logAgentId, "~", FILES_ENTRIES_MAX, (entry) => entry.kind === "chat" && (entry.attachments?.length ?? 0) > 0);
    const files = page.entries.flatMap((entry) => (entry.kind === "chat" ? (entry.attachments ?? []).map((file) => ({ ...file, at: entry.at })) : []));
    const marked = await Promise.all(files.map(async (file) => ((await this.attachments.isDeleted(file.id)) ? { ...file, deleted: true } : file)));
    // O mesmo arquivo pode ter voltado em mais de uma resposta: na lista aparece uma vez, a mais recente.
    return marked.reverse().filter((file, index, all) => all.findIndex((other) => other.id === file.id) === index);
  }

  /** Salva uma cópia, com o nome de verdade, nos Downloads deste computador e a mostra selecionada. */
  async saveAttachmentCopy(id: string): Promise<string> {
    const found = await this.attachments.find(id);
    if (!found) throw new HttpError(404, "Anexo não encontrado");
    const folder = this.deps.downloadsDir ?? path.join(homedir(), "Downloads");
    await mkdir(folder, { recursive: true });
    const { name: stem, ext } = path.parse(found.meta.name);
    for (let attempt = 1; ; attempt += 1) {
      const target = path.join(folder, attempt === 1 ? found.meta.name : `${stem} (${attempt})${ext}`);
      try {
        await copyFile(found.file, target, constants.COPYFILE_EXCL);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "EEXIST" && attempt < 1000) continue;
        throw new HttpError(500, "Não deu para salvar a cópia nos Downloads");
      }
      // A cópia já está salva: se o gerenciador de arquivos não abrir, o nome ainda volta para a tela.
      await (this.deps.reveal ?? showInFileManager)({ path: target, kind: "file" }).catch((error: unknown) => this.log.warn({ err: error }, "não foi possível mostrar a cópia salva"));
      return path.basename(target);
    }
  }

  /** Arquivos que entraram na caixa e nunca foram enviados saem do disco depois de um dia. */
  private sweepAttachments(): void {
    void this.attachments.sweepUnsent(this.deps.now().getTime()).catch((error: unknown) => this.log.warn({ err: error }, "não foi possível limpar os anexos não enviados"));
  }

  /** Renomeia uma conversa da lista. */
  renameConversation(id: string, title: string): CynoConversationView[] {
    if (!this.conversations.get(id)) throw new HttpError(404, "Conversa não encontrada");
    if (!this.conversations.rename(id, title)) throw new HttpError(409, "Esta conversa ainda está vazia: fale nela antes de dar um nome");
    this.emitConversations();
    return this.conversationViews();
  }

  /** Tira uma conversa da lista (a aberta não: abra outra antes). O que a CLI guardou continua no disco dela. */
  deleteConversation(id: string): CynoConversationView[] {
    const target = this.conversations.get(id);
    if (!target) throw new HttpError(404, "Conversa não encontrada");
    if (this.lanes.working(target)) throw new HttpError(409, "Esta conversa está trabalhando: espere ela terminar para tirá-la da lista");
    if (!this.conversations.remove(id)) throw new HttpError(409, "Esta é a conversa aberta: abra outra antes de tirá-la da lista");
    this.dropOrphanLanes();
    this.emitConversations();
    return this.conversationViews();
  }

  /** Para os processos próprios de conversas que não estão mais na lista. */
  private dropOrphanLanes(): void {
    const alive = new Set(this.conversations.all().map((conversation) => laneAgentId(conversation)));
    for (const lane of this.lanes.all()) if (!alive.has(lane.agentId)) void this.lanes.remove(lane.agentId);
  }

  private emitConversations(): void {
    this.emit({ type: "cyno:conversations", conversations: this.conversationViews() });
  }

  /** Trocou de conversa: todas as telas trocam o chat (e o estado) de uma vez. */
  private async emitSwitched(): Promise<CynoSnapshot> {
    const snapshot = await this.snapshot();
    this.emit({ type: "cyno:snapshot", replace: true, ...snapshot });
    this.emitConversations();
    return snapshot;
  }

  /** Eventos ao vivo (o websocket assina; o snapshot vem à parte). */
  subscribe(listener: (event: CynoServerEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  // ---------- Configurações do Cyno ----------

  /** Configurações atuais e os padrões (a tela Configurações). */
  settingsView(): CynoSettingsResponse {
    return { settings: structuredClone(this.settings), defaults: cynoSettingsSchema.parse({}), idleFromEnv: this.deps.idleMs !== undefined };
  }

  /** Grava (só os campos presentes) e aplica: o sono vale na próxima subida, o resumo vale já. */
  async updateSettings(patch: UpdateCynoSettingsBody): Promise<CynoSettingsResponse> {
    const { digest, ...rest } = patch;
    const defined = (value: object) => Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined));
    const next = cynoSettingsSchema.parse({ ...this.settings, ...defined(rest), digest: { ...this.settings.digest, ...defined(digest ?? {}) } });
    this.settings = next;
    if (this.deps.idleMs === undefined) this.terminalConfig.idleMs = next.idleMinutes * 60_000;
    await this.queue.enqueue(() => writeJsonAtomic(this.paths.settingsFile, next));
    this.emitStatus();
    return this.settingsView();
  }

  private today(): string {
    return dayKeyOf(this.deps.now().getTime());
  }

  /**
   * Resumo opcional (desligado por padrão): na hora marcada (Brasília) o chat ganha uma entrada com o
   * digest das fichas, montada por código, sem acordar o Cyno nem gastar turno. Semanal = segundas.
   */
  private startDigestTimer(): void {
    this.digestTimer = setInterval(() => this.maybePostDigest(), 30_000);
    this.sweepTimer = setInterval(() => this.sweepAttachments(), 6 * 60 * 60_000);
    this.sweepTimer.unref();
    this.digestTimer.unref();
  }

  /** Posta o resumo se está na hora e ainda não saiu hoje (público para os testes). */
  maybePostDigest(): boolean {
    const { enabled, frequency, time } = this.settings.digest;
    if (!enabled || this.closed) return false;
    const parts = zonedParts(this.deps.now().getTime());
    const [hh, mm] = time.split(":").map(Number);
    if (parts.hour * 60 + parts.minute < hh! * 60 + mm!) return false;
    const weekday = new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay();
    if (frequency === "weekly" && weekday !== 1) return false;
    const key = this.today();
    if (this.lastDigestKey === key) return false;
    this.lastDigestKey = key;
    this.chat({ kind: "text", text: `Resumo ${frequency === "weekly" ? "da semana" : "do dia"}\n\n${this.cards.digest()}` });
    return true;
  }

  // ---------- Ações do dono ----------

  /**
   * O dono fala na conversa aberta: a fala entra no chat e a mensagem vai para o processo dela (acorda se
   * dorme). Devolve o id da mensagem. Sem terminal (motor simulado ou sem adaptador), 409.
   */
  async send(text: string, attachmentIds: readonly string[] = []): Promise<string> {
    const body = text.trim();
    if (!body && attachmentIds.length === 0) throw new HttpError(400, "A mensagem está vazia");
    if (this.closed) throw new HttpError(409, "O Cyno está desligando");
    const conversation = this.conversations.active();
    let lane: Lane;
    try {
      lane = await this.lanes.load(conversation);
      lane.session.terminal();
    } catch (error) {
      if (error instanceof HttpError && error.message.startsWith("Outra conversa")) throw error;
      throw new HttpError(409, `O Cyno não pode acordar com este motor: ${errorMessage(error)}`);
    }
    // Todos os anexos são conferidos antes de qualquer coisa entrar no chat.
    const found = await Promise.all(
      attachmentIds.map(async (attachmentId) => {
        const file = await this.attachments.find(attachmentId);
        if (!file) throw new HttpError(400, "Um dos anexos não foi encontrado: anexe de novo");
        return file;
      }),
    );
    const delivered = await Promise.all(found.map(async (file) => ({ meta: file.meta, path: await this.attachments.deliver(file, this.folderOf(lane.agentId)) })));
    await Promise.all(found.map((file) => this.attachments.markSent(file.meta.id)));
    const message = delivered.length > 0 ? [body, attachmentNote(delivered)].filter(Boolean).join("\n\n") : body;
    const id = randomUUID();
    this.requests.ownerSpoke();
    this.chat({ kind: "chat", from: "user", text: body, via: "painel", ...(found.length > 0 ? { attachments: found.map((file) => file.meta) } : {}) }, conversation.id);
    this.conversations.noteMessage(conversation.id, body || found[0]!.meta.name);
    // O texto sai só na hora de ir (depois do digest, se a conversa é nova): leva o que mudou nas fichas desde a última vez.
    this.lanes.push(lane, `${CHAT_TAG_PREFIX}${id}`, () => withCardChanges(message, [...this.cards.delta(), ...this.requests.takeNotices(conversation.id), ...this.structure.takeNotices(), ...(this.deps.mural?.takeNotices() ?? []), ...this.joints.takeNotices()]));
    this.emitConversations();
    this.emitStatus();
    return id;
  }

  /** Acorda uma conversa por outro motivo que a fala do dono (o retorno de um pedido, um Maestro que perguntou). Lança se ela não pode acordar. */
  private wakeFor(tag: string, build: () => string, conversationId?: string): void {
    if (this.closed) throw new Error("The Cyno is shutting down");
    this.lanes.wake(this.currentConversation(conversationId), tag, build);
    this.emitStatus();
  }

  /** A pasta de trabalho de um processo do Cyno. */
  private folderOf(agentId: string): string {
    return agentId === CYNO_AGENT_ID ? this.paths.cynoDir : path.join(this.paths.cynoDir, "conversas", agentId);
  }

  /** A conversa pedida; sem ela, a da chamada de ferramenta em andamento; sem isso, a aberta. */
  private currentConversation(id?: string): StoredConversation {
    return this.conversations.get(id ?? this.origin.getStore() ?? "") ?? this.conversations.active();
  }

  /** O que um workspace pede ao Cyno (`ask_cyno` do Maestro): grava a pergunta e acorda o Cyno com ela. */
  ask(workspaceId: string, input: { question: string; context?: string; requestId?: string }): string {
    return this.requests.ask(workspaceId, input);
  }

  /** Os pedidos de ajuda dos Maestros (`asks.json`), do mais antigo ao mais novo. */
  askList(): AskRecord[] {
    return structuredClone(this.requests.asks.list());
  }

  /** `GET /api/cyno/requests`: os pedidos enviados com o estado de cada um (por código). */
  requestViews(): SentRequestView[] {
    return this.requests.views_();
  }

  /**
   * Botão "Nova conversa": abre outra conversa vazia, com processo próprio (a atual fica na lista e, se estiver
   * trabalhando, continua). O processo só sobe na primeira mensagem.
   */
  async newConversation(): Promise<CynoState> {
    if (this.closed) throw new HttpError(409, "O Cyno está desligando");
    const { created } = this.conversations.startNew();
    if (created) {
      this.dropOrphanLanes();
      await this.emitSwitched();
    }
    this.emitStatus();
    return this.state();
  }

  /**
   * Abre uma conversa da lista: o chat dela volta do log, mesmo com outras trabalhando. A próxima mensagem retoma a
   * sessão da CLI dela (o Claude Code com `--resume`, o Antigravity com `--conversation`).
   */
  async openConversation(id: string): Promise<CynoSnapshot> {
    if (this.closed) throw new HttpError(409, "O Cyno está desligando");
    const target = this.conversations.get(id);
    if (!target) throw new HttpError(404, "Conversa não encontrada");
    if (target.id === this.conversations.active().id) return this.snapshot();
    // Conversa antiga com a raia compartilhada livre: já troca a sessão (se estiver ocupada, troca quando for falar).
    const lane = this.lanes.of(target);
    if (lane.conversationId !== target.id && !this.lanes.busy(lane)) {
      try {
        await this.lanes.load(target);
      } catch (error) {
        throw new HttpError(409, `Não deu para abrir a conversa: ${errorMessage(error)}`);
      }
    }
    this.conversations.activate(target.id);
    this.dropOrphanLanes();
    const snapshot = await this.emitSwitched();
    this.emitStatus();
    return snapshot;
  }

  /**
   * Troca o motor/modelo/esforço (vale nos modelos padrão globais). O processo vivo reinicia quando
   * estiver livre; trocar de motor abre uma conversa nova (cada CLI guarda a sua).
   */
  /** A conta em uso de um motor mudou: o terminal do Cyno reinicia quando estiver livre. */
  syncAccounts(): void {
    this.terminals.syncAll();
  }

  async setChoice(choice: ModelChoice): Promise<CynoState> {
    const before = this.choice();
    const defaults = this.deps.modelDefaults.get();
    await this.deps.modelDefaults.set({ ...defaults, cyno: structuredClone(choice) });
    for (const agent of this.office().agents) this.terminals.sync(agent);
    if (before.engine !== choice.engine) {
      this.chat({ kind: "status", status: "resumed", message: `Motor trocado para ${describeModelChoice(choice)}: cada CLI guarda a própria conversa, então o Cyno recomeça do zero neste motor` });
      for (const lane of this.lanes.all()) lane.session.forgetHistory();
    } else if (before.model !== choice.model || before.effort !== choice.effort) {
      this.chat({ kind: "status", status: "resumed", message: `Modelo trocado para ${describeModelChoice(choice)}: vale na próxima vez que ele acordar` });
    }
    this.emitStatus();
    return this.state();
  }

  // ---------- MCP ----------

  /** Ferramentas do Cyno (token de escopo "platform"). */
  tools(agentId?: string): McpTool[] {
    const list = this.allTools();
    const conversation = agentId === undefined ? undefined : this.conversationOfAgent(agentId);
    if (!conversation) return list;
    // Cada chamada sabe de que conversa veio: o cartão, o pedido e o retorno ficam nela.
    return list.map((tool) => ({ ...tool, call: (args: unknown) => this.origin.run(conversation, () => tool.call(args)) }));
  }

  private conversationOfAgent(agentId: string): string | undefined {
    if (agentId === CYNO_AGENT_ID) return this.lanes.all().find((lane) => lane.agentId === CYNO_AGENT_ID)?.conversationId;
    return this.conversations.all().find((conversation) => conversation.own && conversation.logAgentId === agentId)?.id;
  }

  private allTools(): McpTool[] {
    const agenda = this.deps.agenda ? agendaTools({ agenda: this.deps.agenda, actor: { kind: "cyno" }, now: this.deps.now, workspaceName: (id) => this.deps.workspaces.list().find((workspace) => workspace.id === id)?.name }) : [];
    const mural = this.deps.mural ? cynoMuralTools({ mural: this.deps.mural, workspaces: () => this.deps.workspaces.list().map((workspace) => ({ id: workspace.id, name: workspace.name })), workspaceName: (id) => this.deps.workspaces.list().find((workspace) => workspace.id === id)?.name }) : [];
    return [...this.platformToolList(), ...agenda, ...mural, ...this.jointToolList(), ...this.structureToolList(), ...this.settingsToolList(), ...guideTools(), ...attachmentTools({ attachments: this.attachments, workspaces: this.deps.workspaces })];
  }

  /** Liga `get_settings` e `update_settings` às configurações gerais do servidor. */
  attachPlatformSettings(port: PlatformSettingsPort): void {
    this.platformSettings = port;
  }

  private settingsToolList(): McpTool[] {
    if (!this.platformSettings) return [];
    return settingsTools({
      platform: this.platformSettings,
      cyno: { get: () => this.settingsView(), update: (patch) => this.updateSettings(patch) },
      engines: async () => (await this.deps.engines?.()) ?? [],
      announce: (changes) => this.chat({ kind: "status", status: "resumed", message: `Cyno mudou nas configurações: ${changes.join(", ")}` }),
    });
  }

  /** Projetos conjuntos: criar (uma parte por workspace), ler o estado por código e cancelar. */
  private jointToolList(): McpTool[] {
    return jointTools({
      create: (input) => {
        const { joint, duplicate } = this.joints.create(input);
        return { id: joint.id, title: joint.title, duplicate, parts: joint.parts.map((part) => ({ ref: part.ref, workspace: part.workspace, title: part.title, started: part.status !== "esperando", dependsOn: part.dependsOn })) };
      },
      status: (id) => this.joints.statusText(id),
      cancel: async (id, reason) => {
        const joint = await this.cancelJoint(id, reason);
        return `Joint project ${joint.id} cancelled. Tell the owner in one sentence.`;
      },
    });
  }

  /** `GET /api/cyno/joints`: os projetos conjuntos com o estado de cada parte (por código). */
  jointViews(): JointView[] {
    return this.joints.views();
  }

  cancelJoint(id: string, reason: string): Promise<JointProject> {
    return this.joints.cancel(id, reason);
  }

  setJointPaused(id: string, paused: boolean): Promise<JointProject> {
    return this.joints.setPaused(id, paused);
  }

  retryJointPart(id: string, ref: string): Promise<JointProject> {
    return this.joints.retry(id, ref);
  }

  /** Estrutura: as do Maestro com `workspace`, as só do Cyno e as perigosas (que apenas registram o pedido de OK). */
  private structureToolList(): McpTool[] {
    const host = {
      workspaces: this.deps.workspaces,
      simulated: this.deps.simulated === true,
      openRequest: (workspaceId: string, input: { title: string; description: string }) => this.requests.openDirect(workspaceId, input),
      takeFiles: (files: ToolFiles) => this.takeToolFiles(files),
    };
    const scoped = scopedStructureTools(host);
    return [...scoped.tools, scoped.roomOptions, scopedGetTeam(host), ...maestroToolBridge(host), ...cynoStructureTools(this.structure.toolDeps())];
  }

  /**
   * O que uma ferramenta de workspace criou durante um turno do Cyno: a prévia é copiada para a pasta dele (o texto da
   * ferramenta cita o caminho relativo à pasta de quem olha) e a entrega vai junto da resposta, no chat.
   */
  private async takeToolFiles(files: ToolFiles): Promise<void> {
    const conversation = this.currentConversation();
    const lane = this.lanes.all().find((candidate) => candidate.conversationId === conversation.id);
    if (!lane) return;
    for (const entry of files.delivered ?? []) lane.delivered?.set(entry.file, entry.name);
    const folder = this.folderOf(lane.agentId);
    for (const preview of files.previews ?? []) {
      const target = path.resolve(folder, preview.relative);
      if (!isPathInside(target, folder, { strict: true })) continue;
      try {
        await mkdir(path.dirname(target), { recursive: true });
        await copyFile(preview.file, target);
      } catch (error) {
        this.log.warn({ err: error }, "não foi possível copiar a prévia para a pasta do Cyno");
      }
    }
  }

  // ---------- Confirmações e propostas (rotas do dono) ----------

  confirmations() {
    return this.structure.listConfirmations();
  }

  approveConfirmation(id: string) {
    return this.structure.approve(id);
  }

  rejectConfirmation(id: string) {
    return this.structure.reject(id);
  }

  proposals() {
    return this.structure.listProposals();
  }

  approveProposal(id: string) {
    return this.structure.approveProposal(id);
  }

  rejectProposal(id: string) {
    return this.structure.rejectProposal(id);
  }

  private platformToolList(): McpTool[] {
    return platformTools({
      cards: () => this.cards.cards(),
      waiting: () => this.waiting(),
      setSummary: async (workspace, text) => (await this.writeSummary(workspace, text, "cyno")).stored,
      usageReport: () => this.usageText(),
      today: (workspace) => this.todayText(workspace),
      dayStats: (input) => this.dayStatsText(input),
      metrics: (input) => this.metricsTextOf(input),
      report: (input) => this.reportTextOf(input),
      ...(this.deps.awayText ? { away: this.deps.awayText } : {}),
      requests: this.requests.toolDeps(),
    });
  }

  /** O texto do `get_day_stats` (a plataforma somada ou um workspace); só leitura, calculado por código. */
  private async dayStatsText(input: { day?: string; workspace?: string }): Promise<string | undefined> {
    const checked = dayOrError(input.day, this.deps.now());
    if ("error" in checked) throw new Error(checked.error.text);
    if (input.workspace) {
      const runtime = this.deps.workspaces.find(input.workspace);
      if (!runtime) return undefined;
      const name = this.deps.workspaces.list().find((workspace) => workspace.id === input.workspace)?.name;
      return renderDayStats(await runtime.dayStats(checked.day), { workspace: input.workspace, ...(name ? { workspaceName: name } : {}) });
    }
    return renderPlatformDayStats(await platformDayStatsOf(this.deps.workspaces, checked.day));
  }

  /** O texto do `get_metrics`: um workspace (completo) ou todos (um bloco curto cada); só leitura, calculado por código. */
  private async metricsTextOf(input: Parameters<typeof metricsText>[1] & { workspace?: string }): Promise<string | undefined> {
    const { workspace, ...rest } = input;
    const now = this.deps.now();
    const nameOf = (id: string) => this.deps.workspaces.list().find((item) => item.id === id)?.name ?? id;
    if (workspace) {
      const runtime = this.deps.workspaces.find(workspace);
      return runtime ? metricsText((window) => runtime.metrics(window), rest, now, { workspaceName: nameOf(workspace) }) : undefined;
    }
    const blocks: string[] = [];
    for (const item of this.deps.workspaces.list()) {
      const runtime = this.deps.workspaces.find(item.id);
      if (runtime) blocks.push(await metricsText((window) => runtime.metrics(window), { group_by: "none", ...rest }, now, { workspaceName: item.name, defaultMetrics: ["throughput", "approval_wait", "blocked", "rejection"] }));
    }
    return blocks.join("\n\n");
  }

  /** O texto do `get_report`: o relatório congelado de um workspace, ou a semana da plataforma; só leitura (gera o que falta de um período fechado). */
  private async reportTextOf(input: ReportInput & { workspace?: string; scope: "workspace" | "platform" }): Promise<string | undefined> {
    if (input.scope === "platform") {
      if (!this.deps.platformReports) throw new Error("The platform report is not available here.");
      const report = await this.deps.platformReports.ensure(input.period);
      if (!report) throw new Error(`"${input.period}" is not a closed week yet (use "latest" or a week like "2026-W46").`);
      return input.format === "markdown" ? renderPlatformReportMarkdown(report) : renderPlatformReportText(report);
    }
    const runtime = input.workspace ? this.deps.workspaces.find(input.workspace) : undefined;
    if (!runtime) return undefined;
    return reportText((kind, period) => runtime.reports.ensure(kind, period, "mcp"), input, runtime.retro);
  }

  /** O texto do `get_today` (a plataforma ou um workspace); só leitura, calculado por código. */
  private todayText(workspace?: string): string | undefined {
    const now = this.deps.now();
    if (workspace) {
      const runtime = this.deps.workspaces.find(workspace);
      return runtime ? renderToday(runtime.today()) : undefined;
    }
    return renderPlatformToday(platformTodayOf(this.deps.workspaces, this.deps.agenda ?? { list: () => [] }, now));
  }

  // ---------- Fichas ----------

  /** Os workspaces como o índice das fichas os enxerga. */
  private sources(): CardSource[] {
    return this.deps.workspaces.list().flatMap((workspace) => {
      const runtime = this.deps.workspaces.find(workspace.id);
      return runtime ? [this.sourceOf(workspace, runtime)] : [];
    });
  }

  private sourceOf(workspace: Workspace, runtime: WorkspaceRuntime): CardSource {
    return {
      id: workspace.id,
      name: workspace.name,
      subscribe: (listener) => runtime.hub.subscribe((event) => listener(event)),
      onSummaryChange: (listener) => runtime.cardSummary.onChange(listener),
      read: () => ({
        summary: runtime.cardSummary.get(),
        office: runtime.store.snapshot(),
        terminals: runtime.terminals.snapshot(),
        access: runtime.access(),
        connectors: runtime.connectors.list(),
        routines: runtime.routines.list(),
        projects: expandAvulsas(runtime.plans.list()),
        forYou: runtime.forYou.list(),
        engineBlocked: (engine) => this.deps.availability?.block(engine as AgentEngine) !== undefined,
        usage: this.deps.usage?.snapshot() ?? [],
        turns5h: runtime.terminals.agentUsage.summary().agents.reduce((total, agent) => total + agent.turns, 0),
        // Os números da Gestão (bloco da página do Cyno): o mesmo `computeMetrics` da aba, em modo leve.
        metrics: runtime.metricsSnapshot([], { light: true }),
      }),
      usage: (fromMs) => runtime.usageSince(fromMs),
    };
  }

  /** A semana da plataforma (a guardada, ou montada agora se a semana já fechou); undefined = ainda não fechou ou o relatório da plataforma não existe aqui. */
  platformReport(period: string | undefined): Promise<PlatformReport | undefined> {
    return this.deps.platformReports?.ensure(period) ?? Promise.resolve(undefined);
  }

  /** `GET /api/cyno/cards`. */
  cardList(): Card[] {
    return this.cards.cards();
  }

  /** `GET /api/cyno/waiting`: o "Esperando você" de todos os workspaces, do mais antigo ao mais novo. */
  waiting(): WaitingItem[] {
    const items = this.cards.waiting((id) => {
      const runtime = this.deps.workspaces.find(id);
      if (!runtime) return [];
      const agents = runtime.store.snapshot().agents;
      return pendingWithAgents(runtime.forYou.list(), (agentId) => agents.find((agent) => agent.id === agentId)?.name);
    });
    // Projeto conjunto travado (uma parte falhou ou foi cancelada): o dono decide, então aparece aqui também.
    return [...items, ...this.joints.waitingItems()].sort((a, b) => a.at.localeCompare(b.at));
  }

  private summaryStore(workspace: string) {
    const runtime = this.deps.workspaces.find(workspace);
    if (!runtime) throw new HttpError(404, "Workspace não encontrado");
    return runtime.cardSummary;
  }

  /** Escreve a frase da ficha (o dono sempre; o Cyno vira sugestão sobre a frase do dono). */
  async writeSummary(workspace: string, text: string, by: "dono" | "cyno"): Promise<SummaryWrite> {
    try {
      return await this.summaryStore(workspace).write(text, by);
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw new HttpError(400, errorMessage(error));
    }
  }

  /** O dono descarta a sugestão de frase de uma IA. */
  dismissSummaryProposal(workspace: string): Promise<unknown> {
    return this.summaryStore(workspace).dismissProposal();
  }

  /** O texto do `get_usage`: cota por motor, e quem mais gastou (todos os workspaces e o próprio Cyno). */
  private async usageText(): Promise<string> {
    const names = new Map<string, string>();
    const agents: AgentUsageTally[] = [];
    let since = this.terminals.agentUsage.summary().since;
    const add = (summary: AgentUsageResponse, prefix: string, nameOf: (agentId: string) => string) => {
      if (summary.since < since) since = summary.since;
      for (const tally of summary.agents) {
        const id = `${prefix}${tally.agentId}`;
        names.set(id, nameOf(tally.agentId));
        agents.push({ ...tally, agentId: id });
      }
    };
    add(this.terminals.agentUsage.summary(), "", () => CYNO_USAGE_LABEL);
    for (const workspace of this.deps.workspaces.list()) {
      const runtime = this.deps.workspaces.find(workspace.id);
      if (!runtime) continue;
      const office = runtime.store.snapshot();
      add(runtime.terminals.agentUsage.summary(), `${workspace.id}/`, (agentId) => `${workspace.name} · ${office.agents.find((agent) => agent.id === agentId)?.name ?? agentId}`);
    }
    agents.sort((a, b) => b.inputTokens + b.outputTokens + b.cacheCreationTokens - (a.inputTokens + a.outputTokens + a.cacheCreationTokens) || b.turns - a.turns);
    return usageReport({
      usages: this.deps.usage?.snapshot() ?? [],
      engines: (await this.deps.engines?.()) ?? [],
      availability: this.deps.availability ? (engine) => this.deps.availability!.block(engine) : undefined,
      agentUsage: { since, agents },
      names,
      now: this.deps.now().getTime(),
    });
  }

  // ---------- Ciclo de vida ----------

  /** Desliga: para o processo (com calma), espera as gravações pendentes. */
  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.offAvailability?.();
    this.offCards?.();
    this.offAgenda?.();
    this.offMural?.();
    clearInterval(this.digestTimer);
    clearInterval(this.sweepTimer);
    this.live.close();
    this.cards.close();
    this.requests.close();
    this.joints.close();
    this.structure.close();
    this.lanes.close("Servidor desligando");
    await this.terminals.closeAll();
    await this.queue.idle();
    this.listeners.clear();
  }

  // ---------- Infra ----------

  /** O "agente" Cyno (sem workspace): o motor/modelo/esforço vêm dos modelos padrão; nunca terminal nem navegador. */
  private agent(id: string = CYNO_AGENT_ID): Agent {
    const choice = this.choice();
    return {
      id,
      teamId: id,
      name: CYNO_NAME,
      role: "Agente da plataforma",
      instructions: "",
      avatar: { ...MAESTRO_AVATAR },
      status: "idle",
      engine: choice.engine,
      ...(choice.model ? { model: choice.model } : {}),
      ...(choice.effort ? { effort: choice.effort } : {}),
      internet: true,
      browser: false,
      terminal: false,
    };
  }

  /** O escritório sintético do gerenciador de terminais: um agente por processo possível, sem salas (então nunca é PTY nem Maestro). */
  private office(): OfficeState {
    const own = this.conversations?.all().filter((conversation) => conversation.own) ?? [];
    return { rooms: [], teams: [], agents: [this.agent(), ...own.map((conversation) => this.agent(conversation.logAgentId))], tasks: [] };
  }

  /** Escreve no chat de uma conversa (cada uma tem o próprio "agente de log": arquivos `conversa-<id>-AAAAMMDD`). */
  private chat(body: AgentLogBody, conversationId?: string): void {
    const conversation = this.currentConversation(conversationId);
    this.agentLog.append({ taskId: conversationLogId(conversation.logAgentId, this.deps.now()), agentId: conversation.logAgentId }, body);
    const news = body.kind === "status" || body.kind === "text" || (body.kind === "chat" && body.from === "agent");
    if (news && this.conversations.markUnread(conversation.id)) this.emitConversations();
  }

  private emit(event: CynoServerEvent): void {
    for (const listener of [...this.listeners]) listener(event);
  }

  /** Publica o estado se mudou (a tela mostra dormindo/acordando/trabalhando ao vivo). */
  private emitStatus(): void {
    if (this.closed) return;
    // A lista mostra quem está trabalhando: sai de novo quando isso muda.
    const working = this.conversationViews().filter((view) => view.working).map((view) => view.id).join(",");
    if (working !== this.lastWorking) {
      this.lastWorking = working;
      this.emitConversations();
    }
    const state = this.state();
    const key = JSON.stringify({ ...state, updatedAt: undefined });
    if (key === this.lastStatus) return;
    this.lastStatus = key;
    this.emit({ type: "cyno:status", state });
  }

  private onLogEvent(event: ServerEvent): void {
    // Ao vivo só vai o chat da conversa aberta; o das outras fica no log delas.
    if (event.type === "agent:log" && event.entry.agentId === this.conversations.active().logAgentId) this.emit({ type: "cyno:log", entry: event.entry });
  }

  private onTerminalPublish(event: ServerEvent): void {
    if (event.type !== "agent:terminal" || !this.lanes) return;
    const lane = this.lanes.all().find((item) => item.agentId === event.terminal.agentId);
    if (lane && event.terminal.status === "stopped") this.lanes.settle(lane);
    this.emitStatus();
    void this.lanes.drain();
  }

  private onTerminalEvent(lane: Lane, terminal: TerminalAgent, event: TerminalEvent): void {
    if (this.closed) return;
    const conversation = this.currentConversation(lane.conversationId);
    this.live.apply(conversation.id, event);
    switch (event.type) {
      case "turn_start": {
        lane.bridge?.close("Turno encerrado");
        lane.written = new Set();
        lane.produced = new Set();
        lane.delivered = new Map();
        const logId = conversationLogId(conversation.logAgentId, this.deps.now());
        lane.bridge = terminalLogBridge(runnerLogHooks(this.agentLog, { taskId: logId, agentId: conversation.logAgentId, provider: terminal.provider }, () => !this.closed));
        this.emitStatus();
        return;
      }
      case "turn_end": {
        lane.bridge?.close("Turno encerrado");
        lane.bridge = undefined;
        this.lanes.settle(lane, event.tag);
        lane.session.trackSize(event.contextTokens);
        // A sessão da CLI fica gravada na conversa: é ela que "Conversas" retoma depois.
        const sessionId = terminal.sessionId();
        if (sessionId && event.ok) this.conversations.noteSession(conversation.id, sessionId, terminal.provider);
        const text = event.result.trim();
        // Turno de uma pergunta de Maestro (`ask_cyno`): a resposta vai ao Maestro e ao chat como linha discreta, sem balão.
        const tag = event.tag;
        if (tag?.startsWith(ASK_TAG_PREFIX)) this.origin.run(conversation.id, () => this.requests.settleAskTurn(tag.slice(ASK_TAG_PREFIX.length), event.ok, text));
        else if (event.ok && (lane.written?.size || lane.produced?.size || lane.delivered?.size)) void this.replyWithFiles(conversation.id, lane.agentId, text, lane.written ?? new Set(), lane.produced ?? new Set(), lane.delivered ?? new Map());
        else if (event.ok && text) this.chat({ kind: "chat", from: "agent", text }, conversation.id);
        else if (!event.ok) {
          const block = lane.session.blocked();
          const message = block ? `Cyno ${engineBlockLabel(block, this.deps.now().getTime())}: a resposta foi interrompida` : `O Cyno não respondeu: ${text.slice(0, 200) || "erro na CLI"}`;
          this.chat({ kind: "status", status: "failed", message }, conversation.id);
        }
        this.emitStatus();
        void this.lanes.drain();
        return;
      }
      case "dropped":
        // A mensagem não chegou (terminal parou ou desistiu de subir): a próxima confere a conversa de novo.
        this.lanes.settle(lane, event.tag);
        lane.session.forgetHistory();
        this.chat({ kind: "status", status: "failed", message: `A mensagem não chegou ao Cyno: ${event.reason}` }, conversation.id);
        this.emitStatus();
        return;
      case "produced":
        lane.produced?.add(event.path);
        return;
      default: {
        const file = event.type === "tool_use" && !event.thread ? writtenPath(event.name, event.input) : undefined;
        if (file) lane.written?.add(file);
        lane.bridge?.handle(event);
      }
    }
  }

  /** A resposta de um turno que escreveu arquivos: o que ficou na pasta de trabalho vai junto, para abrir no chat. */
  private async replyWithFiles(conversationId: string, agentId: string, text: string, written: ReadonlySet<string>, produced: ReadonlySet<string>, delivered: ReadonlyMap<string, string>): Promise<void> {
    const attachments: CynoAttachment[] = [];
    try {
      const title = this.conversations.get(conversationId)?.title ?? "";
      const folder = cleanFolderName(title) ?? undefined;
      for (const file of await createdFiles(written, this.folderOf(agentId))) attachments.push(await this.attachments.adopt(file, mimeOfFileName(file) ?? "", folder));
      // Imagens do gerador do motor: o nome sai sem o carimbo de tempo que ele põe.
      for (const [file, name] of delivered) attachments.push(await this.attachments.adopt(file, mimeOfFileName(file) ?? "", folder, { external: true, name }));
      for (const file of produced) attachments.push(await this.attachments.adopt(file, mimeOfFileName(file) ?? "", folder, { external: true, name: path.basename(file).replace(/_\d{10,}(?=\.\w+$)/, "") }));
    } catch (error) {
      this.log.warn({ err: error }, "não foi possível anexar os arquivos criados pelo Cyno");
    }
    if (this.closed || (!text && attachments.length === 0)) return;
    this.chat({ kind: "chat", from: "agent", text, ...(attachments.length > 0 ? { attachments } : {}) }, conversationId);
  }

  private blockOf(agentId: string): EngineBlock | undefined {
    const choice = this.choice();
    // Freebuff: quem já tem a hora aberta (o próprio Cyno) nunca espera por ela.
    return this.deps.availability?.block(choice.engine, choice.model, { agentId, workspaceId: CYNO_PLATFORM_ID });
  }

  /** Os ganchos da sessão de uma raia: o terminal dela, o aviso quando a cota acaba e a conversa nova com o digest. */
  private hooks(lane: Lane): ConversationHooks {
    return {
      label: "Cyno",
      sessionKeyPrefix: "cyno",
      log: this.log,
      isStopped: () => this.closed,
      locate: () => ({ id: lane.agentId, terminal: this.terminals.get(lane.agentId) }),
      onTerminalEvent: (_id, terminal, event) => this.onTerminalEvent(lane, terminal, event),
      blocked: (): EngineBlock | undefined => this.blockOf(lane.agentId),
      // Nunca renova sozinho: só o botão "Nova conversa".
      rotateTokens: () => 0,
      // O que abre uma conversa nova (a primeira de todas ou "Nova conversa"): o digest das fichas, por código.
      primer: async () => withOpenRequests(this.cards.digest(), this.requests.openLines()),
      framePrimer: (primer, message) => `${frameDigest(primer)}\n\n---\n\n${message}`,
      // "Nova conversa" começa do zero, só com o digest das fichas (nada da conversa antiga).
      seed: (_tag, primer) => (primer ? frameDigest(primer) : ""),
      onUnavailable: (tag, error) => {
        lane.pending.delete(tag);
        this.chat({ kind: "status", status: "failed", message: `O terminal do Cyno não está disponível: ${errorMessage(error)}` }, lane.conversationId);
      },
      onHold: (_tag, first, block) => {
        if (first) this.chat({ kind: "status", status: "waiting", message: `Cyno ${engineBlockLabel(block, this.deps.now().getTime())}: a mensagem espera` }, lane.conversationId);
        this.emitStatus();
      },
      onResume: () => {
        this.chat({ kind: "status", status: "resumed", message: "O motor do Cyno voltou: a mensagem seguiu" }, lane.conversationId);
        return true;
      },
    };
  }

  private flagFile(): string {
    return path.join(this.paths.cynoDir, NEW_CONVERSATION_FLAG);
  }

  private async pendingNewConversation(): Promise<boolean> {
    try {
      return (JSON.parse(await readFile(this.flagFile(), "utf8")) as { pending?: unknown }).pending === true;
    } catch {
      return false;
    }
  }


}

/** A sessão da CLI que o Cyno já tinha antes da lista de conversas (session.json), se ela já completou um turno. */
async function legacySession(cynoDir: string): Promise<{ sessionId?: string; provider?: string }> {
  try {
    const data = JSON.parse(await readFile(path.join(cynoDir, "session.json"), "utf8")) as { sessionId?: unknown; started?: unknown; provider?: unknown };
    if (data.started === true && typeof data.sessionId === "string" && data.sessionId) return { sessionId: data.sessionId, ...(typeof data.provider === "string" ? { provider: data.provider } : {}) };
  } catch {
    // Sem session.json: o Cyno nunca foi acordado.
  }
  return {};
}

function statusOf(status: string | undefined): CynoStatus {
  switch (status) {
    case "starting":
      return "waking";
    case "busy":
      return "working";
    case "idle":
      return "awake";
    default:
      return "sleeping";
  }
}

/** A fala na pré-visualização: o texto cortado; só com anexos, os nomes deles. */
function previewOf(text: string, attachments: { name: string }[] | undefined): string {
  const shown = text || (attachments ?? []).map((file) => file.name).join(", ");
  return shown.length > PREVIEW_CHARS ? `${shown.slice(0, PREVIEW_CHARS - 1).trimEnd()}…` : shown;
}

/** O cabeçalho do digest que abre uma conversa (montado por código; o Cyno detalha com `get_workspace_card`). */
function frameDigest(digest: string): string {
  return `[Platform context, built by code with no AI. The cards of the workspaces right now; for the full card use get_workspace_card.]\n${digest}`;
}

/** O digest das fichas com os pedidos que o Cyno enviou e ainda estão abertos (abre uma conversa nova). */
function withOpenRequests(digest: string, lines: string[]): string {
  return lines.length === 0 ? digest : `${digest}\n\n## Requests you sent that are still open\n${lines.join("\n")}`;
}

/** A mensagem do dono com o que mudou nas fichas desde a última vez (nada mudou, nada vai). */
export function withCardChanges(message: string, changes: string[]): string {
  return changes.length === 0 ? message : `${message}\n\n(Workspace changes since your last message, by code: ${changes.join(" | ")})`;
}
