import { CYNO_PREVIEW_PAGE as PREVIEW_PAGE, type CynoConversationPreview, type CynoConversationView } from "@cyno/shared";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api, describeError } from "../../api/client";
import { clockLabel } from "../../agentWork/timelineView";
import { useCynoStore } from "../../store/cynoStore";
import { groupConversations, providerLabel } from "./conversationsLogic";

/** O botão "Conversas" do cabeçalho: abre o painel (que fica escondido até pedirem). */
export function ConversationsButton({ className = "ui-button ui-button--ghost cyno-new cyno-city-btn" }: { className?: string }) {
  const conversations = useCynoStore((state) => state.conversations);
  const open = useCynoStore((state) => state.conversationsOpen);
  const setOpen = useCynoStore((state) => state.setConversationsOpen);
  const count = conversations.filter((item) => !item.empty).length;
  // Ponto no botão: alguma outra conversa tem novidade ou está trabalhando.
  const others = conversations.filter((item) => !item.active);
  const news = others.some((item) => item.unread);
  const running = others.some((item) => item.working);
  const note = news ? "há novidade em outra conversa" : running ? "outra conversa está trabalhando" : "";
  return (
    <button type="button" className={className} aria-expanded={open} aria-haspopup="dialog" aria-label={`${count > 1 ? `Conversas (${count})` : "Conversas"}${note ? `: ${note}` : ""}`} onClick={() => setOpen(!open)} title={note ? `Conversas do Cyno: ${note}` : "Conversas do Cyno"} data-testid="cyno-convs">
      <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
        <path d="M4 5h16v11H9l-5 4V5z" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <span className="cyno-btn__label">Conversas</span>
      {count > 1 && <span className="cyno-convs__count">{count}</span>}
      {note && <span className={`cyno-convs__dot${news ? " cyno-convs__dot--news" : ""}`} aria-hidden="true" data-testid="cyno-convs-note" />}
    </button>
  );
}

function Badge({ provider }: { provider: string | undefined }) {
  const label = providerLabel(provider);
  return label ? <span className={`cyno-convs__eng${provider === "gemini" ? " cyno-convs__eng--agy" : ""}`}>{label}</span> : null;
}

/** A pré-visualização da conversa escolhida (as últimas falas, sem abri-la) com Continuar, Renomear e Tirar da lista. */
function Pane({ item, now, onContinue }: { item: CynoConversationView; now: Date; onContinue: () => Promise<void> }) {
  const rename = useCynoStore((state) => state.renameConversation);
  const remove = useCynoStore((state) => state.deleteConversation);
  const [messages, setMessages] = useState<CynoConversationPreview["messages"] | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  // Abre no fim (as falas mais recentes); quem sobe até perto do topo busca as anteriores, e a leitura não pula.
  const stick = useRef(true);
  const keepFromBottom = useRef<number | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(item.title);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  // O painel remonta esta parte a cada conversa escolhida (`key`), então o estado já começa limpo.
  useEffect(() => {
    let alive = true;
    api.cynoConversationPreview(item.id).then(
      (next) => {
        if (!alive) return;
        setMessages(next.messages);
        setHasMore(next.hasMore);
      },
      (error: unknown) => alive && setFailed(describeError(error)),
    );
    return () => {
      alive = false;
    };
  }, [item.id]);

  const loadMore = useCallback(async () => {
    const element = scroller.current;
    const oldest = messages?.[0];
    if (!element || !oldest || !hasMore || loadingMore) return;
    keepFromBottom.current = element.scrollHeight - element.scrollTop;
    setLoadingMore(true);
    try {
      const page = await api.cynoConversationPreview(item.id, oldest.id, PREVIEW_PAGE);
      setMessages((current) => [...page.messages, ...(current ?? [])]);
      setHasMore(page.hasMore);
    } catch (error) {
      keepFromBottom.current = null;
      setFailed(describeError(error));
    } finally {
      setLoadingMore(false);
    }
  }, [item.id, messages, hasMore, loadingMore]);

  useLayoutEffect(() => {
    const element = scroller.current;
    if (!element) return;
    if (keepFromBottom.current !== null && !loadingMore) {
      element.scrollTop = element.scrollHeight - keepFromBottom.current;
      keepFromBottom.current = null;
    } else if (stick.current) element.scrollTop = element.scrollHeight;
  });

  // Poucas falas e sem barra de rolagem: ninguém consegue subir, então busca as anteriores até encher (ou acabar).
  useEffect(() => {
    const element = scroller.current;
    if (!element || !messages || !hasMore || loadingMore) return;
    if (element.scrollHeight > element.clientHeight + 8) return;
    const timer = window.setTimeout(() => void loadMore(), 0);
    return () => window.clearTimeout(timer);
  }, [messages, hasMore, loadingMore, loadMore]);

  const onScroll = () => {
    const element = scroller.current;
    if (!element) return;
    stick.current = element.scrollHeight - element.scrollTop - element.clientHeight < 48;
    if (element.scrollTop < 80) void loadMore();
  };

  const saveTitle = async () => {
    const title = draft.trim();
    if (!title || title === item.title) return setEditing(false);
    setBusy(true);
    if (await rename(item.id, title)) setEditing(false);
    setBusy(false);
  };

  return (
    <section className="cyno-convs__pane" aria-label="Pré-visualização da conversa" data-testid="cyno-conv-pane">
      <header className="cyno-convs__pane-head">
        {editing ? (
          <form
            className="cyno-convs__rename"
            onSubmit={(event) => {
              event.preventDefault();
              void saveTitle();
            }}
          >
            <input className="cyno-convs__input" value={draft} maxLength={80} onChange={(event) => setDraft(event.currentTarget.value)} aria-label="Novo nome da conversa" autoFocus data-testid="cyno-conv-rename-input" />
            <button type="submit" className="ui-button cyno-solid" disabled={busy || !draft.trim()}>
              Salvar
            </button>
            <button type="button" className="ui-button ui-button--ghost" onClick={() => setEditing(false)}>
              Cancelar
            </button>
          </form>
        ) : (
          <>
            <h3 className="cyno-convs__pane-title">{item.title}</h3>
            <button type="button" className="cyno-convs__icon" onClick={() => {
                setDraft(item.title);
                setEditing(true);
              }}
              aria-label="Renomear conversa" title="Renomear" data-testid="cyno-conv-rename">
              <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
                <path d="M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
          </>
        )}
      </header>
      <div className="cyno-convs__pane-meta">
        <Badge provider={item.provider} />
        <span>última fala {clockLabel(item.updatedAt, now)}</span>
        {item.working && <span>trabalhando agora</span>}
      </div>

      <div ref={scroller} className="cyno-convs__msgs" onScroll={onScroll} data-testid="cyno-conv-msgs">
        {failed && <p className="cyno-convs__none">{failed}</p>}
        {!failed && !messages && <p className="cyno-convs__none">Carregando…</p>}
        {messages?.length === 0 && <p className="cyno-convs__none">Sem falas guardadas.</p>}
        {messages && messages.length > 0 && (
          <p className="cyno-convs__older" aria-live="polite" data-testid="cyno-conv-older">
            {loadingMore ? "Carregando falas anteriores…" : hasMore ? "Role para cima para ver mais" : "Início da conversa"}
          </p>
        )}
        {messages?.map((message) => (
          <div key={message.id} className={`cyno-convs__bubble cyno-convs__bubble--${message.from}`}>
            {message.text}
          </div>
        ))}
      </div>

      <footer className="cyno-convs__foot">
        {confirming ? (
          <span className="cyno-convs__confirm" role="group" aria-label="Confirmar tirar da lista">
            <span>Tirar da lista? O histórico da CLI continua no disco.</span>
            <button type="button" className="ui-button ui-button--ghost" onClick={() => setConfirming(false)}>
              Não
            </button>
            <button
              type="button"
              className="ui-button cyno-solid"
              disabled={busy}
              onClick={() => {
                setBusy(true);
                void remove(item.id).finally(() => setBusy(false));
              }}
              data-testid="cyno-conv-delete-confirm"
            >
              Tirar
            </button>
          </span>
        ) : (
          <>
            <button type="button" className="ui-button cyno-solid" disabled={item.active || busy} onClick={() => void onContinue()} data-testid="cyno-conv-continue">
              {item.active ? "Conversa aberta" : "Continuar esta conversa"}
            </button>
            {!item.active && !item.working && (
              <button type="button" className="cyno-convs__icon cyno-convs__icon--danger" onClick={() => setConfirming(true)} aria-label="Tirar da lista" title="Tirar da lista" data-testid="cyno-conv-delete">
                <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
                  <path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
            )}
            <span className="cyno-convs__foot-note">{item.active ? "É a que está no chat agora." : "Retoma a sessão da CLI dela."}</span>
          </>
        )}
      </footer>
    </section>
  );
}

/**
 * O painel "Conversas": lista com busca, agrupada por dia, e a pré-visualização da escolhida. Fica escondido até o botão
 * "Conversas" (ou o "Ver todas" da tela inicial) abri-lo; escolher uma conversa o fecha. Fecha com Esc ou clicando fora.
 */
export function ConversationsPanel({ now }: { now: Date }) {
  const open = useCynoStore((state) => state.conversationsOpen);
  return open ? <PanelBody now={now} /> : null;
}

/** O painel aberto: monta quando abre e some quando fecha, então a busca e a escolha sempre começam do zero. */
function PanelBody({ now }: { now: Date }) {
  const setOpen = useCynoStore((state) => state.setConversationsOpen);
  const conversations = useCynoStore((state) => state.conversations);
  const openConversation = useCynoStore((state) => state.openConversation);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const groups = useMemo(() => groupConversations(conversations, query, now), [conversations, query, now]);
  const visible = groups.flatMap((group) => group.items);
  const current = visible.find((item) => item.id === selected) ?? visible.find((item) => item.active) ?? visible[0];

  useEffect(() => {
    searchRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [setOpen]);

  const onContinue = async () => {
    if (current && (await openConversation(current.id))) setOpen(false);
  };

  return createPortal(
    <div className="cyno-convs__veil" onMouseDown={(event) => event.target === event.currentTarget && setOpen(false)} data-testid="cyno-convs-veil">
      <div className="cyno-convs__panel" role="dialog" aria-modal="true" aria-label="Conversas do Cyno" data-testid="cyno-convs-pop">
        <aside className="cyno-convs__side">
          <div className="cyno-convs__top">
            <h2 className="cyno-convs__heading">Conversas</h2>
            <button type="button" className="cyno-convs__icon" onClick={() => setOpen(false)} aria-label="Fechar" title="Fechar (Esc)" data-testid="cyno-convs-close">
              <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
                <path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
              </svg>
            </button>
          </div>
          <input ref={searchRef} className="cyno-convs__input" type="search" value={query} onChange={(event) => setQuery(event.currentTarget.value)} placeholder="Buscar conversas" aria-label="Buscar conversas" data-testid="cyno-convs-search" />
          <div className="cyno-convs__list" role="listbox" aria-label="Conversas">
            {groups.length === 0 && <p className="cyno-convs__none">{query ? "Nada encontrado." : "Ainda não há conversas. Fale com o Cyno para começar uma."}</p>}
            {groups.map((group) => (
              <div key={group.id}>
                <p className="cyno-convs__group">{group.label}</p>
                {group.items.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    role="option"
                    aria-selected={item.id === current?.id}
                    className={`cyno-convs__item${item.id === current?.id ? " cyno-convs__item--on" : ""}`}
                    onClick={() => setSelected(item.id)}
                    onDoubleClick={() => item.id === current?.id && void onContinue()}
                    data-testid="cyno-conv-item"
                  >
                    {item.working && <span className="cyno-convs__dot" title="Trabalhando" />}
                    {item.unread && <span className="cyno-convs__new">novo</span>}
                    <span className="cyno-convs__title">{item.title}</span>
                    <Badge provider={item.provider} />
                    <span className="cyno-convs__time">{item.active ? "aberta" : clockLabel(item.updatedAt, now)}</span>
                  </button>
                ))}
              </div>
            ))}
          </div>
        </aside>
        {current ? <Pane key={current.id} item={current} now={now} onContinue={onContinue} /> : <section className="cyno-convs__pane cyno-convs__pane--empty">Escolha uma conversa para ver as últimas falas.</section>}
      </div>
    </div>,
    document.body,
  );
}
