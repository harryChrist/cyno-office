import { randomBytes } from "node:crypto";
import { chmod, lstat, mkdir, readFile, realpath, rm, symlink } from "node:fs/promises";
import path from "node:path";
import {
  ACCOUNT_ENGINES,
  DEFAULT_ACCOUNT_ID,
  ENGINE_ACCOUNT_ID_PATTERN,
  MAX_ACCOUNTS_PER_ENGINE,
  engineAccountSchema,
  isAccountEngine,
  type AccountEngine,
  type EngineAccount,
} from "@cyno/shared";
import type { FastifyBaseLogger } from "fastify";
import { HttpError } from "../../platform/http/errors";
import { dirSymlinkType, homeEnvFor, isPathInside, isWindows, samePath, userHomeDir } from "../../platform/os";
import { writeJsonAtomic } from "../../store/atomic-write";
import { platformPaths } from "../../store/paths";
import { WriteQueue } from "../../store/write-queue";

/**
 * Itens do HOME real ligados (symlink) dentro do HOME isolado do Antigravity (motor `gemini`):
 * mantém configuração do git, binários locais (~/.local/bin) e npm sem expor chaves SSH (`.ssh` NUNCA é ligado).
 */
const GEMINI_HOME_SYMLINKS = [".gitconfig", ".local", ".npmrc"] as const;

type AccountsFile = { version: 1; accounts: EngineAccount[]; active?: ActiveAccounts };
type ActiveAccounts = Partial<Record<AccountEngine, string>>;

export type EngineAccountStoreOptions = {
  /** HOME real usado como origem dos symlinks do Antigravity (nos testes, sempre uma pasta temporária). */
  realHomeDir?: string;
  now?: () => Date;
  log?: Pick<FastifyBaseLogger, "warn">;
  /** Gerador de sufixo curto aleatório (injetável para testes determinísticos). */
  randomSuffix?: () => string;
  /** Plataforma alvo (injetável para testes de portabilidade). */
  platform?: NodeJS.Platform;
};

const defaultSuffix = () => randomBytes(2).toString("hex");

function normalizeLabel(raw: string): string {
  const label = raw.trim();
  if (label.length < 1 || label.length > 40) throw new HttpError(400, "O nome da conta deve ter entre 1 e 40 caracteres.");
  return label;
}

function assertValidEngine(engine: string): AccountEngine {
  if (!isAccountEngine(engine)) throw new HttpError(400, `Motor "${engine}" não aceita contas extras.`);
  return engine;
}

function assertValidAccountId(id: string): string {
  if (!ENGINE_ACCOUNT_ID_PATTERN.test(id)) throw new HttpError(400, "Identificador de conta inválido.");
  return id;
}

/** Gera um slug válido (3..40, [a-z0-9-]) a partir do rótulo; acrescenta sufixo curto aleatório se colidir ou ficar curto. */
function makeAccountId(label: string, taken: ReadonlySet<string>, suffix: () => string): string {
  const base = label
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");

  if (base.length >= 3 && ENGINE_ACCOUNT_ID_PATTERN.test(base) && !taken.has(base)) return base;

  const prefix = (base || "conta").slice(0, 35).replace(/-+$/g, "") || "conta";
  for (let attempt = 0; attempt < 32; attempt += 1) {
    const rawSuffix = suffix().toLowerCase().replace(/[^a-z0-9]/g, "") || defaultSuffix();
    const candidate = `${prefix}-${rawSuffix}`.slice(0, 40).replace(/-+$/g, "");
    if (ENGINE_ACCOUNT_ID_PATTERN.test(candidate) && !taken.has(candidate)) return candidate;
  }
  throw new Error("Não foi possível gerar um identificador único para a conta.");
}

function parseAccountsFile(raw: unknown): EngineAccount[] {
  if (typeof raw !== "object" || raw === null) return [];
  const list = Array.isArray((raw as { accounts?: unknown }).accounts) ? (raw as { accounts: unknown[] }).accounts : [];
  const seen = new Set<string>();
  const accounts: EngineAccount[] = [];
  for (const item of list) {
    const parsed = engineAccountSchema.safeParse(item);
    if (!parsed.success || seen.has(parsed.data.id)) continue;
    seen.add(parsed.data.id);
    accounts.push(parsed.data);
  }
  return accounts;
}

/** A conta em uso gravada de cada motor, só as que ainda existem. */
function parseActive(raw: unknown, accounts: readonly EngineAccount[]): ActiveAccounts {
  const stored = (raw as { active?: Record<string, unknown> } | null)?.active ?? {};
  const active: ActiveAccounts = {};
  for (const engine of ACCOUNT_ENGINES) {
    const id = stored[engine];
    if (typeof id === "string" && accounts.some((account) => account.id === id && account.engine === engine)) active[engine] = id;
  }
  return active;
}

async function statLstat(target: string) {
  try {
    return await lstat(target);
  } catch {
    return undefined;
  }
}

/**
 * Cadastro das contas extras de motores (Claude Code e Antigravity) e isolamento das pastas de perfil.
 * - Lista em `DATA_DIR/platform/engine-accounts.json` (escrita atômica).
 * - Pastas em `DATA_DIR/platform/engines/<motor>/accounts/<id>/` com modo `0700`.
 * - A conta padrão (a do HOME real) é implícita e não entra aqui.
 */
export class EngineAccountStore {
  private readonly queue = new WriteQueue();
  private readonly file: string;
  private readonly realHomeDir: string;
  private readonly now: () => Date;
  private readonly randomSuffix: () => string;
  private readonly platform: NodeJS.Platform;

  private constructor(
    private readonly dataDir: string,
    private accounts: EngineAccount[],
    options: EngineAccountStoreOptions,
    private active: ActiveAccounts = {},
  ) {
    this.platform = options.platform ?? process.platform;
    this.file = platformPaths(dataDir).engineAccountsFile;
    this.realHomeDir = path.resolve(options.realHomeDir ?? userHomeDir(process.env, this.platform));
    this.now = options.now ?? (() => new Date());
    this.randomSuffix = options.randomSuffix ?? defaultSuffix;
  }

  static async open(dataDir: string, options: EngineAccountStoreOptions = {}): Promise<EngineAccountStore> {
    const file = platformPaths(dataDir).engineAccountsFile;
    let accounts: EngineAccount[] = [];
    let active: ActiveAccounts = {};
    try {
      const raw: unknown = JSON.parse(await readFile(file, "utf8"));
      accounts = parseAccountsFile(raw);
      active = parseActive(raw, accounts);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        options.log?.warn({ err: error }, "engine-accounts.json ilegível: começando vazio");
      }
    }
    return new EngineAccountStore(dataDir, accounts, options, active);
  }

  /** Lista as contas extras (opcionalmente filtradas por motor). Nunca inclui caminhos em disco. */
  list(engine?: AccountEngine): EngineAccount[] {
    const filtered = engine ? this.accounts.filter((account) => account.engine === engine) : this.accounts;
    return filtered.map((account) => ({ ...account }));
  }

  /** Busca uma conta pelo id (cópia), ou `undefined` se não existir. */
  get(id: string): EngineAccount | undefined {
    const found = this.accounts.find((account) => account.id === id);
    return found ? { ...found } : undefined;
  }

  /** Cria uma conta extra, prepara a pasta de perfil (0700) e persiste atomicamente. */
  async create(engine: AccountEngine, rawLabel: string): Promise<EngineAccount> {
    const validEngine = assertValidEngine(engine);
    const label = normalizeLabel(rawLabel);
    const sameEngine = this.accounts.filter((account) => account.engine === validEngine);
    if (sameEngine.length >= MAX_ACCOUNTS_PER_ENGINE) {
      throw new HttpError(409, `Limite de ${MAX_ACCOUNTS_PER_ENGINE} contas por motor atingido.`);
    }
    if (sameEngine.some((account) => account.label.toLowerCase() === label.toLowerCase())) {
      throw new HttpError(409, `Já existe uma conta chamada "${label}" neste motor.`);
    }
    const taken = new Set([DEFAULT_ACCOUNT_ID, ...this.accounts.map((account) => account.id)]);
    const account: EngineAccount = {
      id: makeAccountId(label, taken, this.randomSuffix),
      engine: validEngine,
      label,
      createdAt: this.now().toISOString(),
    };
    await this.prepareProfileDir(account);
    this.accounts = [...this.accounts, account];
    try {
      await this.save();
    } catch (error) {
      this.accounts = this.accounts.filter((item) => item.id !== account.id);
      await this.removeProfileDir(account).catch(() => undefined);
      throw error;
    }
    return { ...account };
  }

  /** Renomeia uma conta existente (404 se desconhecida; 409 se o nome já existir no mesmo motor). */
  async rename(id: string, rawLabel: string): Promise<EngineAccount> {
    assertValidAccountId(id);
    const label = normalizeLabel(rawLabel);
    const index = this.accounts.findIndex((account) => account.id === id);
    if (index === -1) throw new HttpError(404, `Conta "${id}" não encontrada.`);
    const current = this.accounts[index]!;
    const duplicate = this.accounts.some(
      (account) => account.engine === current.engine && account.id !== current.id && account.label.toLowerCase() === label.toLowerCase(),
    );
    if (duplicate) throw new HttpError(409, `Já existe uma conta chamada "${label}" neste motor.`);
    const updated: EngineAccount = { ...current, label };
    const previous = this.accounts;
    this.accounts = this.accounts.map((account, i) => (i === index ? updated : account));
    try {
      await this.save();
    } catch (error) {
      this.accounts = previous;
      throw error;
    }
    return { ...updated };
  }

  /** A conta em uso do motor (undefined = a padrão). */
  activeId(engine: AccountEngine): string | undefined {
    return this.active[engine];
  }

  /** Troca a conta em uso; sem id (ou "padrao") volta à padrão. */
  async setActive(engine: AccountEngine, id: string | undefined): Promise<void> {
    const next = { ...this.active };
    if (!id || id === DEFAULT_ACCOUNT_ID) delete next[engine];
    else if (this.get(id)?.engine === engine) next[engine] = id;
    else throw new HttpError(404, `Conta "${id}" não encontrada.`);
    const previous = this.active;
    this.active = next;
    try {
      await this.save();
    } catch (error) {
      this.active = previous;
      throw error;
    }
  }

  /** Remove a conta e apaga a pasta de perfil dela (sem nunca seguir symlinks nem tocar o HOME real). */
  async remove(id: string): Promise<EngineAccount> {
    assertValidAccountId(id);
    const index = this.accounts.findIndex((account) => account.id === id);
    if (index === -1) throw new HttpError(404, `Conta "${id}" não encontrada.`);
    const account = this.accounts[index]!;
    await this.removeProfileDir(account);
    const previous = this.accounts;
    this.accounts = this.accounts.filter((item) => item.id !== account.id);
    // A conta em uso foi apagada: volta à padrão.
    if (this.active[account.engine] === account.id) delete this.active[account.engine];
    try {
      await this.save();
    } catch (error) {
      this.accounts = previous;
      throw error;
    }
    return { ...account };
  }

  /** Caminho interno da pasta de perfil da conta (validado contra escape; nunca expor pela API). */
  profileDir(account: Pick<EngineAccount, "id" | "engine">): string {
    const engine = assertValidEngine(account.engine);
    const id = assertValidAccountId(account.id);
    const root = this.accountsRoot(engine);
    const target = path.resolve(root, id);
    if (!samePath(path.dirname(target), root, this.platform) || path.basename(target) !== id) {
      throw new HttpError(400, "Caminho de conta inválido.");
    }
    return target;
  }

  /**
   * Variáveis de ambiente de isolamento para esta conta:
   * - `claude`: `{ CLAUDE_CONFIG_DIR: <pasta do perfil> }`
   * - `gemini`: `homeEnvFor(<pasta do perfil>/home)` (`HOME` no Linux; `USERPROFILE`/`HOME`/`APPDATA`/`LOCALAPPDATA` no Windows)
   */
  profileEnv(account: Pick<EngineAccount, "id" | "engine">): Record<string, string> {
    const dir = this.profileDir(account);
    if (account.engine === "claude") return { CLAUDE_CONFIG_DIR: dir };
    return homeEnvFor(path.join(dir, "home"), this.platform);
  }

  /** Caminho do `.credentials.json` de uma conta Claude. */
  credentialsFile(account: Pick<EngineAccount, "id" | "engine">): string {
    if (account.engine !== "claude") throw new HttpError(400, "Apenas contas Claude têm arquivo .credentials.json.");
    return path.join(this.profileDir(account), ".credentials.json");
  }

  flush(): Promise<void> {
    return this.queue.idle();
  }

  private accountsRoot(engine: AccountEngine): string {
    if (!(ACCOUNT_ENGINES as readonly string[]).includes(engine)) throw new HttpError(400, `Motor inválido: "${engine}".`);
    return path.resolve(this.dataDir, "platform", "engines", engine, "accounts");
  }

  private async prepareProfileDir(account: EngineAccount): Promise<void> {
    const dir = this.profileDir(account);
    await mkdir(dir, { recursive: true, mode: 0o700 });
    await chmod(dir, 0o700);
    if (account.engine !== "gemini") return;

    const homeDir = path.join(dir, "home");
    await mkdir(homeDir, { recursive: true, mode: 0o700 });
    await chmod(homeDir, 0o700);

    for (const name of GEMINI_HOME_SYMLINKS) {
      const source = path.join(this.realHomeDir, name);
      const sourceStats = await statLstat(source);
      if (!sourceStats) continue;
      const dest = path.join(homeDir, name);
      try {
        // No Windows, diretório exige junção ("junction") para funcionar sem privilégio de administrador.
        const type = sourceStats.isDirectory() ? dirSymlinkType(this.platform) : undefined;
        await symlink(source, dest, type);
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code === "EEXIST") continue;
        // Sem Modo Desenvolvedor no Windows, symlink de arquivo pode devolver EPERM: não trava a criação da conta.
        if (isWindows(this.platform) && !sourceStats.isDirectory() && code === "EPERM") continue;
        throw error;
      }
    }
  }

  /** Apaga a pasta do perfil SÓ depois de conferir que ela está dentro de `engines/<motor>/accounts/` e não é symlink para fora. */
  private async removeProfileDir(account: Pick<EngineAccount, "id" | "engine">): Promise<void> {
    const root = this.accountsRoot(account.engine);
    const target = this.profileDir(account);
    let stats;
    try {
      stats = await lstat(target);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      throw error;
    }
    if (stats.isSymbolicLink()) {
      throw new HttpError(400, "Recusado remover pasta de perfil que aponta para symlink externo.");
    }
    const [realRoot, realTarget] = await Promise.all([realpath(root), realpath(target)]);
    if (!samePath(path.dirname(realTarget), realRoot, this.platform) || !isPathInside(realTarget, realRoot, { strict: true, platform: this.platform })) {
      throw new HttpError(400, "Caminho resolvido da conta está fora da pasta permitida.");
    }
    const realHome = await realpath(this.realHomeDir).catch(() => this.realHomeDir);
    if (samePath(realTarget, realHome, this.platform) || isPathInside(realHome, realTarget, { platform: this.platform })) {
      throw new HttpError(400, "Recusado remover pasta que alcança o HOME real.");
    }
    // `rm -rf` no Node desfaz symlinks internos sem entrar nem apagar o alvo deles.
    // No Windows um processo que acabou de sair pode segurar arquivos por instantes: tenta de novo algumas vezes.
    try {
      await rm(realTarget, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "EBUSY" || code === "EPERM" || code === "ENOTEMPTY") {
        throw new HttpError(
          409,
          "Um programa ainda está usando a pasta dessa conta (talvez um terminal do motor aberto). Feche-o e tente de novo.",
        );
      }
      throw error;
    }
  }

  private async save(): Promise<void> {
    const payload: AccountsFile = { version: 1, accounts: this.accounts.map((account) => ({ ...account })), active: { ...this.active } };
    await this.queue.enqueue(async () => {
      await mkdir(path.dirname(this.file), { recursive: true });
      await writeJsonAtomic(this.file, payload);
    });
  }
}
