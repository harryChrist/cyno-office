import type { AccountEngine, EngineAccountView } from "@cyno/shared";
import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { api, ApiRequestError, describeError } from "../../api/client";
import { accountsReducer, INITIAL_ACCOUNTS_STATE } from "./engineAccountsView";

export type EngineAccountsHook = {
  accounts: EngineAccountView[] | null;
  loading: boolean;
  error: string | null;
  /** O servidor ainda não tem as rotas de contas (404): a tela mostra um aviso curto em vez de erro. */
  unavailable: boolean;
  /** Motores com um login só para todas as contas neste servidor (o Antigravity no Windows). */
  singleLogin: AccountEngine[];
  /** Dos `singleLogin`, os que trocam de conta pelo login guardado de cada uma (o Antigravity no Windows). */
  loginSwap: AccountEngine[];
  refresh: () => Promise<void>;
  createAccount: (engine: AccountEngine, label: string) => Promise<EngineAccountView>;
  renameAccount: (id: string, label: string) => Promise<EngineAccountView>;
  deleteAccount: (id: string) => Promise<void>;
  /** Passa o motor para esta conta (a dos agentes sem conta própria). */
  activateAccount: (engine: AccountEngine, id: string) => Promise<void>;
};

/**
 * Estado das contas dos motores (Claude Code e Antigravity) em Configurações.
 * Carrega uma vez ao montar e recarrega a lista após cada ação para manter `loggedIn` em dia.
 */
export function useEngineAccounts(): EngineAccountsHook {
  const [state, dispatch] = useReducer(accountsReducer, INITIAL_ACCOUNTS_STATE);
  const alive = useRef(true);
  const [unavailable, setUnavailable] = useState(false);
  const [singleLogin, setSingleLogin] = useState<AccountEngine[]>([]);
  const [loginSwap, setLoginSwap] = useState<AccountEngine[]>([]);

  const load = useCallback(async (showLoading: boolean) => {
    if (showLoading) dispatch({ type: "loading" });
    try {
      const response = await api.listEngineAccounts();
      if (!alive.current) return;
      dispatch({ type: "loaded", accounts: response.accounts });
      setSingleLogin(response.singleLogin ?? []);
      setLoginSwap(response.loginSwap ?? []);
    } catch (failure) {
      if (!alive.current) return;
      if (failure instanceof ApiRequestError && failure.status === 404) setUnavailable(true);
      else dispatch({ type: "error", error: describeError(failure) });
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    void api.listEngineAccounts().then(
      (response) => {
        if (!alive.current) return;
        dispatch({ type: "loaded", accounts: response.accounts });
        setSingleLogin(response.singleLogin ?? []);
      setLoginSwap(response.loginSwap ?? []);
        setLoginSwap(response.loginSwap ?? []);
      },
      (failure: unknown) => {
        if (!alive.current) return;
        if (failure instanceof ApiRequestError && failure.status === 404) setUnavailable(true);
        else dispatch({ type: "error", error: describeError(failure) });
      },
    );
    return () => {
      alive.current = false;
    };
  }, []);

  const refresh = useCallback(() => load(true), [load]);

  const createAccount = useCallback(
    async (engine: AccountEngine, label: string): Promise<EngineAccountView> => {
      const { account } = await api.createEngineAccount({ engine, label });
      if (alive.current) dispatch({ type: "created", account });
      await load(false);
      return account;
    },
    [load],
  );

  const renameAccount = useCallback(
    async (id: string, label: string): Promise<EngineAccountView> => {
      const { account } = await api.renameEngineAccount(id, { label });
      if (alive.current) dispatch({ type: "renamed", account });
      await load(false);
      return account;
    },
    [load],
  );

  const deleteAccount = useCallback(
    async (id: string): Promise<void> => {
      await api.deleteEngineAccount(id);
      if (alive.current) dispatch({ type: "deleted", id });
      await load(false);
    },
    [load],
  );

  const activateAccount = useCallback(async (engine: AccountEngine, id: string): Promise<void> => {
    const response = await api.setActiveEngineAccount({ engine, id });
    if (alive.current) dispatch({ type: "loaded", accounts: response.accounts });
  }, []);

  return {
    accounts: state.accounts,
    loading: state.loading,
    error: state.error,
    unavailable,
    singleLogin,
    loginSwap,
    refresh,
    createAccount,
    renameAccount,
    deleteAccount,
    activateAccount,
  };
}
