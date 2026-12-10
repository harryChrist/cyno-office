import os from "node:os";
import path from "node:path";
import websocket from "@fastify/websocket";
import { BROWSER_COMPONENT_ID, ENGINE_LABELS, ENGINE_RETRY_PATH, WS_HEARTBEAT_MS, agentEngine, engineRetryBodySchema, INITIAL_MODEL_DEFAULTS, isActiveTaskStatus, isOneShotEngineId, openFreebuffSessions, PUSH_OWNER_PRESENT_MS, type EngineInfo, type EngineInstallJob, type EnginesResponse, type InstallableEngineId, type ModelDefaults, type OneShotEngineId, type RunMode, type ServerEvent, type SupportedEngineId, resolveEngineModel, ENGINE_FALLBACK_MODELS, type AgentEngine } from "@cyno/shared";
import Fastify, { type FastifyInstance, type FastifyServerOptions } from "fastify";
import { z } from "zod";
import type { Revealer } from "./platform/system/reveal";
import { componentsFor } from "./platform/components/catalog";
import { ComponentsService, type ComponentsOptions } from "./platform/components/service";
import { AgendaService } from "./platform/agenda/agenda-service";
import { AttentionService } from "./platform/attention/service";
import { registerAttentionRoutes } from "./routes/attention";
import { registerPushRoutes } from "./routes/push";
import { PushService, PushStore, webPushSender, type PushSender } from "./platform/attention/push";
import { registerBudgetRoutes } from "./routes/budget";
import { registerAwayRoutes } from "./routes/away";
import { AwayService, renderAway } from "./platform/owner/away-service";
import { OwnerStore } from "./platform/owner/owner-store";
import { BudgetWatcher } from "./platform/budget/budget-watcher";
import { registerAgendaRoutes } from "./routes/agenda";
import { MuralService } from "./platform/mural/mural-service";
import { registerMuralRoutes } from "./routes/mural";
import { CynoService } from "./platform/cyno/cyno-service";
import { collectModelUses, findStaleModels } from "./platform/cyno/stale-models";
import { registerCynoRoutes } from "./routes/cyno";
import { registerPlatformTodayRoute } from "./routes/today";
import { registerPlatformDayStatsRoute } from "./routes/day-stats";
import { registerAuth, type AuthOptions } from "./platform/auth/routes";
import { AuthStore } from "./platform/auth/store";
import { installErrorHandlers } from "./platform/http/errors";
import { registerHealthRoutes } from "./routes/health";
import { registerPublicBoardRoute } from "./routes/board-share";
import { BoardShareStore } from "./workspace/board/share-store";
import { registerVersionRoutes } from "./routes/version";
import { VersionService } from "./platform/version/service";
import { PackageUpdateService, type PackageUpdaterOptions } from "./platform/version/package-updater";
import type { NpmRunner } from "./platform/version/updater";
import { updateConfigFromEnv } from "./platform/version/checker";
import { REPO_ROOT } from "./config";
import { registerWorkspaceScopedRoutes } from "./routes/scope";
import { registerWorkspaceRoutes } from "./routes/workspaces";
import { registerFsBrowseRoutes } from "./routes/fs-browse";
import { registerWsRoute } from "./routes/ws";
import { registerSceneLiveRoute } from "./routes/scene-live";
import { sceneLiveEnabled } from "./workspace/scene-live/service";
import { DEFAULT_MAESTRO_TIMINGS, type MaestroTimings } from "./sim/coordinator";
import { registerMcpRoute } from "./mcp/route";
import { registerUsageRoutes } from "./routes/usage";
import { UsageGuard } from "./platform/usage-guard/service";
import { pauseAppliesTo } from "./platform/usage-guard/rules";
import { registerUsageGuardRoutes } from "./routes/usage-guard";
import { registerEngineRoutes, type EngineRoutesDeps } from "./routes/engines";
import { registerEngineAccountRoutes } from "./routes/engine-accounts";
import { registerGitRoutes } from "./routes/git";
import { GitCloneService } from "./platform/git/clone";
import { GitCredentialStore } from "./platform/git/credentials";
import { registerEngineLoginRoutes } from "./routes/engine-login";
import { EngineSettingsStore } from "./platform/models/engine-settings";
import { registerSettingsRoutes } from "./routes/settings";
import { PlatformSettings } from "./platform/settings/platform-settings";
import { registerSystemActivityRoutes } from "./routes/activity";
import { registerEngineStorageRoutes } from "./routes/engine-storage";
import { registerComponentRoutes } from "./routes/components";
import { useManagedChromium } from "./workspace/browser/playwright";
import { setActivityLog, type ActivityLog } from "./workspace/activity/log";
import { registerSpendSettingsRoutes } from "./routes/usage-history";
import { EngineStorage } from "./platform/engine-storage/engine-storage";
import { RetentionService } from "./platform/retention/retention";
import { McpTokens } from "./mcp/tokens";
import { ModelDefaultsStore } from "./platform/models/defaults-store";
import { defaultProbe, detectEngines, EngineCatalog, findPrivateEngineBinary, resolveEngineBinary, type EngineBinary, type OneShotDetect } from "./engines/terminals/engines";
import { errorMessage } from "./util/text";
import { DEFAULT_TERMINALS_CONFIG, type TerminalsConfig } from "./engines/terminals/manager";
import type { AgentRunner } from "./engines/runner/types";
import { EngineAccountStore } from "./engines/accounts/account-store";
import { AccountLoginChecker } from "./engines/accounts/login-status";
import { AgyLoginVault } from "./engines/accounts/agy-vault";
import type { CredentialStore } from "./platform/windows-credentials";
import { LoginSessionManager, type LoginClock } from "./engines/terminals/login-session";
import type { PtySpawnFn } from "./engines/terminals/pty-terminal";
import { AccountUsagePoller, type AccountUsagePollerOptions } from "./engines/usage/account-poller";
import { AccountPollerManager } from "./engines/usage/account-pollers";
import { AntigravityUsagePoller, type AntigravityUsagePollerOptions } from "./engines/usage/antigravity-poller";
import { EngineAvailability } from "./engines/usage/availability";
import { manicodeDirOf } from "./engines/freebuff/files";
import type { FreebuffRuntime } from "./engines/freebuff/runtime";
import { FreebuffService } from "./engines/freebuff/service";
import { findExecutable } from "./engines/terminals/engine-status";
import { EngineInstaller, type InstallFetch } from "./engines/install/installer";
import { engineDirs, installRecipeFor, type InstallRecipe } from "./engines/install/recipes";
import { sweepEngineHomes } from "./engines/terminals/engine-homes";
import { GatewaySlots } from "./engines/terminals/gateway-slots";
import { stopAllGateways } from "./engines/terminals/hermes-adapter";
import { OneShotEngines, type OneShotEnginesDeps } from "./engines/terminals/one-shot-engines";
import { readOpenclawBase } from "./engines/terminals/openclaw-adapter";
import { OpenRouterModelsCache, type OpenRouterClientOptions } from "./platform/openrouter/client";
import { OpenRouterKeyStore } from "./platform/openrouter/key-store";
import { isWindows, readPathEnv } from "./platform/os";
import { SpendSettingsStore } from "./engines/usage/spend-settings";
import { SubscriptionUsageTracker } from "./engines/usage/subscription-usage";
import { loadUsageFile, persistUsage } from "./engines/usage/usage-file";
import { WorkspaceManager } from "./platform/workspaces/manager";
import { platformPaths } from "./store/paths";
import { LibraryService, libraryDirOf, type LibraryServiceOptions } from "./library/library-service";
import { migrateConnectorsToLibrary } from "./library/connectors/migrate";
import { registerLibraryRoutes } from "./routes/library";
import { registerLibraryAppsRoutes } from "./routes/library-apps";
import { AppInstaller, type AppInstallerDeps } from "./library/apps/installer";
import { AppToolRunner } from "./library/apps/tool-runner";
import { APP_CATALOG } from "./library/apps/catalog";
import { loadCustomCatalog } from "./library/apps/catalog/custom";
import { appsPaths } from "./library/apps/paths";
import { realProbe } from "./library/apps/requirements";
import { AppsStore } from "./library/apps/store";
import { defaultExecutors } from "./library/apps/steps";
import { WriteQueue } from "./store/write-queue";
import { activity } from "./workspace/activity/log";
import type { RuntimeOptions } from "./workspace/runtime";

declare module "fastify" {
  interface FastifyInstance {
    /** O Cyno, o agente da plataforma (acima dos workspaces). */
    cyno: CynoService;
    /** "Sua agenda": o tempo do dono, única para a plataforma. */
    agenda: AgendaService;
    /** O mural da plataforma: o que os workspaces compartilham entre si. */
    mural: MuralService;
    /** A cadeia de atenção: os alertas de quando algo espera o dono. */
    attention: AttentionService;
    /** Todos os workspaces (cada um com store, fila, orquestrador e hub próprios). */
    workspaces: WorkspaceManager;
    library: LibraryService;
    /** Instalador dos apps externos da Biblioteca (catálogo, pasta de apps, mini teste). */
    apps: AppInstaller;
    appRunner: AppToolRunner;
    /** Os links públicos dos Quadros (DATA_DIR/board-shares.json). */
    boardShares: BoardShareStore;
    /**
     * Retoma os workspaces (filas, Maestro, terminais das CLIs) uma vez só: o mesmo boot do `bootOn`.
     * O index.ts espera depois do listen para sair com erro se o boot falhar.
     */
    bootWorkspaces: () => Promise<void>;
  }
}

export type AppDeps = {
  /** DATA_DIR já preparado (workspaces.json; veja seedDataDir e migrateLegacyLayout). */
  dataDir: string;
  logger?: FastifyServerOptions["logger"];
  /** Modo simulado (só testes): sem isto, só há agentes e Maestro reais; agente sem motor falha a tarefa com mensagem clara. */
  runner?: AgentRunner;
  doneLingerMs?: number;
  /** Quanto uma tarefa que espera o usuário segura a vaga do agente (padrão 2 min). */
  approvalParkMs?: number;
  /** Padrão: triagem de 1–3 s e revisão de 1 s. */
  maestro?: Partial<MaestroTimings>;
  wsHeartbeatMs?: number;
  /** Intervalo da conferência por relógio da cadeia de atenção (padrão 30 s; testes encurtam). */
  attentionTickMs?: number;
  /** Quem manda o Web Push (o aviso com o site fechado). Os testes passam um falso: nunca falam com um serviço de push de verdade. */
  pushSender?: PushSender;
  /** Espera para juntar uma rajada de alertas num aviso só (padrão 3 s). */
  pushBatchMs?: number;
  now?: () => Date;
  /** Terminais de CLI (agentes reais). Padrão: `claude`, MCP em 127.0.0.1:3068, ocioso 15 min. */
  terminals?: Partial<TerminalsConfig>;
  /**
   * Consulta do uso da CONTA Claude na Anthropic (endpoint não documentado). Padrão: desligada
   * (testes nunca falam com a Anthropic); o index.ts liga com CLAUDE_USAGE_POLL_MS.
   */
  accountUsage?: Omit<AccountUsagePollerOptions, "tracker" | "now" | "log">;
  /**
   * Consulta da cota da conta Google no Antigravity (`agy -p /usage --output-format json`). Padrão:
   * desligada (testes nunca rodam o agy de verdade); o index.ts liga com ANTIGRAVITY_USAGE_POLL_MS.
   */
  antigravityUsage?: Omit<AntigravityUsagePollerOptions, "tracker" | "now" | "log">;
  /** Contas extras dos motores: `realHomeDir` falso nos testes para nunca tocar o HOME real. */
  /** `platform`: a do servidor (padrão: process.platform; nos testes, o caminho do Windows em qualquer máquina). */
  /** `credentials`: Gerenciador de Credenciais do Windows (troca de contas do Antigravity); só o start.ts passa o de verdade. */
  engineAccounts?: { realHomeDir?: string; defaultClaudeConfigDir?: string; loginCacheTtlMs?: number; platform?: NodeJS.Platform; credentials?: CredentialStore };
  /** Sessão de login pelo mini terminal (PTY avulso): injeções de teste (spawn, relógio, flag explícita sem senha). */
  engineLogin?: {
    spawn?: PtySpawnFn;
    clock?: LoginClock;
    env?: NodeJS.ProcessEnv;
    replayBytes?: number;
    idleTimeoutMs?: number;
    maxLifetimeMs?: number;
    pollIntervalMs?: number;
    successGraceMs?: number;
    detachGraceMs?: number;
    /** Flag explícita só para testes sem senha (`CYNO_AUTH=off`). */
    allowWithoutAuth?: boolean;
  };
  /** Receita falsa de instalação para qualquer motor instalável (claude, gemini, openclaw, hermes) nos testes. */
  installRecipe?: (engine: InstallableEngineId) => InstallRecipe;
  /** Tela Motores: sondas e testes falsos nos testes (o estado e o "Testar" de verdade são o padrão). */
  /**
   * Freebuff (motor de agente de time, cobrado por hora aberta). Padrão: o executável `freebuff` do PATH (ou de
   * ~/.local/bin) e a pasta de dados `~/.config/manicode` (`FREEBUFF_HOME`). Os testes trocam o executável por
   * uma TUI falsa e o `homeDir`/`manicodeDir` por uma pasta temporária.
   */
  freebuff?: Partial<Omit<FreebuffRuntime, "service">>;
  /**
   * OpenClaw e Hermes (tela Motores): a receita de instalação, o download e o OpenRouter são trocados por falsos nos testes
   * (nada de rede, nada de instalar de verdade); o turno de teste real usa as CLIs falsas dos `terminals`.
   */
  oneShot?: { recipe?: (engine: OneShotEngineId) => InstallRecipe; installFetch?: InstallFetch; openrouter?: OpenRouterClientOptions; turn?: OneShotEnginesDeps["turn"]; turnTimeoutMs?: number; fenceSupport?: OneShotEnginesDeps["fenceSupport"] };
  engineTools?: Partial<Pick<EngineRoutesDeps, "probe" | "pathEnv" | "homeDir" | "testRunner" | "testMinGapMs" | "testTimeoutMs" | "staleModels">>;
  /** Detecção dos motores (GET /api/engines). Padrão: `--version` dos binários de `terminals`. */
  detectEngines?: () => Promise<EngineInfo[]>;
  /**
   * Retenção do histórico em disco. `claudeProjectsDir`: onde o Claude Code guarda as conversas
   * (sem ela, nada é apagado lá: o padrão nos testes); `autoRun`: limpa no boot e uma vez por dia
   * (padrão: desligado; o index.ts liga).
   */
  retention?: { claudeProjectsDir?: string; autoRun?: boolean };
  /**
   * Armazenamento dos motores: onde o Antigravity e o Freebuff guardam logs e chats. Sem a pasta, o motor não é
   * medido nem limpo (o padrão nos testes: nunca toca nas pastas reais do dono). A limpeza automática liga junto
   * com a do histórico (`retention.autoRun`).
   */
  engineStorage?: { antigravityHome?: string; freebuffHome?: string };
  /**
   * Versão do app e aviso de atualização. `autoCheck`: liga a verificação automática (1 min depois da subida e a cada 6 h;
   * padrão: desligada, o index.ts liga conforme `CYNO_UPDATE_CHECK`). `applyEnabled`: liga o botão "Baixar atualização"
   * (padrão: desligado; o index.ts liga conforme `CYNO_UPDATE_APPLY`). Os testes passam `rootDir` (um repositório temporário),
   * `fetch` falso, `runMode` e `npm` (executor falso do `npm install`).
   */
  version?: { rootDir?: string; autoCheck?: boolean; branch?: string; fetch?: typeof fetch; applyEnabled?: boolean; runMode?: RunMode; npm?: NpmRunner };
  /** App de Windows: a atualização vem do pacote leve assinado (no lugar do git). */
  packageUpdate?: PackageUpdaterOptions;
  /** Conectores (servidores MCP externos): teste automático e clientes falsos nos testes. */
  connectors?: { autoTest?: boolean; gateway?: LibraryServiceOptions["gateway"]; allowStdio?: boolean };
  /** Skills da Biblioteca: onde procurar o `~/.claude` do dono para importar por cópia (padrão: o home do servidor; os testes passam uma pasta falsa). */
  skills?: { homeDir?: string };
  /** Apps externos: catálogo, executores, probe da máquina, exec e fetch falsos nos testes. */
  apps?: Partial<Pick<AppInstallerDeps, "catalog" | "executors" | "probe" | "exec" | "fetch" | "which" | "env">>;
  /** Navegador compartilhado (padrão: ligado, fecha depois de 10 min sem uso). */
  browser?: RuntimeOptions["browser"];
  /** Intervalo do vigia das rotinas em ms (só para teste; padrão 10 min). */
  routineTickMs?: RuntimeOptions["routineTickMs"];
  /**
   * Modelos padrão globais quando DATA_DIR/models.json ainda não existe (padrão: INITIAL_MODEL_DEFAULTS,
   * Claude Opus/Sonnet/Haiku). Os testes passam padrões simulados para não criar agentes reais.
   */
  initialModelDefaults?: ModelDefaults;
  /**
   * Quando os workspaces retomam (filas, Maestro, terminais das CLIs): no `ready` (padrão: testes com
   * app.inject, sem porta) ou depois que a porta abre (`listen`, o index.ts). Com `listen`, as CLIs
   * que sobem no boot já acham o MCP do escritório aceitando conexões.
   */
  bootOn?: "ready" | "listen";
  /**
   * Atividade (DATA_DIR/activity e workspaces/<ws>/activity) que os observadores do server alimentam.
   * Padrão: nenhuma (os testes não gravam); o index.ts liga. As rotas de Atividade leem a pasta de qualquer jeito.
   */
  activity?: ActivityLog;
  /** Ociosidade do Cyno em ms antes de dormir (testes e `CYNO_IDLE_MS`); ausente = 10 min. */
  cynoIdleMs?: number;
  /** Mostra a cópia salva de um arquivo do Cyno (testes passam um falso); ausente = o gerenciador de arquivos do computador. */
  reveal?: Revealer;
  /** Onde o Cyno salva cópias (testes); ausente = a pasta Downloads do usuário. */
  downloadsDir?: string;
  /** Programas que o Cyno usa (o navegador dele, git, ffmpeg, uv): a pasta e, nos testes, o catálogo e o computador falsos. */
  components?: Partial<Pick<ComponentsOptions, "root" | "defs" | "fetch" | "freeBytes" | "probe" | "env">>;
  /** As ações perigosas do Cyno pedem OK num cartão? Ausente = sim (os testes); o servidor em produção passa `CYNO_REQUIRE_APPROVAL`. */
  cynoRequireApproval?: boolean;
  /** Senha de acesso (DATA_DIR/auth.json): pausa após erro e relógio; os testes ajustam. */
  auth?: AuthOptions;
  /** Clone de repositórios git: opções internas de teste (nunca expostas na API). */
  git?: { allowLocalPaths?: boolean; timeoutMs?: number };
};

/** Monta a aplicação Fastify (sem dar listen) — testável com app.inject(). */
export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const { logger = false, now = () => new Date() } = deps;
  z.config(z.locales.ptBR()); // mensagens de validação em pt-BR
  const app = Fastify({ logger });
  if (deps.activity) setActivityLog(deps.activity);
  await app.register(websocket);
  installErrorHandlers(app);
  // Senha de acesso: o portão (onRequest) vem antes de qualquer rota; sem auth.json o app fica fechado até a configuração inicial (ou aberto com auth.open = CYNO_AUTH=off).
  const authStore = new AuthStore(deps.dataDir, now);
  registerAuth(app, authStore, deps.dataDir, { now: () => now().getTime(), ...deps.auth });

  // Uso da assinatura (da conta): começa com o último valor salvo e grava a cada mudança.
  const usageFile = path.join(deps.dataDir, "usage.json");
  const usage = new SubscriptionUsageTracker(now);
  usage.restore(await loadUsageFile(usageFile));
  const usagePersistence = persistUsage(usage, usageFile, (error) => app.log.warn({ err: error }, "não foi possível gravar usage.json"));
  const engineSettings = await EngineSettingsStore.load(path.join(deps.dataDir, "platform", "engines.json"), app.log);
  const engineHomeDir = deps.engineTools?.homeDir ?? os.homedir();
  const realHomeDir = deps.engineAccounts?.realHomeDir ?? engineHomeDir;
  const terminals: TerminalsConfig = { ...DEFAULT_TERMINALS_CONFIG, ...deps.terminals };
  const baseBinaries: Record<SupportedEngineId, EngineBinary> = {
    claude: { command: terminals.claude.command ?? "claude", prefixArgs: terminals.claude.prefixArgs },
    gemini: { command: terminals.gemini?.command ?? "agy", prefixArgs: terminals.gemini?.prefixArgs },
  };
  const supportedRecipe = (engine: SupportedEngineId): InstallRecipe =>
    deps.installRecipe?.(engine) ?? installRecipeFor(engine, deps.dataDir, engineHomeDir);
  // Ponto único de resolução de binários (`claude`/`gemini`): caminho salvo -> cópia privada do Cyno -> programa da máquina.
  const resolveBinary = (engine: SupportedEngineId): EngineBinary =>
    resolveEngineBinary(engine, {
      dataDir: deps.dataDir,
      base: baseBinaries[engine],
      configured: engineSettings.paths()[engine],
      privateCandidates: supportedRecipe(engine).binaryCandidates,
    });
  const syncBinary = (engine: SupportedEngineId): EngineBinary => {
    const resolved = resolveBinary(engine);
    if (engine === "claude") terminals.claude = { ...terminals.claude, command: resolved.command, prefixArgs: resolved.prefixArgs };
    else terminals.gemini = { ...terminals.gemini, command: resolved.command, prefixArgs: resolved.prefixArgs };
    return resolved;
  };
  syncBinary("claude");
  syncBinary("gemini");

  const accountUsage = deps.accountUsage ? new AccountUsagePoller({ ...deps.accountUsage, tracker: usage, now, log: app.log }) : undefined;
  const agyPollerBase: EngineBinary | undefined = deps.antigravityUsage
    ? {
        command: deps.antigravityUsage.command
          ? typeof deps.antigravityUsage.command === "function"
            ? deps.antigravityUsage.command()
            : deps.antigravityUsage.command
          : baseBinaries.gemini.command,
        prefixArgs: deps.antigravityUsage.prefixArgs
          ? typeof deps.antigravityUsage.prefixArgs === "function"
            ? deps.antigravityUsage.prefixArgs()
            : deps.antigravityUsage.prefixArgs
          : baseBinaries.gemini.prefixArgs,
      }
    : undefined;
  const resolveAgyPollerBin = (): EngineBinary =>
    resolveEngineBinary("gemini", {
      dataDir: deps.dataDir,
      base: agyPollerBase ?? baseBinaries.gemini,
      configured: engineSettings.paths().gemini,
      privateCandidates: supportedRecipe("gemini").binaryCandidates,
    });
  const antigravityUsage = deps.antigravityUsage
    ? new AntigravityUsagePoller({
        ...deps.antigravityUsage,
        command: () => resolveAgyPollerBin().command,
        prefixArgs: () => resolveAgyPollerBin().prefixArgs,
        tracker: usage,
        now,
        log: app.log,
      })
    : undefined;
  const engineAccounts = await EngineAccountStore.open(deps.dataDir, {
    realHomeDir,
    now,
    log: app.log,
  });
  // Windows: o `agy` tem um login só; a troca de contas guarda o login de cada uma no Gerenciador de Credenciais.
  const agyVault =
    deps.engineAccounts?.credentials && isWindows(deps.engineAccounts.platform ?? process.platform)
      ? new AgyLoginVault(deps.engineAccounts.credentials, engineAccounts)
      : undefined;
  // A conta escolhida em cada agente: os terminais sobem com ela e a API confere se ela existe.
  terminals.engineAccounts ={ store: engineAccounts, ...(deps.engineAccounts?.platform ? { platform: deps.engineAccounts.platform } : {}) };
  const claudeAccountPoller =deps.accountUsage ? (({ credentialsFile: _credentialsFile, ...rest }) => rest)(deps.accountUsage) : undefined;
  const geminiAccountPoller = deps.antigravityUsage
    ? {
        ...(({ env: _env, ...rest }) => rest)(deps.antigravityUsage),
        command: () => resolveAgyPollerBin().command,
        prefixArgs: () => resolveAgyPollerBin().prefixArgs,
      }
    : undefined;
  const accountPollers = new AccountPollerManager({
    store: engineAccounts,
    tracker: usage,
    ...(claudeAccountPoller ? { claude: claudeAccountPoller } : {}),
    ...(geminiAccountPoller ? { gemini: geminiAccountPoller } : {}),
    now,
    log: app.log,
  });

  // Cotação USD→BRL da página Gastos (DATA_DIR/spend.json; as rotas de workspace leem pelo decorador).
  const spendSettings = await SpendSettingsStore.load(path.join(deps.dataDir, "spend.json"), app.log);
  app.decorate("spendSettings", spendSettings);
  const modelDefaults = await ModelDefaultsStore.load(path.join(deps.dataDir, "models.json"), deps.initialModelDefaults ?? INITIAL_MODEL_DEFAULTS, app.log);
  const mcpTokens = new McpTokens();
  // As horas abertas do Freebuff (uma só para todos os workspaces: a hora é da conta) e o estado vai para o uso da assinatura.
  const freebuffService = await FreebuffService.open(path.join(deps.dataDir, "platform", "engine-sessions.json"), {
    now,
    publish: (detail) => usage.reportFreebuff(detail),
    log: app.log,
  });
  usage.reportFreebuff(freebuffService.detail());
  // Modo simulado: só quando o chamador injeta um runner (AGENT_RUNNER=mock; testes, e2e e laboratório).
  const simulated = deps.runner !== undefined;
  // OpenClaw e Hermes: um processo por turno; o modelo vem do OpenRouter, com a chave do painel (só estes dois processos a recebem).
  const openrouterKey = await OpenRouterKeyStore.open(path.join(deps.dataDir, "platform", "openrouter-key.json"));
  const openrouterModels = await OpenRouterModelsCache.open(path.join(deps.dataDir, "platform", "openrouter-models.json"));
  const savedPaths = engineSettings.paths();
  const oneShotDefaults = (engine: OneShotEngineId) => ({
    homeDir: engineDirs(deps.dataDir, engine).root,
    command: (savedPaths as Partial<Record<string, string>>)[engine] ?? engine,
    openrouterKey: () => openrouterKey.get(),
    // A forma de conta é lida a cada turno: trocar no painel vale já no próximo.
    account: () => engineSettings.account(engine),
    // A cerca de arquivos (Landlock): a opção da tela, lida a cada turno. Onde o computador não tem Landlock o adaptador ignora a opção.
    fence: () => engineSettings.fence(engine),
    ...(engineSettings.choices(engine).model ? { defaultModel: engineSettings.choices(engine).model! } : {}),
  });
  terminals.openclaw = { ...oneShotDefaults("openclaw"), ...(engineSettings.choices("openclaw").effort ? { defaultEffort: engineSettings.choices("openclaw").effort! } : {}), onCost: (usd) => void engineSettings.noteSpent("openclaw", usd, now().toISOString()), ...deps.terminals?.openclaw };
  // O teto de gateways do Hermes (cada agente em turno sobe um, ~270 MB): quem passa dele espera vaga. Lido a cada pedido (a tela Motores muda sem reiniciar).
  const hermesSlots = new GatewaySlots(() => engineSettings.maxGateways());
  engineSettings.onMaxGateways = () => hermesSlots.drain();
  terminals.hermes = { ...oneShotDefaults("hermes"), slots: hermesSlots, personalHome: path.join(deps.engineTools?.homeDir ?? os.homedir(), ".hermes"), ...deps.terminals?.hermes };
  terminals.openclawBase = () => readOpenclawBase(engineDirs(deps.dataDir, "openclaw").root);
  const freebuffCommand = deps.freebuff?.command ?? (await findExecutable("freebuff", readPathEnv(process.env), os.homedir())) ?? "freebuff";
  terminals.freebuff = { manicodeDir: manicodeDirOf(), ...deps.freebuff, command: freebuffCommand, service: freebuffService };
  // OpenClaw e Hermes no seletor de motor (o serviço abre mais abaixo; a detecção só roda depois).
  const oneShotRef: { current?: OneShotEngines } = {};
  const oneShotDetect: OneShotDetect = async (engine) => {
    const status = await oneShotRef.current!.status(engine);
    return { available: status.state !== "not_installed", ...(status.fence?.active ? { fenced: true } : {}), ...(status.version ? { version: status.version } : {}), ...(status.notice ? { reason: status.notice } : {}), models: status.models ?? [] };
  };
  const detect =
    deps.detectEngines ??
    (() =>
      detectEngines(
        {
          claude: resolveBinary("claude"),
          gemini: resolveBinary("gemini"),
        },
        undefined,
        { command: terminals.freebuff?.command ?? "freebuff", homeDir: engineHomeDir, ...(deps.engineTools?.pathEnv ? { pathEnv: deps.engineTools.pathEnv } : {}), models: () => freebuffService.models().models },
        oneShotDetect,
      ));
  // Uma detecção nova (ex.: "Detectar de novo" depois de instalar a CLI) pode liberar as filas paradas.
  const engines = new EngineCatalog(async () => {
    // O motor "mock" (simulado) só aparece com o modo simulado ligado (testes).
    const list = (await detect()).filter((info) => simulated || info.engine !== "mock");
    setImmediate(() => availability.notify());
    return list;
  });
  // O Antigravity troca os nomes dos modelos: quem sobe um agente consulta a lista detectada e o padrão do dono.
  const modelsOf = (engine: AgentEngine) => engines.known()?.find((info) => info.engine === engine)?.models.map((model) => model.id) ?? [];
  const preferredModel = (engine: AgentEngine) => {
    const choice = modelDefaults.get().agentes;
    return choice.engine === engine ? choice.model : undefined;
  };
  terminals.gemini = { ...terminals.gemini, models: () => modelsOf("gemini"), preferred: () => preferredModel("gemini") };
  // Cota esgotada ou CLI ausente: os agentes daquele motor esperam (nunca trocam de motor sozinhos).
  // eslint-disable-next-line prefer-const -- atribuído depois (a pausa por limite de uso precisa da cadeia de atenção e dos workspaces)
  let guardRef: UsageGuard | undefined;
  const availability: EngineAvailability = new EngineAvailability({ usage, engines: () => engines.known(), now, paused: (engine, model) => guardRef?.blockFor(engine, model) });
  // "Sua agenda": o tempo do dono, uma só para a plataforma inteira (os agentes de todos os workspaces marcam nela).
  const agendaNames = new Map<string, string>();
  const agenda = await AgendaService.openAt(deps.dataDir, now, { workspaceName: (id) => agendaNames.get(id) });
  // O Cyno abre depois dos workspaces: a ponte para o `ask_cyno` dos Maestros lê dele quando alguém pergunta.
  // eslint-disable-next-line prefer-const -- atribuído depois, quando o Cyno abre (as pontes leem pela referência)
  let cynoRef: CynoService | undefined;
  // A Biblioteca da plataforma (conectores): migra os conectores antigos de cada workspace (uma vez) e abre.
  // eslint-disable-next-line prefer-const -- atribuído depois, quando o gerenciador abre
  let managerRef: WorkspaceManager | undefined;
  await migrateConnectorsToLibrary({ dataDir: deps.dataDir, now, log: app.log });
  const platformSettings = await PlatformSettings.open(deps.dataDir);
  // Remote Control dos Maestros (só Claude Code): o que o dono escolheu na tela vale; sem escolha, o `.env`. Relido a cada subida do terminal.
  // (`start.ts` passa o `.env`, padrão desligado; sem valor, como nos testes do terminal, segue ligado como sempre foi.)
  const remoteControlEnvDefault = typeof terminals.maestroPty?.remoteControl === "boolean" ? terminals.maestroPty.remoteControl : true;
  if (terminals.maestroPty) terminals.maestroPty = { ...terminals.maestroPty, remoteControl: () => platformSettings.remoteControlChoice() ?? remoteControlEnvDefault };
  const library = await LibraryService.open({
    libraryDir: libraryDirOf(deps.dataDir),
    publishPlatform: (event) => managerRef?.listHub.publish(event),
    claudeList: { command: terminals.claude.command ?? "claude", prefixArgs: terminals.claude.prefixArgs },
    ...(deps.connectors?.autoTest !== undefined ? { autoTest: deps.connectors.autoTest } : {}),
    ...(deps.connectors?.gateway ? { gateway: deps.connectors.gateway } : {}),
    ...(platformSettings.stdioChoice() !== undefined ? { allowStdio: platformSettings.stdioChoice()! } : deps.connectors?.allowStdio !== undefined ? { allowStdio: deps.connectors.allowStdio } : {}),
    ...(deps.skills?.homeDir ? { skillsLocal: { homeDir: deps.skills.homeDir } } : {}),
    log: app.log,
    now,
  });
  const paths = appsPaths(deps.dataDir);
  const curatedCatalog = deps.apps?.catalog ?? APP_CATALOG;
  // O curado (versões fixadas por nós) mais o que o dono acrescentou em custom-catalog.json.
  const catalog = [...curatedCatalog, ...(await loadCustomCatalog(paths.libraryDir, curatedCatalog, (message) => app.log.warn(message)))];
  const appsStore = await AppsStore.open(paths, new WriteQueue());
  // As ferramentas dos apps sem MCP (conector `app`): valida, enfileira (uma por vez por app) e roda sem shell.
  const appRunner = new AppToolRunner({
    paths,
    resolve: (appId) => {
      const installed = appsStore.get(appId);
      const entry = installed ? catalog.find((candidate) => candidate.id === installed.catalogId) : undefined;
      return entry && installed ? { entry, installed: installed.state !== "desinstalando" } : undefined;
    },
    ...(deps.apps?.env ? { env: deps.apps.env } : {}),
    publish: (event) => managerRef?.listHub.publish(event),
    now,
    log: app.log,
  });
  await appRunner.load();
  library.setAppRunner(appRunner);
  const installer = new AppInstaller({
    paths,
    catalog,
    store: appsStore,
    runs: () => appRunner.list(),
    port: library.appPort(),
    probe: deps.apps?.probe ?? realProbe(deps.dataDir, paths.runtimesRoot),
    executors: deps.apps?.executors ?? defaultExecutors,
    ...(deps.apps?.exec ? { exec: deps.apps.exec } : {}),
    ...(deps.apps?.fetch ? { fetch: deps.apps.fetch } : {}),
    ...(deps.apps?.which ? { which: deps.apps.which } : {}),
    ...(deps.apps?.env ? { env: deps.apps.env } : {}),
    publish: (event) => managerRef?.listHub.publish(event),
    record: (action, summary, data) => activity({ category: "sistema", action, actor: "usuario", summary, data }),
    log: app.log,
    now,
  });
  await installer.recover();
  // O mural da plataforma: o que um workspace compartilha para os outros (os workspaces entram por `bind`, depois que o gerenciador abre).
  const mural = await MuralService.openAt(deps.dataDir, now, (error) => app.log.warn({ err: error }, "não foi possível gravar o mural"));
  const retention = new RetentionService({
    dataDir: deps.dataDir,
    claudeProjectsDir: deps.retention?.claudeProjectsDir,
    activeTaskIds: (workspaceId) =>
      new Set(manager.find(workspaceId)?.store.snapshot().tasks.filter((task) => isActiveTaskStatus(task.status)).map((task) => task.id) ?? []),
    forgetLogs: (workspaceId, taskIds) => manager.find(workspaceId)?.agentLog.forget(taskIds, []),
    // Limpeza diária das tarefas avulsas terminadas (ajuste `avulsasDays`): cada workspace apaga as suas.
    cleanAvulsas: (workspaceId, olderThanDays) => manager.find(workspaceId)?.plans.cleanupAvulsas({ olderThanDays, includeArchive: true }, "sistema") ?? Promise.resolve({ deleted: 0, archivedDeleted: 0 }),
    now,
    log: app.log,
  });
  await retention.load();
  const engineStorage = new EngineStorage({
    dataDir: deps.dataDir,
    claudeProjectsDir: deps.retention?.claudeProjectsDir,
    antigravityHome: deps.engineStorage?.antigravityHome,
    freebuffHome: deps.engineStorage?.freebuffHome,
    now,
    log: app.log,
    record: ({ auto, summary, data }) => activity({ category: "sistema", action: "limpeza-armazenamento-motores", actor: auto ? "sistema" : "usuario", summary, data }),
  });
  await engineStorage.load();
  // O prazo da lista viva das aprovações mudou: cada workspace carregado varre o arquivo na hora.
  retention.onChange((settings, before) => {
    if (settings.approvalsLiveDays !== before.approvalsLiveDays) void manager.sweepApprovals();
  });
  const manager = await WorkspaceManager.open(deps.dataDir, {
    // O prazo da lista viva das aprovações vem das configurações da plataforma (lido a cada varredura).
    approvalsLiveDays: () => retention.settings().approvalsLiveDays,
    library,
    agenda,
    mural,
    platformLink: () => cynoRef,
    usage,
    availability,
    modelDefaults,
    terminals,
    mcpTokens,
    engines: () => engines.list(),
    ...(deps.runner ? { runner: deps.runner } : {}),
    doneLingerMs: deps.doneLingerMs ?? 5000,
    ...(deps.approvalParkMs !== undefined ? { approvalParkMs: deps.approvalParkMs } : {}),
    maestro: { ...DEFAULT_MAESTRO_TIMINGS, ...deps.maestro },
    ...(deps.browser ? { browser: deps.browser } : {}),
    ...(deps.routineTickMs ? { routineTickMs: deps.routineTickMs } : {}),
    now,
    log: app.log,
  });
  managerRef = manager;
  mural.bind({ workspaceName: (id) => manager.list().find((workspace) => workspace.id === id)?.name, media: (id) => manager.find(id)?.media });
  app.decorate("workspaces", manager);
  app.decorate("mural", mural);
  app.decorate("library", library);
  app.decorate("apps", installer);
  app.decorate("appRunner", appRunner);
  app.decorate("agenda", agenda);
  for (const workspace of manager.list()) agendaNames.set(workspace.id, workspace.name);
  manager.listHub.subscribe((event) => {
    if (event.type === "workspaces:list") {
      agendaNames.clear();
      for (const workspace of event.workspaces) agendaNames.set(workspace.id, workspace.name);
    }
  });
  // A presença do dono (uma só, para todos os navegadores) e o resumo do "enquanto você estava fora".
  const owner = await OwnerStore.load(platformPaths(deps.dataDir).ownerFile);
  const awayHolder: { service?: AwayService } = {};
  // O Cyno nunca sobe no boot: o processo só acorda quando o dono fala.
  const cyno = await CynoService.open({
    platformReports: manager.platformReports,
    awayText: async () => (awayHolder.service ? renderAway(await awayHolder.service.last(), now().getTime()) : "No presence data yet."),
    dataDir: deps.dataDir,
    tokens: mcpTokens,
    terminals,
    usage,
    availability,
    engines: () => engines.list(),
    modelDefaults,
    workspaces: manager,
    agenda,
    mural,
    simulated,
    ...(deps.cynoIdleMs ? { idleMs: deps.cynoIdleMs } : {}),
    ...(deps.reveal ? { reveal: deps.reveal } : {}),
    ...(deps.downloadsDir ? { downloadsDir: deps.downloadsDir } : {}),
    ...(deps.cynoRequireApproval !== undefined ? { requireApproval: deps.cynoRequireApproval } : {}),
    log: app.log,
    now,
  });
  cynoRef = cyno;
  app.decorate("cyno", cyno);

  // A cadeia de atenção: assina os workspaces (e o uso das CLIs) e avisa quando algo passa a esperar o dono.
  // Só liga depois do boot dos workspaces (`bootWorkspaces`): o que já esperava entra quieto, sem aviso.
  const attention = await AttentionService.open({
    file: platformPaths(deps.dataDir).attentionFile,
    now,
    log: app.log,
    usage: { subscribe: (listener) => usage.hub.subscribe((event) => listener(event)), snapshot: () => usage.snapshot() },
    subscribeList: (listener) => manager.listHub.subscribe((event) => (event.type === "workspaces:list" ? listener() : undefined)),
    sources: () =>
      manager.list().flatMap((workspace) => {
        const runtime = manager.find(workspace.id);
        if (!runtime) return [];
        return [
          {
            id: workspace.id,
            name: workspace.name,
            subscribe: (listener) => runtime.hub.subscribe((event) => listener(event)),
            read: () => ({
              forYou: runtime.forYou.list(),
              tasks: runtime.store.snapshot().tasks,
              projects: runtime.plans.list(),
              agents: runtime.store.snapshot().agents.map((agent) => ({ id: agent.id, name: agent.name, ...(agent.engine ? { engine: agent.engine } : {}) })),
              terminals: Object.values(runtime.terminals.snapshot()),
            }),
          },
        ];
      }),
    ...(deps.attentionTickMs ? { tickMs: deps.attentionTickMs } : {}),
  });
  app.decorate("attention", attention);

  // Pausa por limite de uso do plano: barra o motor pela disponibilidade e fala com os agentes e o Maestro dos workspaces.
  const usageGuard = await UsageGuard.open({
    file: platformPaths(deps.dataDir).usageGuardFile,
    now,
    usage,
    refresh: (engine) => (engine === "claude" ? accountUsage : engine === "gemini" ? antigravityUsage : undefined)?.refresh(),
    onChange: () => availability.notify(),
    attention,
    log: app.log,
    ...(deps.attentionTickMs ? { tickMs: deps.attentionTickMs } : {}),
    notifier: {
      paused: (pause, text, holdingHour) => {
        for (const workspace of manager.list()) {
          const runtime = manager.find(workspace.id);
          if (!runtime) continue;
          for (const agent of runtime.store.snapshot().agents) {
            // Só quem está trabalhando agora recebe (a nota entra no turno em curso ou no próximo limite de turno).
            if (!pauseAppliesTo(pause, agentEngine(agent), agent.model)) continue;
            // Freebuff com hora aberta (já paga): segue até ela acabar em vez de parar (a pausa só barra horas novas).
            const hour = pause.engine === "freebuff" && holdingHour ? openFreebuffSessions(usage.get("freebuff")?.freebuff, now().getTime()).find((session) => session.agentId === agent.id && session.workspaceId === workspace.id) : undefined;
            runtime.cliRunner.note(agent.id, hour && holdingHour ? holdingHour(hour.endsAt) : text);
          }
        }
      },
      released: (pause, text) => {
        for (const workspace of manager.list()) {
          const runtime = manager.find(workspace.id);
          if (!runtime || !runtime.store.snapshot().agents.some((agent) => pauseAppliesTo(pause, agentEngine(agent), agent.model))) continue;
          runtime.cliMaestro.deliverNote({ id: `limite-${Date.now()}`, text, line: "O limite de uso voltou: pausa liberada" });
        }
      },
    },
  });
  guardRef = usageGuard;

  // O aviso com o site fechado (Web Push): chaves VAPID e aparelhos em data/platform/push.json (0600).
  const pushStore = await PushStore.open(platformPaths(deps.dataDir).pushFile, app.log);
  const push = new PushService({
    store: pushStore,
    attention,
    ownerLooking: () => owner.activeWithin(now().getTime(), PUSH_OWNER_PRESENT_MS),
    send: deps.pushSender ?? webPushSender,
    now,
    log: app.log,
    ...(deps.pushBatchMs !== undefined ? { batchMs: deps.pushBatchMs } : {}),
  });
  push.start();

  const away = new AwayService({
    owner,
    now,
    usdBrl: () => spendSettings.usdBrl(),
    platformUsage: async (fromMs, toMs) => {
      await cyno.usageHistory.idle();
      return cyno.usageHistory.read(fromMs, toMs);
    },
    alerts: () => attention.list(),
    sources: () =>
      manager.list().flatMap((workspace) => {
        const runtime = manager.find(workspace.id);
        if (!runtime) return [];
        return [
          {
            id: workspace.id,
            name: workspace.name,
            read: () => {
              const snapshot = runtime.store.snapshot();
              return {
                tasks: snapshot.tasks,
                items: runtime.forYou.list(),
                projects: runtime.plans.list(),
                agents: snapshot.agents.map((agent) => ({ id: agent.id, name: agent.name })),
              };
            },
            usage: async (fromMs: number, toMs: number) => {
              await runtime.usageHistory.idle();
              return runtime.usageHistory.read(fromMs, toMs);
            },
          },
        ];
      }),
  });
  awayHolder.service = away;

  // O orçamento de consumo (só avisa, nunca trava): soma o gasto equivalente de todos os workspaces e levanta o alerta
  // `budget` da cadeia de atenção em 80% e em 100%, uma vez por degrau e por período.
  const budget = new BudgetWatcher({
    now,
    log: app.log,
    limits: () => spendSettings.budget(),
    usdBrl: () => spendSettings.usdBrl(),
    updatedAt: () => spendSettings.budgetUpdatedAt(),
    attention,
    subscribeList: (listener) => manager.listHub.subscribe((event) => (event.type === "workspaces:list" ? listener() : undefined)),
    sources: () => [
      ...manager.list().flatMap((workspace) => {
        const runtime = manager.find(workspace.id);
        if (!runtime) return [];
        return [
          {
            id: workspace.id,
            subscribe: (listener: (event: ServerEvent) => void) => runtime.hub.subscribe((event) => listener(event)),
            read: async (fromMs: number, toMs: number) => {
              await runtime.usageHistory.idle();
              return runtime.usageHistory.read(fromMs, toMs);
            },
          },
        ];
      }),
      // O gasto do Cyno (a plataforma, fora dos workspaces) também conta no orçamento, uma vez só.
      {
        id: "_cyno",
        read: async (fromMs: number, toMs: number) => {
          await cyno.usageHistory.idle();
          return cyno.usageHistory.read(fromMs, toMs);
        },
      },
    ],
  });


  registerHealthRoutes(app, { sceneLive: sceneLiveEnabled() });
  const packageService = deps.packageUpdate ? new PackageUpdateService(deps.packageUpdate) : undefined;
  const gitService = new VersionService({
    startDir: REPO_ROOT,
    ...(deps.version?.rootDir ? { rootDir: deps.version.rootDir } : {}),
    config: { ...updateConfigFromEnv({}), auto: deps.version?.autoCheck === true, ...(deps.version?.branch ? { branch: deps.version.branch } : {}) },
    ...(deps.version?.fetch ? { fetch: deps.version.fetch } : {}),
    applyEnabled: deps.version?.applyEnabled === true,
    ...(deps.version?.runMode ? { runMode: deps.version.runMode } : {}),
    ...(deps.version?.npm ? { npm: deps.version.npm } : {}),
  });
  const versionService = packageService ?? gitService;
  registerVersionRoutes(app, versionService);
  app.get("/api/engines", async (request): Promise<EnginesResponse> => {
    const refresh = (request.query as { refresh?: string } | undefined)?.refresh;
    const list = await engines.list(refresh === "1" || refresh === "true");
    // Diz à tela o que um agente "no padrão" vai usar, para ela não prometer o padrão da CLI.
    const withDefault = list.map((info) => {
      if (info.engine === "claude") return { ...info, defaultModel: ENGINE_FALLBACK_MODELS.claude.model };
      if (info.engine !== "gemini" || info.models.length === 0) return info;
      const defaultModel = resolveEngineModel(info.models.map((model) => model.id), [preferredModel("gemini"), ENGINE_FALLBACK_MODELS.gemini.model]);
      return { ...info, ...(defaultModel ? { defaultModel } : {}) };
    });
    return { engines: withDefault, simulated };
  });
  // "Tentar agora" com um motor sem cota: as filas paradas andam (se ainda faltar cota, voltam a esperar).
  app.post(ENGINE_RETRY_PATH, async (request, reply) => {
    const { engine } = engineRetryBodySchema.parse(request.body ?? {});
    availability.retry(engine);
    return reply.code(204).send();
  });
  registerWorkspaceRoutes(app, manager);
  registerFsBrowseRoutes(app);
  // Links públicos dos Quadros: a rota pública fica fora de /api/w/:ws e só ela é aberta no portão da senha.
  app.decorate("boardShares", await BoardShareStore.open(path.join(deps.dataDir, "board-shares.json"), now));
  registerPublicBoardRoute(app, manager, () => app.boardShares, { now: () => now().getTime() });
  registerWorkspaceScopedRoutes(app, manager, now, cyno.library);
  registerLibraryRoutes(app, library);
  registerLibraryAppsRoutes(app, installer, appRunner);
  registerWsRoute(app, manager, { heartbeatMs: deps.wsHeartbeatMs ?? WS_HEARTBEAT_MS });
  // Cena ao vivo (o servidor simula o Escritório): desligada por padrão (CYNO_SCENE_LIVE=1 liga).
  registerSceneLiveRoute(app, manager, { heartbeatMs: deps.wsHeartbeatMs ?? WS_HEARTBEAT_MS, enabled: sceneLiveEnabled() });
  registerMcpRoute(app, manager, mcpTokens, cyno);
  registerCynoRoutes(app, cyno, { heartbeatMs: deps.wsHeartbeatMs ?? WS_HEARTBEAT_MS, attention });
  registerAttentionRoutes(app, attention, now);
  registerPushRoutes(app, pushStore, push, now);
  registerAgendaRoutes(app, agenda, manager, now);
  registerMuralRoutes(app, mural, manager);
  registerPlatformTodayRoute(app, manager, agenda, now);
  registerPlatformDayStatsRoute(app, manager, now);
  registerUsageRoutes(
    app,
    { claude: accountUsage, gemini: antigravityUsage },
    { getAccount: (id) => engineAccounts.get(id), getPoller: (id) => accountPollers.getPoller(id) },
  );
  registerUsageGuardRoutes(app, usageGuard);
  const record = (action: string, summary: string, data?: Record<string, unknown>) => activity({ category: "sistema", action, actor: "usuario", summary, ...(data ? { data } : {}) });
  // Programas que o Cyno usa: o que o app baixa a pedido do dono (no Windows) e o que ele só confere e mostra o comando.
  const components = new ComponentsService({
    root: path.join(deps.dataDir, "platform", "components"),
    defs: componentsFor(),
    ...deps.components,
    record,
    log: app.log,
  });
  // Onde o app baixa o navegador, só vale a cópia dele.
  if (components.downloads(BROWSER_COMPONENT_ID)) useManagedChromium(() => components.executableOf(BROWSER_COMPONENT_ID));
  app.addHook("onClose", async () => {
    await components.close();
    useManagedChromium(undefined);
  });
  registerComponentRoutes(app, components);
  // OpenClaw, Hermes, Claude Code e Antigravity: instalador compartilhado (uma instalação por vez em todo o servidor).
  // eslint-disable-next-line prefer-const -- atribuído logo abaixo (a instalação pede o serviço de volta ao terminar)
  let oneShotEngines: OneShotEngines;
  const afterSupportedInstall = async (engine: SupportedEngineId, job: EngineInstallJob): Promise<void> => {
    syncBinary(engine);
    const found = findPrivateEngineBinary(deps.dataDir, engine, supportedRecipe(engine).binaryCandidates);
    record(
      job.status === "done" && found ? "motor_instalado" : "motor_instalacao_falhou",
      job.status === "done" && found ? `${ENGINE_LABELS[engine]} instalado` : `A instalação do ${ENGINE_LABELS[engine]} não terminou`,
      { engine, ...(job.error ? { error: job.error } : {}), ...(found ? { path: found } : {}) },
    );
  };
  const engineInstaller = new EngineInstaller({
    lockFile: path.join(deps.dataDir, "platform", "engines", "install.lock"),
    now,
    ...(deps.oneShot?.installFetch ? { fetch: deps.oneShot.installFetch } : {}),
    onChange: (job) => {
      if (job.status === "running") return;
      if (isOneShotEngineId(job.engine)) {
        void oneShotEngines.afterInstall(job.engine).then(() => engines.list(true)).catch(() => undefined);
      } else {
        void afterSupportedInstall(job.engine, job).then(() => engines.list(true)).catch(() => undefined);
      }
    },
  });
  const loginChecker = new AccountLoginChecker({
    store: engineAccounts,
    resolveBinary,
    realHomeDir,
    ...(deps.engineAccounts?.defaultClaudeConfigDir ? { defaultClaudeConfigDir: deps.engineAccounts.defaultClaudeConfigDir } : {}),
    ...(deps.engineAccounts?.loginCacheTtlMs !== undefined ? { cacheTtlMs: deps.engineAccounts.loginCacheTtlMs } : {}),
    probe: deps.engineTools?.probe ?? defaultProbe,
    now: () => now().getTime(),
    ...(deps.engineAccounts?.platform ? { platform: deps.engineAccounts.platform } : {}),
    ...(agyVault ? { agyVault } : {}),
  });
  const onEngineAccountChanged = () => {
    for (const workspace of manager.list()) manager.find(workspace.id)?.terminals.syncAll();
    cyno.syncAccounts();
  };
  const loginSessions = new LoginSessionManager({
    dataDir: deps.dataDir,
    ...(deps.engineLogin?.spawn ? { spawn: deps.engineLogin.spawn } : {}),
    ...(deps.engineLogin?.clock ? { clock: deps.engineLogin.clock } : {}),
    ...(deps.engineLogin?.env ? { env: deps.engineLogin.env } : {}),
    ...(deps.engineLogin?.replayBytes !== undefined ? { replayBytes: deps.engineLogin.replayBytes } : {}),
    ...(deps.engineLogin?.idleTimeoutMs !== undefined ? { idleTimeoutMs: deps.engineLogin.idleTimeoutMs } : {}),
    ...(deps.engineLogin?.maxLifetimeMs !== undefined ? { maxLifetimeMs: deps.engineLogin.maxLifetimeMs } : {}),
    ...(deps.engineLogin?.pollIntervalMs !== undefined ? { pollIntervalMs: deps.engineLogin.pollIntervalMs } : {}),
    ...(deps.engineLogin?.successGraceMs !== undefined ? { successGraceMs: deps.engineLogin.successGraceMs } : {}),
    ...(deps.engineLogin?.detachGraceMs !== undefined ? { detachGraceMs: deps.engineLogin.detachGraceMs } : {}),
    record,
  });
  registerEngineAccountRoutes(app, {
    store: engineAccounts,
    loginChecker,
    onCreated: (account) => accountPollers.add(account),
    onRemoved: async (account) => {
      // A janela de login aberta (ou nos 60 s de reconexão) segura a pasta da conta no Windows.
      await loginSessions.endFor(account.engine, account.id);
      await accountPollers.remove(account);
    },
    onActiveChanged: onEngineAccountChanged,
    record,
    ...(deps.engineAccounts?.platform ? { platform: deps.engineAccounts.platform } : {}),
    ...(agyVault ? { agyVault } : {}),
  });
  registerEngineLoginRoutes(app, {
    store: engineAccounts,
    loginChecker,
    sessions: loginSessions,
    resolveBinary,
    pathEnv: () => deps.engineTools?.pathEnv ?? process.env.PATH ?? "",
    homeDir: engineHomeDir,
    authOff: deps.auth?.open === true,
    authEnabled: () => authStore.enabled(),
    ...(deps.engineLogin?.allowWithoutAuth ? { allowWithoutAuth: true } : {}),
    ...(agyVault ? { agyVault } : {}),
    onActiveChanged: onEngineAccountChanged,
  });
  oneShotEngines = new OneShotEngines({
    dataDir: deps.dataDir,
    homeDir: engineHomeDir,
    ...(deps.engineTools?.pathEnv ? { pathEnv: deps.engineTools.pathEnv } : {}),
    now,
    settings: engineSettings,
    key: openrouterKey,
    models: openrouterModels,
    command: (engine) => ({ command: terminals[engine]?.command ?? engine, prefixArgs: terminals[engine]?.prefixArgs }),
    setCommand: (engine, command) => {
      const config = terminals[engine];
      if (config) config.command = command ?? engine;
    },
    applyChoices: (engine, choices) => {
      const config = terminals[engine];
      if (!config) return;
      if (choices.model) config.defaultModel = choices.model;
      else delete config.defaultModel;
      if (engine === "openclaw") {
        if (choices.effort) terminals.openclaw!.defaultEffort = choices.effort;
        else delete terminals.openclaw!.defaultEffort;
      }
    },
    probe: deps.engineTools?.probe ?? defaultProbe,
    ...(deps.oneShot?.openrouter ? { openrouter: deps.oneShot.openrouter } : {}),
    usage: () => usage.snapshot(),
    // O MCP "office" responde? (pede a lista de ferramentas do Cyno com um token de plataforma que vale só para esta checagem)
    mcpCheck: async () => {
      const token = mcpTokens.issue({ workspaceId: "engine-check", agentId: "engine-check", scope: "platform" });
      try {
        const response = await app.inject({ method: "POST", url: "/mcp", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, payload: { jsonrpc: "2.0", id: 1, method: "tools/list" } });
        const tools = (response.json() as { result?: { tools?: unknown[] } }).result?.tools;
        return response.statusCode === 200 && Array.isArray(tools) ? { ok: true, detail: `${tools.length} ferramentas respondidas em ${terminals.mcpUrl}` } : { ok: false, detail: `O MCP respondeu ${response.statusCode}.` };
      } catch (error) {
        return { ok: false, detail: errorMessage(error) };
      } finally {
        mcpTokens.revoke(token);
      }
    },
    installer: engineInstaller,
    gateways: () => ({ max: hermesSlots.limit(), inUse: hermesSlots.inUse(), waiting: hermesSlots.waiting() }),
    ...(deps.installRecipe || deps.oneShot?.recipe ? { recipe: (engine: OneShotEngineId) => deps.installRecipe?.(engine) ?? deps.oneShot?.recipe?.(engine) ?? installRecipeFor(engine, deps.dataDir, engineHomeDir) } : {}),
    ...(deps.oneShot?.turn ? { turn: deps.oneShot.turn } : {}),
    ...(deps.oneShot?.turnTimeoutMs ? { turnTimeoutMs: deps.oneShot.turnTimeoutMs } : {}),
    ...(deps.oneShot?.fenceSupport ? { fenceSupport: deps.oneShot.fenceSupport } : {}),
    recordTestUsage: (spent) => {
      void cyno.usageHistory.recordTest({ provider: spent.engine, label: `Verificar o motor ${spent.engine === "openclaw" ? "OpenClaw" : "Hermes"}`, model: spent.model, usage: spent.usage, durationMs: spent.durationMs });
    },
    record,
  });
  oneShotRef.current = oneShotEngines;
  const installHandler = {
    plan: (engine: InstallableEngineId) =>
      isOneShotEngineId(engine) ? oneShotEngines.installPlan(engine) : supportedRecipe(engine).plan,
    start: (engine: InstallableEngineId) => {
      if (isOneShotEngineId(engine)) return oneShotEngines.startInstall(engine);
      const recipe = supportedRecipe(engine);
      record("motor_instalacao_confirmada", `Você confirmou instalar o ${ENGINE_LABELS[engine]}`, {
        engine,
        command: recipe.plan.command,
        destination: recipe.plan.destination,
      });
      return engineInstaller.start(engine, recipe);
    },
    current: (engine: InstallableEngineId) => {
      const job = engineInstaller.current();
      return job?.engine === engine ? job : null;
    },
  };
  // Boot: gateways do Hermes que sobraram de uma queda do servidor anterior (achados pelo caminho das pastas `agent-homes`, nunca pelo nome do processo).
  void stopAllGateways(engineDirs(deps.dataDir, "hermes").root)
    // Pastas de motor de agentes que não existem mais (token do MCP, configuração, sessões): saem depois dos gateways.
    .then(() => sweepEngineHomes({ hermes: engineDirs(deps.dataDir, "hermes").root, openclaw: engineDirs(deps.dataDir, "openclaw").root }))
    .catch(() => undefined);
  // Boot: se o motor foi instalado pelo Cyno (ou fora do PATH), os agentes já passam a usar o caminho achado.
  void Promise.all([oneShotEngines.status("openclaw"), oneShotEngines.status("hermes")]).catch(() => undefined);
  registerEngineRoutes(app, {
    ...(terminals.freebuff ? { freebuff: terminals.freebuff } : {}),
    record,
    resolveBinary,
    syncBinary,
    installable: true,
    installJob: (id) => {
      const job = engineInstaller.current();
      return job?.engine === id ? job : undefined;
    },
    oneShot: {
      engines: oneShotEngines,
      key: openrouterKey,
      models: openrouterModels,
      install: installHandler,
      setCommand: (engine, command) => {
        const config = terminals[engine];
        if (config) config.command = command ?? engine;
      },
    },
    terminals,
    settings: engineSettings,
    usage: () => usage.snapshot(),
    redetect: () => engines.list(true),
    modelsOf,
    staleModels: async () => findStaleModels(engines.known() ?? [], collectModelUses(manager)),
    dataDir: deps.dataDir,
    now,
    // O "Testar" de um motor gasta tokens da assinatura: entra no histórico de uso da plataforma, marcado como teste.
    recordTestUsage: (spent) => {
      void cyno.usageHistory.recordTest({ provider: spent.engine, label: `Teste do motor ${spent.engine === "claude" ? "Claude Code" : "Antigravity"}`, model: spent.model, usage: spent.usage, durationMs: spent.durationMs });
    },
    ...deps.engineTools,
  }).applySavedPaths();
  cyno.attachPlatformSettings({
    models: { get: () => modelDefaults.get(), set: (defaults) => modelDefaults.set(defaults) },
    retention: { get: async () => (await retention.snapshot()).settings, update: (change) => retention.update(change) },
    budget: {
      status: () => budget.status(),
      set: async (change) => {
        await spendSettings.setBudget(change, now());
        await budget.limitsChanged();
      },
    },
    planLimits: { view: () => usageGuard.view(), setRule: (body) => usageGuard.setRule(body), release: (key) => usageGuard.release(key) },
    remoteControl: {
      get: () => platformSettings.remoteControlChoice() ?? remoteControlEnvDefault,
      set: async (enabled) => {
        await platformSettings.setRemoteControl(enabled);
        manager.syncMaestroRemote();
      },
    },
    localConnectors: {
      get: () => library.stdioAllowed(),
      set: async (enabled) => {
        await platformSettings.setStdio(enabled);
        library.setAllowStdio(enabled);
      },
    },
  });
  registerSettingsRoutes(app, retention, modelDefaults, { settings: platformSettings, library, envDefault: deps.connectors?.allowStdio ?? true }, { settings: platformSettings, envDefault: remoteControlEnvDefault, onChange: () => manager.syncMaestroRemote() });
  registerEngineStorageRoutes(app, engineStorage);
  registerSystemActivityRoutes(app, deps.dataDir);
  // Entradas do servidor (sem workspace) vão ao vivo para todos os sockets.
  const unsubscribeSystemActivity = deps.activity?.onAppend((entry) => {
    if (!entry.workspaceId) manager.listHub.publish({ type: "activity:appended", entry });
  });
  registerSpendSettingsRoutes(app, spendSettings, now);
  registerBudgetRoutes(app, spendSettings, budget, now);
  registerAwayRoutes(app, owner, away, now);
  const gitCredentials = await GitCredentialStore.open(deps.dataDir, { now });
  const gitClone = new GitCloneService({
    dataDir: deps.dataDir,
    credentials: gitCredentials,
    addFolder: (workspaceId, body) => manager.addFolder(workspaceId, body),
    now,
    ...(deps.git?.allowLocalPaths ? { allowLocalPaths: true } : {}),
    ...(deps.git?.timeoutMs !== undefined ? { timeoutMs: deps.git.timeoutMs } : {}),
  });
  registerGitRoutes(app, { credentials: gitCredentials, clone: gitClone, record });

  let booted: Promise<void> | undefined;
  const bootWorkspaces = () => (booted ??= manager.start().then(async () => {
    attention.start();
    usageGuard.start();
    await budget.start();
  }));
  app.decorate("bootWorkspaces", bootWorkspaces);
  // Erro aqui só vai para o log (o Fastify não derruba o listen): o index.ts espera bootWorkspaces e sai.
  if (deps.bootOn === "listen") app.addHook("onListen", bootWorkspaces);
  app.addHook("onReady", async () => {
    if (deps.bootOn !== "listen") await bootWorkspaces();
    accountUsage?.start();
    antigravityUsage?.start();
    accountPollers.start();
    if (deps.retention?.autoRun) {
      retention.start();
      engineStorage.start();
    }
    if (packageService) packageService.start();
    else if (deps.version?.autoCheck) gitService.start();
  });
  app.addHook("onClose", async () => {
    await engineSettings.flush();
    await engineAccounts.flush();
    await retention.stop();
    await engineStorage.stop();
    versionService.stop();
    unsubscribeSystemActivity?.();
    accountUsage?.stop();
    antigravityUsage?.stop();
    accountPollers.stop();
    await accountUsage?.idle();
    await antigravityUsage?.idle();
    await accountPollers.idle();
    // Boot no meio (listen recém-aberto): termina antes de fechar os workspaces.
    await booted?.catch(() => undefined);
    await budget.close();
    await push.close();
    await usageGuard.close();
    await attention.close();
    await cyno.close();
    await manager.close();
    // Nenhum gateway do Hermes fica para trás: os agentes em turno saíram com o terminal; aqui saem também os ociosos (esperariam 60 s).
    await stopAllGateways(engineDirs(deps.dataDir, "hermes").root);
    await installer.close();
    // A instalação de motor em curso (e o que ela abriu) sai junto, e a trava é solta.
    await engineInstaller.close();
    loginSessions.close();
    await appRunner.close();
    await library.close();
    await agenda.idle();
    await mural.idle();
    availability.close();
    await freebuffService.flush();
    freebuffService.close();
    usagePersistence.stop();
    await usagePersistence.flush();
    await spendSettings.flush();
    await owner.flush();
    await gitClone.close();
    await gitCredentials.flush();
    await authStore.flush();
  });
  return app;
}
