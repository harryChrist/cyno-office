import { agentAccountId, ENGINE_LABELS, isAccountEngine, type AccountEngine, type Agent, type AgentEngine, type EngineAccount } from "@cyno/shared";
import { isWindows } from "../../platform/os";
import type { EngineAccountStore } from "./account-store";

/**
 * A conta de motor de cada agente (Claude Code e Antigravity): o que a API aceita e o ambiente de cada subida.
 * `platform` é injetável para os testes passarem pelo caminho do Windows em qualquer máquina.
 */
export type AgentAccounts = {
  store: Pick<EngineAccountStore, "get" | "profileEnv"> & Partial<Pick<EngineAccountStore, "activeId">>;
  platform?: NodeJS.Platform;
};

/** Motores com um login só para todos os perfis nesta plataforma: o `agy` no Windows guarda o login no Gerenciador de Credenciais. */
export function singleLoginEngines(platform: NodeJS.Platform = process.platform): AccountEngine[] {
  return isWindows(platform) ? ["gemini"] : [];
}

export const SINGLE_LOGIN_ERROR =
  "No Windows o Antigravity guarda um login só para todas as contas (no Gerenciador de Credenciais): os agentes dele usam sempre a conta padrão.";

/** Por que a conta `accountId` não serve para um agente do motor `engine` (undefined = serve). */
export function agentAccountError(engine: AgentEngine | undefined, accountId: string, accounts: AgentAccounts | undefined): string | undefined {
  const motor = engine ?? "mock";
  if (!isAccountEngine(motor)) return `O motor ${ENGINE_LABELS[motor]} não tem contas extras: o agente usa a conta padrão.`;
  if (singleLoginEngines(accounts?.platform).includes(motor)) return SINGLE_LOGIN_ERROR;
  const account = accounts?.store.get(accountId);
  if (!account || account.engine !== motor) return `Conta "${accountId}" não encontrada no ${ENGINE_LABELS[motor]}.`;
  return undefined;
}

/**
 * A conta desta subida do agente (nada = a padrão). Uma conta que sumiu, de outro motor ou que a plataforma não deixa
 * usar cai na padrão com `warning` (para o log): o agente nunca deixa de subir por causa da conta.
 */
export function agentAccountFor(
  agent: Pick<Agent, "engine" | "account">,
  accounts: AgentAccounts | undefined,
): { account?: EngineAccount; profileEnv?: Record<string, string>; warning?: string } {
  const engine = agent.engine;
  if (!engine || !isAccountEngine(engine)) return {};
  const single = singleLoginEngines(accounts?.platform).includes(engine);
  // Sem conta própria vale a conta em uso do motor.
  const id = agentAccountId(agent.account) ?? (single ? undefined : accounts?.store.activeId?.(engine));
  if (!id) return {};
  if (single) return { warning: `${SINGLE_LOGIN_ERROR} A conta "${id}" gravada no agente fica de lado.` };
  const account = accounts?.store.get(id);
  if (!accounts || !account || account.engine !== engine) return { warning: `A conta "${id}" do agente não existe mais no ${ENGINE_LABELS[engine]}: ele sobe com a conta padrão.` };
  return { account, profileEnv: accounts.store.profileEnv(account) };
}
