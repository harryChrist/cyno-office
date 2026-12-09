import { useEffect, type ReactNode } from "react";
import { useAuthStore } from "./authStore";
import { returnTarget } from "./authView";
import { LoginScreen } from "./LoginScreen";
import { SetupScreen } from "./SetupScreen";

/**
 * Porta do app: consulta /api/auth/status antes de tudo. Com senha e sem sessão mostra o login em
 * tela cheia; só com a sessão válida (ou sem senha) monta o app (e com ele o WebSocket e os stores).
 */
export function AuthGate({ children }: { children: ReactNode }) {
  const gate = useAuthStore((state) => state.gate);
  const confirmed = useAuthStore((state) => state.confirmed);
  const target = confirmed && gate === "ready" ? returnTarget(window.location.search, window.location.origin) : null;
  useEffect(() => {
    void useAuthStore.getState().boot();
  }, []);
  // Veio de um endereço aberto sem sessão (a volta de um login, o link de um arquivo): segue para ele.
  useEffect(() => {
    if (target) window.location.replace(target);
  }, [target]);
  if (gate === "checking" || target) return null;
  if (gate === "setup") return <SetupScreen />;
  if (gate === "login") return <LoginScreen />;
  return <>{children}</>;
}
