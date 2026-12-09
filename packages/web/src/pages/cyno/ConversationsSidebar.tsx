import type { CynoConversationView } from "@cyno/shared";
import { create } from "zustand";
import { useCynoStore } from "../../store/cynoStore";
import { groupConversations } from "./conversationsLogic";

const STORAGE_KEY = "cyno.conversas.recolhida";

const readCollapsed = () => {
  try {
    return localStorage.getItem(STORAGE_KEY) === "1";
  } catch {
    return false;
  }
};

/** Recolhida ou aberta: a coluna e o botão do cabeçalho que a traz de volta olham o mesmo lugar. */
const useCollapsed = create<{ collapsed: boolean; toggle: () => void }>()((set, get) => ({
  collapsed: readCollapsed(),
  toggle: () => {
    const next = !get().collapsed;
    set({ collapsed: next });
    try {
      localStorage.setItem(STORAGE_KEY, next ? "1" : "0");
    } catch {
      // Sem armazenamento (modo privado): a escolha vale só até recarregar.
    }
  },
}));

function ToggleButton({ collapsed, onClick, testId }: { collapsed: boolean; onClick: () => void; testId: string }) {
  const label = collapsed ? "Mostrar as conversas" : "Recolher as conversas";
  return (
    <button type="button" className="cyno-convs__icon cyno-hist__toggle" onClick={onClick} aria-expanded={!collapsed} aria-label={label} data-tip={label} data-testid={testId}>
      <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
        <path d="M4 5h16v14H4zM9 5v14" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
      </svg>
    </button>
  );
}

/** No cabeçalho, só com a coluna recolhida: o botão que a mostra de novo (recolhida, ela não ocupa espaço nenhum). */
export function ConversationsOpener() {
  const { collapsed, toggle } = useCollapsed();
  const any = useCynoStore((state) => state.conversations.some((item) => !item.empty));
  if (!collapsed || !any) return null;
  return <ToggleButton collapsed onClick={toggle} testId="cyno-hist-open" />;
}

function Item({ item, onOpen }: { item: CynoConversationView; onOpen: (id: string) => void }) {
  const title = item.title || "Conversa nova";
  const note = item.working ? "trabalhando" : item.unread ? "com novidade" : "";
  return (
    <button
      type="button"
      className={`cyno-hist__item${item.active ? " cyno-hist__item--on" : ""}${item.unread ? " cyno-hist__item--news" : ""}`}
      aria-current={item.active ? "true" : undefined}
      aria-label={note ? `${title}: ${note}` : title}
      title={title}
      onClick={() => {
        if (!item.active) onOpen(item.id);
      }}
      data-testid="cyno-hist-item"
    >
      <span className="cyno-hist__text">
        <span className="cyno-hist__title">{title}</span>
        {item.working && <span className="cyno-hist__state">trabalhando…</span>}
      </span>
      {item.working && <span className="cyno-convs__dot cyno-hist__pulse" aria-hidden="true" />}
      {item.unread && (
        <span className="cyno-convs__new" aria-hidden="true">
          novo
        </span>
      )}
    </button>
  );
}

/**
 * A coluna de conversas do Cyno, à esquerda do chat: "Nova conversa" e a lista por dia (a usada por último em cima),
 * com quem está trabalhando e quem tem novidade. Trocar não interrompe as outras. Sem nenhuma conversa, não aparece.
 */
export function ConversationsSidebar({ now, onNew }: { now: Date; onNew: () => void }) {
  const conversations = useCynoStore((state) => state.conversations);
  const state = useCynoStore((store) => store.state);
  const openConversation = useCynoStore((store) => store.openConversation);
  const setOpen = useCynoStore((store) => store.setConversationsOpen);
  const { collapsed, toggle } = useCollapsed();
  if (collapsed || !conversations.some((item) => !item.empty)) return null;
  const empty = conversations.find((item) => item.active && item.empty);
  const open = (id: string) => void openConversation(id);

  return (
    <aside className="cyno-hist" aria-label="Conversas do Cyno" data-testid="cyno-hist">
      <div className="cyno-hist__top">
        <h2 className="cyno-hist__heading">Conversas</h2>
        <ToggleButton collapsed={false} onClick={toggle} testId="cyno-hist-toggle" />
      </div>
      <button type="button" className="cyno-hist__new" onClick={onNew} disabled={!state || state.newConversation} data-testid="cyno-hist-new">
        <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
          <path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
        Nova conversa
      </button>
      <div className="cyno-hist__list">
        {empty && <Item item={empty} onOpen={open} />}
        {groupConversations(conversations, "", now).map((group) => (
          <div key={group.id} className="cyno-hist__group">
            <p className="cyno-hist__label">{group.label}</p>
            {group.items.map((item) => (
              <Item key={item.id} item={item} onOpen={open} />
            ))}
          </div>
        ))}
      </div>
      <button type="button" className="cyno-hist__manage" onClick={() => setOpen(true)} data-testid="cyno-hist-manage">
        Buscar, renomear e tirar
      </button>
    </aside>
  );
}
