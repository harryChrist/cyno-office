import type { CynoConversationView } from "@cyno/shared";

/** Grupos da lista de conversas, do mais recente ao mais antigo. */
export type ConversationGroupId = "hoje" | "ontem" | "semana" | "antes";

export const CONVERSATION_GROUP_LABELS: Record<ConversationGroupId, string> = { hoje: "Hoje", ontem: "Ontem", semana: "Esta semana", antes: "Antes" };

const DAY_MS = 24 * 60 * 60_000;
const startOfDay = (time: number) => {
  const date = new Date(time);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
};

/** Em que grupo a conversa cai, pela data da última fala (dias do relógio local: "ontem" é o dia anterior, não 24 h atrás). */
export function conversationGroup(updatedAt: string, now: Date): ConversationGroupId {
  const days = Math.round((startOfDay(now.getTime()) - startOfDay(Date.parse(updatedAt))) / DAY_MS);
  if (days <= 0) return "hoje";
  if (days === 1) return "ontem";
  if (days < 7) return "semana";
  return "antes";
}

/** Texto da busca: sem acento nem maiúscula, para "mes" achar "Plano do mês". */
const fold = (text: string) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

/** Filtra pela busca (no título) e agrupa por dia, mantendo a ordem recebida. Grupos vazios não aparecem; conversa vazia nunca entra (não tem o que retomar). */
export function groupConversations(conversations: readonly CynoConversationView[], query: string, now: Date): { id: ConversationGroupId; label: string; items: CynoConversationView[] }[] {
  const needle = fold(query.trim());
  const groups = new Map<ConversationGroupId, CynoConversationView[]>();
  for (const item of conversations) {
    if (item.empty) continue;
    if (needle && !fold(item.title).includes(needle)) continue;
    const id = conversationGroup(item.updatedAt, now);
    groups.set(id, [...(groups.get(id) ?? []), item]);
  }
  return (["hoje", "ontem", "semana", "antes"] as const).flatMap((id) => (groups.has(id) ? [{ id, label: CONVERSATION_GROUP_LABELS[id], items: groups.get(id)! }] : []));
}

/** As conversas que a tela inicial oferece para continuar: as mais recentes com fala, a aberta fora (é a que a tela já mostra vazia). */
export function recentConversations(conversations: readonly CynoConversationView[], limit = 3): CynoConversationView[] {
  return conversations.filter((item) => !item.empty && !item.active).slice(0, limit);
}

/** O nome do motor como a tela mostra. */
export function providerLabel(provider: string | undefined): string | undefined {
  if (provider === "claude") return "Claude";
  if (provider === "gemini") return "Antigravity";
  return provider;
}
