import { CYNO_STATUS_LABELS, engineBlockLabel, type CynoLiveBlock, type CynoState, type WorkspaceProposal } from "@cyno/shared";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { cynoChatItems, cynoLivePhase, type CynoChatItem, type CynoLivePhase, type CynoWorkStep } from "../../agentWork/cynoChat";
import { clockLabel } from "../../agentWork/timelineView";
import { useCynoStore } from "../../store/cynoStore";
import { useFirstUseReviewStore } from "../../store/firstUseReviewStore";
import { useWorkspaceStore } from "../../store/workspaceStore";
import { DictationStatus, MicButton } from "../../dictation/MicButton";
import { useDictation } from "../../dictation/useDictation";
import { Markdown } from "../../ui/markdown/Markdown";
import { CynoPet } from "./CynoPet";
import { ConversationsButton, ConversationsPanel } from "./CynoConversations";
import { ConversationsOpener, ConversationsSidebar } from "./ConversationsSidebar";
import { AttachButton, PendingList, useAttachments } from "./attachments";
import { FilesButton, FilesLayer, MessageFiles } from "./files";
import { MessageMeta } from "./messageActions";
import { TooltipLayer } from "./tooltip";
import { CynoModelPicker } from "./CynoModelPicker";
import { ConfirmationCard, PendingDecisions, ProposalCard } from "./DecisionCards";
import { RequestCard } from "./RequestsPanel";
import { CynoSide, PanelButton, useSideCounts } from "./CynoSide";
import { loadSideTab, saveSideTab, type SideTabId } from "./cynoSideView";
import { FirstUseScreen } from "./firstUse/FirstUseScreen";
import { cynoScreenMode } from "./onboardingView";
import { JointCard } from "../joint/JointCard";
import { CityDialog } from "./CityDialog";
import { withViewTransition } from "./viewTransition";
import "./cynoRequests.css";
import "../../agentWork/maestroPanel.css";
import "./cyno.css";
import "./cynoSkin.css";

const STICK_PX = 64;
/** A que distância do topo o chat começa a buscar as falas anteriores. */
const OLDER_TRIGGER_PX = 200;
const noWiki = () => null;
const MAX_CHARS = 8000;

const SUGGESTIONS = ["Um post curto sobre café, com revisão", "O que está parado em cada workspace?", "Como estão os pedidos que você enviou?"];

/** O avatar do Cyno: o bichinho (cabeça no cabeçalho, corpo inteiro no estado vazio). */
function Orb({ status, size = "md" }: { status: CynoState["status"] | undefined; size?: "md" | "lg" }) {
  return <CynoPet status={status} size={size} />;
}

function StatusPill({ state, now }: { state: CynoState | null; now: Date }) {
  const status = state?.status ?? "sleeping";
  const label = state?.block ? engineBlockLabel(state.block, now.getTime()) : CYNO_STATUS_LABELS[status];
  const tone = state?.block ? "attention" : status;
  return (
    <span className={`cyno-status cyno-status--${tone}`} role="status" aria-live="polite" data-testid="cyno-status" data-status={status}>
      <span className="cyno-status__dot" aria-hidden="true" />
      {state?.block ? `Cyno ${label}` : label}
    </span>
  );
}

function Step({ step, now }: { step: CynoWorkStep; now: Date }) {
  return (
    <li className={`cyno-step cyno-step--${step.tone}${step.running ? " cyno-step--running" : ""}`} data-kind={step.kind} data-testid="cyno-step">
      <span className="cyno-step__icon" aria-hidden="true">
        {step.running ? <span className="cyno-spinner" /> : step.kind === "tool" ? "⌕" : "·"}
      </span>
      <span className="cyno-step__body">
        <span className="cyno-step__label">{step.label}</span>
        {step.detail && <span className="cyno-step__detail">{step.detail}</span>}
      </span>
      <time className="cyno-step__time" dateTime={step.at}>
        {clockLabel(step.at, now)}
      </time>
    </li>
  );
}

/** O trabalho do Cyno entre a fala e a resposta: aberto e ao vivo enquanto trabalha, recolhido depois. */
function Work({ item, now }: { item: Extract<CynoChatItem, { kind: "work" }>; now: Date }) {
  const tools = item.steps.filter((step) => step.kind === "tool").length;
  // Ao vivo, o cabeçalho diz o que está acontecendo agora: a ferramenta que roda, ou "pensando" entre uma e outra.
  const running = item.steps.findLast((step) => step.running);
  const count = `${tools} ${tools === 1 ? "ferramenta" : "ferramentas"}`;
  const summary = item.live ? (running ? `${running.label} · ${count}` : tools > 0 ? `Pensando · ${count} até agora` : "Pensando…") : tools > 0 ? `Trabalhou · ${tools} ${tools === 1 ? "ferramenta" : "ferramentas"}` : "Trabalho do Cyno";
  return (
    <li className="cyno-work-item">
      <details className={`cyno-work${item.live ? " cyno-work--live" : ""}`} open={item.live} data-testid="cyno-work" data-live={item.live ? "true" : undefined}>
        <summary className="cyno-work__head">
          {item.live ? <span className="cyno-spinner" aria-hidden="true" /> : <span className="cyno-work__tick" aria-hidden="true">✓</span>}
          <span>{summary}</span>
        </summary>
        <ol className="cyno-steps">
          {item.steps.map((step) => (
            <Step key={step.id} step={step} now={now} />
          ))}
        </ol>
      </details>
    </li>
  );
}

/** O cartão do pedido que o Cyno enviou: o estado vem ao vivo da lista de pedidos. */
function RequestItem({ item }: { item: Extract<CynoChatItem, { kind: "request" }> }) {
  const view = useCynoStore((state) => state.requests.find((request) => request.projectId === item.projectId));
  return (
    <li className="cyno-request-item" data-testid="cyno-request">
      <RequestCard view={view} fallback={{ workspace: item.workspace, title: item.title }} />
    </li>
  );
}

/** O cartão do projeto conjunto no chat: o estado de cada parte vem ao vivo da lista de projetos conjuntos. */
function JointItem({ item }: { item: Extract<CynoChatItem, { kind: "joint" }> }) {
  return (
    <li className="cyno-joint-item" data-testid="cyno-joint">
      <JointCard jointId={item.jointId} fallbackTitle={item.title} />
    </li>
  );
}

/** O cartão de confirmação no chat: o estado ao vivo vem da lista de confirmações. */
function ConfirmationItem({ item }: { item: Extract<CynoChatItem, { kind: "confirmation" }> }) {
  const confirmation = useCynoStore((state) => state.confirmations.find((candidate) => candidate.id === item.confirmationId));
  return (
    <li className="cyno-decision-item" data-decision-id={item.confirmationId}>
      <ConfirmationCard confirmation={confirmation} />
    </li>
  );
}

function ProposalItem({ item, onAdjust }: { item: Extract<CynoChatItem, { kind: "proposal" }>; onAdjust: (proposal: WorkspaceProposal) => void }) {
  const proposal = useCynoStore((state) => state.proposals.find((candidate) => candidate.id === item.proposalId));
  return (
    <li className="cyno-decision-item" data-decision-id={item.proposalId}>
      <ProposalCard proposal={proposal} onAdjust={onAdjust} />
    </li>
  );
}

function Item({ item, now, onAdjust }: { item: CynoChatItem; now: Date; onAdjust: (proposal: WorkspaceProposal) => void }) {
  if (item.kind === "work") return <Work item={item} now={now} />;
  if (item.kind === "confirmation") return <ConfirmationItem item={item} />;
  if (item.kind === "proposal") return <ProposalItem item={item} onAdjust={onAdjust} />;
  if (item.kind === "request") return <RequestItem item={item} />;
  if (item.kind === "joint") return <JointItem item={item} />;
  if (item.kind === "ask") {
    return (
      <li className="cyno-ask-item" data-testid="cyno-ask">
        <span className="cyno-ask-item__tag">ask_cyno</span>
        <span className="cyno-ask-item__text">{item.text}</span>
      </li>
    );
  }
  const time = (
    <time className="mchat__time" dateTime={item.at}>
      {clockLabel(item.at, now)}
    </time>
  );
  if (item.kind === "notice") {
    return (
      <li className={`mchat__notice cyno-notice cyno-notice--${item.tone}`} data-testid="cyno-notice">
        {item.text} · {time}
      </li>
    );
  }
  return (
    <li className={`mchat__msg mchat__msg--${item.from}`} data-testid="cyno-message" data-from={item.from}>
      {item.from === "user" && item.attachments && <MessageFiles files={item.attachments} />}
      {(item.text || !item.attachments) && <div className="mchat__bubble">{item.from === "agent" ? <Markdown source={item.text} resolveWiki={noWiki} headingOffset={3} className="mchat__md" spacedBreaks /> : <p className="mchat__text">{item.text}</p>}</div>}
      {/* O que o Cyno criou vem depois do que ele disse; o que você anexou, antes. */}
      {item.from === "agent" && item.attachments && <MessageFiles files={item.attachments} />}
      <MessageMeta id={item.id} at={item.at} from={item.from} text={item.text}>
        {time}
      </MessageMeta>
    </li>
  );
}

const PHASE_LABELS: Record<CynoLivePhase["phase"], string> = { waking: "Acordando o Cyno", thinking: "Pensando", writing: "Escrevendo a resposta" };

const BLOCK_LABELS: Record<CynoLiveBlock["kind"], string> = { thinking: "Pensando", tool: "Usando uma ferramenta", result: "Lendo o retorno", text: "Escrevendo a resposta" };

/** O que está saindo no terminal agora (raciocínio resumido, ferramenta, retorno, resposta), sempre no fim. Some com o turno. */
function LiveFeed({ blocks }: { blocks: CynoLiveBlock[] }) {
  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (body.current) body.current.scrollTop = body.current.scrollHeight;
  });
  return (
    <div ref={body} className="cyno-term" aria-hidden="true" data-testid="cyno-live-feed">
      {blocks.map((block) => (
        <div key={block.id} className={`cyno-term__block cyno-term__block--${block.kind}`}>
          {block.title && <span className="cyno-term__title">{block.title}</span>}
          {block.text && <span className="cyno-term__text">{block.text}</span>}
        </div>
      ))}
    </div>
  );
}

/** O indicador ao vivo no fim do chat: o que o Cyno está fazendo, há quantos segundos o dono falou e a saída do terminal. */
function LiveStatus({ live, blocks }: { live: CynoLivePhase; blocks: CynoLiveBlock[] }) {
  const [tick, setTick] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setTick(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const seconds = live.since ? Math.max(0, Math.floor((tick - Date.parse(live.since)) / 1000)) : 0;
  const last = blocks.at(-1);
  return (
    <li className={`mchat__msg mchat__msg--agent${last ? " cyno-live-item" : ""}`} data-testid="cyno-thinking" data-phase={live.phase}>
      <div className="mchat__bubble mchat__bubble--thinking cyno-live" aria-live="polite">
        <span className="cyno-live__dots" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
        <span>{last ? BLOCK_LABELS[last.kind] : PHASE_LABELS[live.phase]}…</span>
        {live.since && seconds >= 3 && <span className="cyno-live__time">{seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}min ${String(seconds % 60).padStart(2, "0")}s`}</span>}
      </div>
      {last && <LiveFeed blocks={blocks} />}
    </li>
  );
}

function Empty({ state, onPick }: { state: CynoState | null; onPick: (text: string) => void }) {
  return (
    <div className="cyno-empty" data-testid="cyno-empty">
      <Orb status={state?.status} size="lg" />
      <h3 className="cyno-empty__title">Oi, eu sou o Cyno</h3>
      <p className="cyno-empty__text">Este bichinho é a minha cara por aqui. Fico acima de todos os workspaces. {state?.everStarted === false ? "Ainda estou dormindo. " : ""}Acordo quando você fala comigo e durmo de novo depois de um tempo parado; a conversa continua de onde parou.</p>
      <ul className="cyno-suggestions" aria-label="Sugestões">
        {SUGGESTIONS.map((text) => (
          <li key={text}>
            <button type="button" className="cyno-suggestion" onClick={() => onPick(text)}>
              {text}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** A caixa de mensagem: Enter envia, Shift+Enter quebra a linha. */
function Composer({ text, setText, inputRef, blocked, waking, away, onJump, onSent }: { text: string; setText: (text: string) => void; inputRef: RefObject<HTMLTextAreaElement | null>; blocked: boolean; waking: boolean; away: boolean; onJump: () => void; onSent: () => void }) {
  const inputId = useId();
  const send = useCynoStore((state) => state.send);
  const sending = useCynoStore((state) => state.sending);
  const error = useCynoStore((state) => state.error);
  const clearError = useCynoStore((state) => state.clearError);
  const attachments = useAttachments();
  const choice = useCynoStore((state) => state.state?.choice);
  const trimmed = text.trim();
  const canSend = (trimmed.length > 0 || attachments.ids.length > 0) && trimmed.length <= MAX_CHARS && !attachments.busy && !sending;
  // Ditado por voz: a fala só escreve na caixa (com o trecho interino ao vivo); enviar continua sendo do dono.
  const dictation = useDictation({ value: text, onChange: setText, inputRef });

  const submit = async () => {
    if (!canSend) return;
    dictation.cancel();
    // Ao enviar, a conversa volta a acompanhar o fim (mesmo que a pessoa tivesse rolado para cima).
    onSent();
    if (await send(trimmed, attachments.ids)) {
      setText("");
      attachments.clear();
    }
    inputRef.current?.focus();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    void submit();
  };
  return (
    <form
      className="cyno-compose"
      noValidate
      aria-label="Mensagem para o Cyno"
      data-dragging={attachments.dragging ? "true" : undefined}
      {...attachments.drop}
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <label htmlFor={inputId} className="sr-only">
        Mensagem para o Cyno
      </label>
      {away && (
        <button type="button" className="cyno-jump" onClick={onJump} aria-label="Ir para o fim da conversa" data-tip="Ir para o fim" data-testid="cyno-jump">
          <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
            <path d="M12 5v14M6 13l6 6 6-6" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      )}
      <PendingList attachments={attachments} />
      <div className="cyno-compose__box">
        <textarea
          ref={inputRef}
          id={inputId}
          className="cyno-compose__input"
          rows={1}
          value={text}
          maxLength={MAX_CHARS}
          placeholder="Mensagem para o Cyno…"
          onChange={(event) => {
            if (error) clearError();
            // Digitar encerra o ditado: o texto fica como a pessoa deixou.
            dictation.cancel();
            setText(event.currentTarget.value);
          }}
          onKeyDown={onKeyDown}
          onPaste={attachments.onPaste}
          data-testid="cyno-input"
        />
        <div className="cyno-bar">
        <AttachButton attachments={attachments} />
        {choice && <CynoModelPicker choice={choice} />}
        <span className="cyno-bar__gap" />
        <MicButton dictation={dictation} testId="cyno-mic" tooltip />
        <button type="submit" className="cyno-compose__send" disabled={!canSend} aria-label="Enviar" data-tip="Enviar" data-testid="cyno-send">
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
            <path d="M5 12h14M13 6l6 6-6 6" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <span className="cyno-compose__send-text">{sending ? "Enviando…" : "Enviar"}</span>
        </button>
        </div>
      </div>
      <DictationStatus dictation={dictation} className="cyno-compose__dictation" testId="cyno-dictation-status" />
      {error && (
        <p className="cyno-compose__error" role="alert" data-testid="cyno-error">
          {error}
        </p>
      )}
      <p className="cyno-compose__hint">
        <kbd>Enter</kbd> envia · <kbd>Shift</kbd>+<kbd>Enter</kbd> nova linha
        {waking ? " · acordando o Cyno…" : blocked ? " · a mensagem espera o motor voltar" : ""}
        {trimmed.length > MAX_CHARS * 0.8 && (
          <span className="cyno-compose__count" data-over={trimmed.length >= MAX_CHARS ? "true" : undefined}>
            {" "}
            · {trimmed.length}/{MAX_CHARS}
          </span>
        )}
      </p>
    </form>
  );
}

/** Um relógio que anda de minuto em minuto (as idades dos itens e "hoje 18h" não ficam velhos com a página aberta). */
function useNow(everyMs = 60_000): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), everyMs);
    return () => window.clearInterval(timer);
  }, [everyMs]);
  return now;
}

/**
 * Página inicial (`#/cyno`, fora dos workspaces). A conversa com o agente da plataforma ocupa a tela; Resumo,
 * Workspaces, Agenda, Mural e a Cidade ficam numa gaveta aberta pelo botão "Visão geral" do cabeçalho. Dentro de um
 * workspace nada muda: o chat do meio continua sendo do Maestro.
 */
export function CynoPage() {
  const state = useCynoStore((store) => store.state);
  const entries = useCynoStore((store) => store.entries);
  const loaded = useCynoStore((store) => store.loaded);
  const hasOlder = useCynoStore((store) => store.hasOlder);
  const loadingOlder = useCynoStore((store) => store.loadingOlder);
  const loadOlder = useCynoStore((store) => store.loadOlder);
  const socket = useCynoStore((store) => store.socket);
  const connect = useCynoStore((store) => store.connect);
  const newConversation = useCynoStore((store) => store.newConversation);
  const now = useNow();
  const loadCards = useCynoStore((store) => store.loadCards);
  const workspaces = useWorkspaceStore((store) => store.workspaces);
  const reviewMode = useFirstUseReviewStore((store) => store.active);
  const chatOpen = useFirstUseReviewStore((store) => store.chatOpen);
  const closeChat = useFirstUseReviewStore((store) => store.closeChat);
  const noWorkspaces = useCynoStore((store) => store.cardsLoaded && store.cards.length === 0);
  const counts = useSideCounts(now);
  const [tab, setTab] = useState<SideTabId>(loadSideTab);
  const [panelOpen, setPanelOpen] = useState(false);
  const panelButton = useRef<HTMLButtonElement>(null);
  const closePanel = useCallback(() => {
    setPanelOpen(false);
    panelButton.current?.focus();
  }, []);
  const picked = useRef(false);
  const [cityOpen, setCityOpen] = useState(false);
  const closeCity = useCallback(() => {
    setCityOpen(false);
    panelButton.current?.focus();
  }, []);
  const [draft, setDraft] = useState("");
  const inputRef = useRef<HTMLTextAreaElement>(null);
  // As sugestões do estado vazio escrevem no campo (enviar continua sendo do dono).
  const pick = (text: string) => {
    setDraft(text);
    inputRef.current?.focus();
  };

  // "Ajustar" na proposta: o ajuste é conversa (o Cyno gera uma versão nova).
  const adjust = (proposal: WorkspaceProposal) => pick(`Ajuste na proposta do workspace ${proposal.plan.name}: `);

  const working = state?.status === "working";
  const waking = state?.status === "waking";
  // Sem teto na tela: quanto aparece é o que o store carregou (as recentes e as páginas anteriores que a pessoa buscou rolando para cima).
  const items = useMemo(() => cynoChatItems(entries, working || waking, Number.POSITIVE_INFINITY), [entries, working, waking]);
  const liveBlocks = useCynoStore((store) => store.liveBlocks);
  const live = cynoLivePhase(items, working, waking, liveBlocks.length > 0);
  const conversationEmpty = items.length === 0 || Boolean(state?.newConversation);
  const activeConversation = useCynoStore((store) => store.conversations.find((item) => item.active)?.id);
  const sentFiles = useMemo(() => items.reduce((sum, item) => sum + (item.kind === "message" ? (item.attachments?.length ?? 0) : 0), 0), [items]);
  const workspaceCount = workspaces?.length ?? 0;
  const screenMode = cynoScreenMode({
    workspacesLoaded: workspaces !== null,
    workspaceCount,
    conversationLoaded: loaded,
    conversationEmpty,
    newConversationPending: Boolean(state?.newConversation),
    chatOpen,
    reviewMode,
  });

  useEffect(() => connect(), [connect]);
  // Passou a existir um workspace: o chat deixa de ficar aberto à força (se todos forem apagados depois, a boas-vindas volta).
  useEffect(() => {
    if (workspaceCount > 0) closeChat();
  }, [workspaceCount, closeChat]);
  useEffect(() => {
    void loadCards();
  }, [loadCards]);
  // Sem nenhum workspace, o painel abre direto na aba onde se cria o primeiro (a menos que o dono já tenha escolhido outra).
  useEffect(() => {
    if (noWorkspaces && !picked.current) setTab("workspaces");
  }, [noWorkspaces]);
  const chooseTab = (next: SideTabId) => {
    picked.current = true;
    setTab(next);
    saveSideTab(next);
  };
  const openCity = () => {
    setPanelOpen(false);
    setCityOpen(true);
  };

  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  // Distância até o fim de antes de buscar as falas anteriores: depois que elas entram no topo, a conversa volta a ficar
  // no mesmo ponto (sem pular), em vez de a tela ir parar no começo do que acabou de chegar.
  const keepFromBottom = useRef<number | null>(null);
  useLayoutEffect(() => {
    const element = scroller.current;
    if (!element) return;
    if (keepFromBottom.current !== null && !loadingOlder) {
      element.scrollTop = element.scrollHeight - keepFromBottom.current;
      keepFromBottom.current = null;
    } else if (stick.current) element.scrollTop = element.scrollHeight;
  });
  const requestOlder = () => {
    const element = scroller.current;
    if (!element || !hasOlder || loadingOlder) return;
    keepFromBottom.current = element.scrollHeight - element.scrollTop;
    void loadOlder();
  };
  // Poucas falas e sem barra de rolagem: ninguém consegue rolar até o topo, então busca as anteriores até encher a tela (ou acabar).
  useEffect(() => {
    const element = scroller.current;
    if (!element || !hasOlder || loadingOlder || !loaded) return;
    if (element.scrollHeight <= element.clientHeight + 8) {
      keepFromBottom.current = element.scrollHeight - element.scrollTop;
      void loadOlder();
    }
  }, [entries, hasOlder, loadingOlder, loaded, loadOlder]);
  // Rolou para cima: aparece o botão "ir para o fim" e a conversa para de descer sozinha.
  const [away, setAway] = useState(false);
  const onScroll = () => {
    const element = scroller.current;
    if (!element) return;
    stick.current = element.scrollHeight - element.scrollTop - element.clientHeight < STICK_PX;
    setAway(!stick.current);
    // Chegou perto do topo: busca a página anterior (a conversa abre só com as falas mais recentes).
    if (element.scrollTop < OLDER_TRIGGER_PX) requestOlder();
  };
  const jumpToEnd = () => {
    const element = scroller.current;
    if (!element) return;
    stick.current = true;
    setAway(false);
    element.scrollTo({ top: element.scrollHeight, behavior: "smooth" });
  };
  const followEnd = () => {
    stick.current = true;
    setAway(false);
  };
  // Abriu o chat no computador: o cursor já está na caixa (no celular não, para não subir o teclado sozinho).
  useEffect(() => {
    if (screenMode !== "chat") return;
    if (typeof window.matchMedia === "function" && !window.matchMedia("(pointer: fine)").matches) return;
    inputRef.current?.focus({ preventScroll: true });
  }, [screenMode]);

  const startNew = async () => {
    await newConversation();
    // Sem workspace, "Nova conversa" volta para a tela de boas-vindas (com a caixa subindo para o centro).
    withViewTransition(() => closeChat());
  };

  // O botão "Visão geral" e o que ele abre valem no chat e na tela de conversa nova.
  const overviewButton = <PanelButton counts={counts} open={panelOpen} onOpen={() => setPanelOpen(true)} buttonRef={panelButton} />;
  const overview = (
    <>
      {panelOpen && <CynoSide now={now} tab={tab} onTab={chooseTab} counts={counts} onClose={closePanel} onCity={openCity} />}
      {cityOpen && <CityDialog onClose={closeCity} />}
      <TooltipLayer />
    </>
  );

  if (screenMode === "first-use") {
    return (
      <section className="page page--fill cyno cyno--first-use" aria-label="Cyno" data-testid="cyno-page">
        <div className="cyno-shell cyno-shell--first">
          <ConversationsSidebar now={now} onNew={() => void startNew()} />
          <div className="cyno-shell__main">
            {/* Sem nenhum workspace não há o que ver: a primeira tela de quem instalou fica só com a conversa. */}
            <FirstUseScreen state={state} now={now} tools={workspaceCount > 0 ? overviewButton : null} />
          </div>
        </div>
        {overview}
        <ConversationsPanel now={now} />
      </section>
    );
  }

  if (screenMode === "loading") {
    return (
      <section className="page page--fill cyno cyno--loading" aria-label="Cyno" data-testid="cyno-page">
        <p className="cyno-loading" role="status">
          {socket === "reconnecting" ? "Reconectando…" : "Carregando…"}
        </p>
      </section>
    );
  }

  return (
    <section className="page page--fill cyno" aria-labelledby="cyno-title" data-testid="cyno-page">
      <div className="cyno-shell">
      <ConversationsSidebar now={now} onNew={() => void startNew()} />
      <div className="cyno-layout">
        <div className="cyno-conv">
          <header className="cyno-head">
            <div className="cyno-head__who">
              <ConversationsOpener />
              <Orb status={state?.status} />
              <h2 id="cyno-title" className="cyno-head__title">
                Cyno
              </h2>
              <StatusPill state={state} now={now} />
            </div>
            <div className="cyno-head__tools">
              <button type="button" className="cyno-tool" onClick={() => void startNew()} disabled={!state || state.newConversation} data-tip={state?.newConversation ? "Você já está numa conversa nova" : "Nova conversa"} aria-label="Nova conversa" data-testid="cyno-new">
                <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
                  <path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
                </svg>
              </button>
              <ConversationsButton />
              <FilesButton />
              {overviewButton}
            </div>
          </header>

          <div className="cyno-chat" data-testid="cyno-chat">
            <PendingDecisions onAdjust={adjust} />
            <div ref={scroller} className="mchat cyno-chat__scroll" onScroll={onScroll} tabIndex={0} role="log" aria-label="Conversa com o Cyno">
              {!loaded && items.length === 0 ? (
                <p className="cyno-loading">{socket === "reconnecting" ? "Reconectando…" : "Carregando a conversa…"}</p>
              ) : items.length === 0 ? (
                <Empty state={state} onPick={pick} />
              ) : (
                <ol className="mchat__list cyno-list">
                  <li className="cyno-older" aria-live="polite" data-testid="cyno-older">
                    {loadingOlder ? "Carregando conversas anteriores…" : hasOlder ? "Role para cima para ver mais" : "Início da conversa"}
                  </li>
                  {items.map((item) => (
                    <Item key={item.id} item={item} now={now} onAdjust={adjust} />
                  ))}
                  {live && <LiveStatus live={live} blocks={liveBlocks} />}
                </ol>
              )}
            </div>
            <Composer text={draft} setText={setDraft} inputRef={inputRef} blocked={state?.block !== undefined} waking={waking} away={away} onJump={jumpToEnd} onSent={followEnd} />
          </div>
        </div>

      </div>
      {overview}
      </div>
      <FilesLayer conversationId={activeConversation} sent={sentFiles} now={now} />
      <ConversationsPanel now={now} />
    </section>
  );
}
