import { isComponentBusy, type CynoComponent, type EngineStatus, type PackageManager } from "@cyno/shared";

/** Textos e contas da tela "Preparando o Cyno" (e da seção Componentes das Configurações). */

export const MANAGER_LABELS: Record<PackageManager, string> = { apt: "Ubuntu e Debian", dnf: "Fedora", pacman: "Arch", brew: "Homebrew", any: "" };

export const megabytes = (bytes: number): string => `${Math.round(bytes / 1_000_000)} MB`;

export function progressPercent(component: CynoComponent): number {
  if (!component.downloadBytes) return 0;
  return Math.min(100, Math.floor(((component.receivedBytes ?? 0) / component.downloadBytes) * 100));
}

export function componentSize(component: CynoComponent): string | undefined {
  if (component.method !== "download" || !component.downloadBytes) return undefined;
  const disk = component.diskBytes ?? 0;
  // Tamanho no disco ainda não medido (o catálogo traz 1): só o do download.
  return `${megabytes(component.downloadBytes)} para baixar de ${component.from}${disk >= 1_000_000 ? ` · ocupa ${megabytes(disk)} no disco` : ""}`;
}

export function componentStatus(component: CynoComponent): string {
  switch (component.state) {
    case "ready":
      if (component.source !== "system") return "Pronto";
      return component.version ? `Já está no computador (versão ${component.version})` : "Já está no computador";
    case "downloading":
      return `Baixando… ${progressPercent(component)}% (${megabytes(component.receivedBytes ?? 0)} de ${megabytes(component.downloadBytes ?? 0)})`;
    case "verifying":
      return "Conferindo o arquivo…";
    case "extracting":
      return "Descompactando…";
    case "error":
      return `Não deu certo: ${component.error ?? "tente de novo"}`;
    case "missing":
      return component.method === "download" ? "Falta baixar" : "Falta instalar: rode o comando e confira de novo";
  }
}

/** Falta algo necessário: é o que abre a tela sozinha. */
export const needsPreparing = (components: readonly CynoComponent[]): boolean => components.some((component) => component.level === "required" && component.state !== "ready");

/** O que "Baixar e preparar" baixa: o que o app sabe baixar, falta e não foi desmarcado (o necessário não se desmarca). */
export function pendingDownloads(components: readonly CynoComponent[], unchecked: ReadonlySet<string> = new Set()): CynoComponent[] {
  return components.filter((component) => component.method === "download" && (component.state === "missing" || component.state === "error") && (component.level === "required" || !unchecked.has(component.id)));
}

/** O que a tela oferece: baixar (ou tentar de novo), esperar o download, esperar o dono rodar um comando, ou entrar. */
export function prepareStep(components: readonly CynoComponent[], unchecked: ReadonlySet<string> = new Set()): "download" | "retry" | "busy" | "waiting" | "done" {
  if (components.some((component) => isComponentBusy(component.state))) return "busy";
  const pending = pendingDownloads(components, unchecked);
  if (pending.some((component) => component.state === "error")) return "retry";
  if (pending.length > 0) return "download";
  return needsPreparing(components) ? "waiting" : "done";
}

/** Os motores de assinatura (Claude Code e Antigravity) e se algum já está instalado. */
export function engineSummary(statuses: readonly EngineStatus[]): { line: string; found: boolean } {
  const main = statuses.filter((status) => status.id === "claude" || status.id === "gemini");
  return {
    line: main.map((status) => `${status.label}: ${status.state === "not_installed" ? "não encontrado" : "instalado"}`).join(" · "),
    found: statuses.some((status) => status.supported && status.state !== "not_installed"),
  };
}
