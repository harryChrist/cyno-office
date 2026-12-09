import type { AgentCommand } from "@cyno/shared";

/** De quanto em quanto tempo a lista de comandos é lida enquanto a página está aberta (ms). */
export const COMMANDS_POLL_MS = 4000;
/** Comandos de cada agente que o cartão mostra antes do "Ver mais". */
export const COMMANDS_PER_CARD = 5;

export type StatusTone = "live" | "ok" | "danger";

const COMMAND_TONES: Record<AgentCommand["status"], StatusTone> = { running: "live", ok: "ok", error: "danger" };
export const commandTone = (status: AgentCommand["status"]): StatusTone => COMMAND_TONES[status];

const COMMAND_LABELS: Record<AgentCommand["status"], string> = { running: "Rodando", ok: "Terminou", error: "Deu erro" };
export const commandStatusText = (status: AgentCommand["status"]): string => COMMAND_LABELS[status];

/** Duração curta de um comando já terminado ("120 ms", "3 s", "2 min"); vazio enquanto roda ou sem medida. */
export function commandDurationText(command: Pick<AgentCommand, "status" | "durationMs">): string {
  const ms = command.durationMs;
  if (command.status === "running" || ms === undefined) return "";
  if (ms < 1000) return `${ms} ms`;
  if (ms < 60_000) return `${Math.round(ms / 1000)} s`;
  const minutes = Math.floor(ms / 60_000);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")} min`;
}

/** "14:32" para hoje; "ontem 09:10" ou "12/11 09:10" para antes. */
export function commandTimeText(at: string, now: number): string {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return "";
  const hour = date.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  const day = (value: Date) => new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
  const diff = Math.round((day(new Date(now)) - day(date)) / 86_400_000);
  if (diff === 0) return hour;
  if (diff === 1) return `ontem ${hour}`;
  return `${date.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })} ${hour}`;
}

/** "agora", "há 5 min", "há 3 h" ou o dia: para o "último comando" do cartão do agente. */
export function sinceText(at: string, now: number): string {
  const ms = now - Date.parse(at);
  if (Number.isNaN(ms)) return "";
  if (ms < 45_000) return "agora";
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return `há ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `há ${hours} h`;
  return commandTimeText(at, now);
}

/** Primeira linha do comando, para a lista (o comando inteiro aparece ao abrir). */
export function commandHeadline(command: string): string {
  const first = command.split("\n").find((line) => line.trim()) ?? "";
  return first.trim();
}

/** Um cartão por agente: os comandos dele (mais novos primeiro) e os números do cabeçalho. */
export type AgentCommandGroup = {
  agentId: string;
  agentName: string;
  commands: AgentCommand[];
  running: number;
  errors: number;
  /** Quando o agente pediu o comando mais recente (ISO). */
  lastAt: string;
};

/** Agrupa por agente; o agente com o comando mais recente vem primeiro. Entrada: mais novos primeiro (como a API devolve). */
export function groupByAgent(commands: readonly AgentCommand[]): AgentCommandGroup[] {
  const groups = new Map<string, AgentCommandGroup>();
  for (const command of commands) {
    let group = groups.get(command.agentId);
    if (!group) {
      group = { agentId: command.agentId, agentName: command.agentName, commands: [], running: 0, errors: 0, lastAt: command.at };
      groups.set(command.agentId, group);
    }
    group.commands.push(command);
    if (command.status === "running") group.running += 1;
    if (command.status === "error") group.errors += 1;
    if (command.at > group.lastAt) group.lastAt = command.at;
  }
  return [...groups.values()].sort((a, b) => (a.lastAt < b.lastAt ? 1 : a.lastAt > b.lastAt ? -1 : a.agentName.localeCompare(b.agentName, "pt-BR")));
}

/** Sem acento e sem maiúsculas, para a busca. */
const fold = (text: string): string => text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Filtra pelo texto (no comando, na saída e no nome do agente, todas as palavras) e, se pedido, só os que deram erro. */
export function filterCommands(commands: readonly AgentCommand[], filters: { text: string; onlyErrors: boolean }): AgentCommand[] {
  const words = fold(filters.text).split(/\s+/).filter(Boolean);
  return commands.filter((command) => {
    if (filters.onlyErrors && command.status !== "error") return false;
    if (words.length === 0) return true;
    const haystack = fold(`${command.command}\n${command.output ?? ""}\n${command.agentName}`);
    return words.every((word) => haystack.includes(word));
  });
}
