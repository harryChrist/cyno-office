import { isAccountEngine, type AgentEngine, type EngineAccountsResponse } from "@cyno/shared";
import { useEffect, useState } from "react";
import { api } from "../api/client";
import { Field } from "./widgets";

export type AgentAccountChoices = { options: { value: string; label: string }[]; note?: string };

/** Antigravity no Windows: o `agy` guarda um login só (no Gerenciador de Credenciais), o da conta em uso. */
export const SINGLE_LOGIN_NOTE = "No Windows o Antigravity usa uma conta por vez para todos os agentes: troque a conta em uso em Configurações > Motores.";

/**
 * As opções do seletor "Conta" de um agente ("Padrão" primeiro). undefined = o campo não aparece: motor sem contas
 * extras, ou nenhuma além da padrão (e nada escolhido). Uma conta escolhida que sumiu continua na lista, avisando.
 */
export function agentAccountChoices(response: EngineAccountsResponse | undefined, engine: AgentEngine, current: string): AgentAccountChoices | undefined {
  if (!response || !isAccountEngine(engine)) return undefined;
  const extras = response.accounts.filter((account) => account.engine === engine && !account.isDefault);
  if (extras.length === 0 && !current) return undefined;
  const single = response.singleLogin?.includes(engine) === true;
  const offered = single ? [] : extras.map((account) => ({ value: account.id, label: account.loggedIn ? account.label : `${account.label} (sem login)` }));
  const stale = current && !offered.some((option) => option.value === current) ? [{ value: current, label: single ? `${current} (não vale no Windows: usa a conta em uso)` : `${current} (não existe mais: usa a padrão)` }] : [];
  return { options: [{ value: "", label: "Padrão" }, ...offered, ...stale], ...(single ? { note: SINGLE_LOGIN_NOTE } : {}) };
}

/** As contas dos motores, pedidas uma vez por formulário (sem as rotas de contas, nada: o campo não aparece). */
function useAccounts(): EngineAccountsResponse | undefined {
  const [response, setResponse] = useState<EngineAccountsResponse | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    api.listEngineAccounts().then(
      (data) => {
        if (alive) setResponse(data);
      },
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, []);
  return response;
}

/** "Conta" do agente (Claude Code e Antigravity): vazio = a conta padrão do motor. */
export function AgentAccountField({ engine, value, onChange, testIdPrefix = "agent-edit" }: { engine: AgentEngine; value: string; onChange: (account: string) => void; testIdPrefix?: string }) {
  const choices = agentAccountChoices(useAccounts(), engine, value);
  if (!choices) return null;
  return (
    <Field label="Conta" hint={choices.note ?? "Padrão = a conta em que o motor entrou neste computador. As outras ficam em Configurações › Motores."}>
      {(props) => (
        <select {...props} className="ui-input" value={value} onChange={(e) => onChange(e.currentTarget.value)} data-testid={`${testIdPrefix}-account`}>
          {choices.options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}
