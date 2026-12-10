import {
  DEFAULT_ACCOUNT_ID,
  ENGINE_ACCOUNTS_PATH,
  ENGINE_LABELS,
  createEngineAccountSchema,
  engineAccountIdSchema,
  patchEngineAccountSchema,
  type AccountEngine,
  type ApiErrorBody,
  type EngineAccount,
  type EngineAccountResponse,
  type EngineAccountsResponse,
  activeEngineAccountSchema,
  ENGINE_ACTIVE_ACCOUNT_PATH,
} from "@cyno/shared";
import type { FastifyInstance } from "fastify";
import type { EngineAccountStore } from "../engines/accounts/account-store";
import { SINGLE_LOGIN_ERROR, singleLoginEngines } from "../engines/accounts/agent-account";
import { HttpError } from "../platform/http/errors";
import type { AccountLoginChecker } from "../engines/accounts/login-status";
import type { AgyLoginVault } from "../engines/accounts/agy-vault";

export type EngineAccountRoutesDeps = {
  store: EngineAccountStore;
  loginChecker: AccountLoginChecker;
  onCreated?: (account: EngineAccount) => void;
  onRemoved?: (account: EngineAccount) => Promise<void> | void;
  record?: (action: string, summary: string, data?: Record<string, unknown>) => void;
  /** A conta em uso mudou: os terminais que a usam precisam subir de novo. */
  onActiveChanged?: () => void;
  /** Plataforma do servidor (padrão: process.platform): diz quais motores têm um login só (`singleLogin`). */
  platform?: NodeJS.Platform;
  /** Windows: troca de contas do Antigravity pelo login guardado de cada conta (sem ele, fica sempre a padrão). */
  agyVault?: Pick<AgyLoginVault, "switchTo" | "forget">;
};

/**
 * Rotas das contas por motor (`/api/engines/accounts`):
 * - `GET /api/engines/accounts`: lista as contas padrão sintéticas (`id: "padrao"`, `isDefault: true`) e
 *   as contas extras, todas com `loggedIn: boolean` (cache curto de 10 s; sem caminhos em disco);
 * - `POST /api/engines/accounts`: cria conta (`201`, teto técnico de 100 por motor, `409` em rótulo repetido);
 * - `PATCH /api/engines/accounts/:id`: renomeia (`400` para `padrao`, `404` em id desconhecido, `409` em rótulo repetido);
 * - `DELETE /api/engines/accounts/:id`: para o poller, apaga a pasta isolada e remove da lista (`204`, `400` para `padrao`).
 * Tudo fica atrás do portão de autenticação de `registerAuth`.
 */
export function registerEngineAccountRoutes(app: FastifyInstance, deps: EngineAccountRoutesDeps): void {
  const singleLogin = singleLoginEngines(deps.platform);
  // Motor de login único que mesmo assim troca de conta (o Antigravity no Windows, pelo login guardado de cada conta).
  const switchable = (engine: AccountEngine) => !singleLogin.includes(engine) || (engine === "gemini" && deps.agyVault !== undefined);
  const list = async (): Promise<EngineAccountsResponse> => ({
    // A conta em uso de cada motor (a dos agentes sem conta própria).
    accounts: (await deps.loginChecker.listWithStatus()).map((account) => {
      const used = switchable(account.engine) ? (deps.store.activeId(account.engine) ?? DEFAULT_ACCOUNT_ID) : DEFAULT_ACCOUNT_ID;
      return account.id === used ? { ...account, active: true as const } : account;
    }),
    ...(singleLogin.length > 0 ? { singleLogin } : {}),
    ...(singleLogin.includes("gemini") && deps.agyVault ? { loginSwap: ["gemini" as const] } : {}),
  });
  app.get(ENGINE_ACCOUNTS_PATH, list);

  app.put(ENGINE_ACTIVE_ACCOUNT_PATH, async (request): Promise<EngineAccountsResponse> => {
    const { engine, id } = activeEngineAccountSchema.parse(request.body ?? {});
    if (!switchable(engine) && id !== DEFAULT_ACCOUNT_ID) throw new HttpError(400, SINGLE_LOGIN_ERROR);
    if (id !== DEFAULT_ACCOUNT_ID && deps.store.get(id)?.engine !== engine) throw new HttpError(404, `Conta "${id}" não encontrada.`);
    if (singleLogin.includes(engine) && engine === "gemini" && deps.agyVault) {
      // Põe o login guardado da conta no lugar do login do `agy` (e guarda o que estava em uso).
      await deps.agyVault.switchTo(id);
      deps.loginChecker.invalidateEngine(engine);
    } else {
      await deps.store.setActive(engine, id);
    }
    // Quem usa "a conta do motor" reinicia quando estiver livre.
    deps.onActiveChanged?.();
    const label = id === DEFAULT_ACCOUNT_ID ? "padrão" : (deps.store.get(id)?.label ?? id);
    deps.record?.("conta_motor_em_uso", `Você passou o ${ENGINE_LABELS[engine]} para a conta "${label}"`, { engine, accountId: id });
    return list();
  });

  app.post(ENGINE_ACCOUNTS_PATH, async (request, reply): Promise<EngineAccountResponse> => {
    const { engine, label } = createEngineAccountSchema.parse(request.body ?? {});
    const account = await deps.store.create(engine, label);
    deps.loginChecker.setCached(account.engine, account.id, false);
    deps.onCreated?.(account);
    deps.record?.("conta_motor_criada", `Você criou a conta "${account.label}" do ${ENGINE_LABELS[account.engine]}`, {
      accountId: account.id,
      engine: account.engine,
      label: account.label,
    });
    return reply.code(201).send({ account: { ...account, loggedIn: false } });
  });

  app.patch<{ Params: { id: string } }>(`${ENGINE_ACCOUNTS_PATH}/:id`, async (request, reply): Promise<EngineAccountResponse | ApiErrorBody> => {
    const id = request.params.id;
    if (id === DEFAULT_ACCOUNT_ID) {
      return reply.code(400).send({ error: "A conta padrão não pode ser renomeada." } satisfies ApiErrorBody);
    }
    if (!engineAccountIdSchema.safeParse(id).success) {
      return reply.code(404).send({ error: `Conta "${id}" não encontrada.` } satisfies ApiErrorBody);
    }
    const before = deps.store.get(id);
    if (!before) return reply.code(404).send({ error: `Conta "${id}" não encontrada.` } satisfies ApiErrorBody);
    const { label } = patchEngineAccountSchema.parse(request.body ?? {});
    const account = await deps.store.rename(id, label);
    deps.record?.("conta_motor_renomeada", `Você renomeou a conta do ${ENGINE_LABELS[account.engine]} de "${before.label}" para "${account.label}"`, {
      accountId: account.id,
      engine: account.engine,
      before: before.label,
      label: account.label,
    });
    return { account: await deps.loginChecker.viewOf(account) };
  });

  app.delete<{ Params: { id: string } }>(`${ENGINE_ACCOUNTS_PATH}/:id`, async (request, reply) => {
    const id = request.params.id;
    if (id === DEFAULT_ACCOUNT_ID) {
      return reply.code(400).send({ error: "A conta padrão não pode ser removida." } satisfies ApiErrorBody);
    }
    if (!engineAccountIdSchema.safeParse(id).success) {
      return reply.code(404).send({ error: `Conta "${id}" não encontrada.` } satisfies ApiErrorBody);
    }
    const existing = deps.store.get(id);
    if (!existing) return reply.code(404).send({ error: `Conta "${id}" não encontrada.` } satisfies ApiErrorBody);
    const vault = existing.engine === "gemini" && singleLogin.includes("gemini") ? deps.agyVault : undefined;
    if (vault && deps.store.activeId("gemini") === existing.id) {
      // O login do `agy` agora é o desta conta: apagá-la deixaria os agentes numa conta que não aparece mais.
      return reply.code(409).send({ error: `"${existing.label}" é a conta em uso do Antigravity: passe para outra antes de apagar.` } satisfies ApiErrorBody);
    }
    // Para o poller antes de apagar a pasta de perfil para não correr contra uma consulta em curso.
    await deps.onRemoved?.(existing);
    const removed = await deps.store.remove(id);
    deps.loginChecker.invalidate(removed.engine, removed.id);
    if (vault) await vault.forget(removed.id).catch((error: unknown) => request.log.warn({ err: error }, "não deu para apagar o login guardado da conta"));
    deps.record?.("conta_motor_removida", `Você removeu a conta "${removed.label}" do ${ENGINE_LABELS[removed.engine]}`, {
      accountId: removed.id,
      engine: removed.engine,
      label: removed.label,
    });
    return reply.code(204).send();
  });
}
