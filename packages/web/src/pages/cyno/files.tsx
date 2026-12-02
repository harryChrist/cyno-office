import { cynoAttachmentUrl, cynoFileKind, type CynoAttachment, type CynoConversationFile } from "@cyno/shared";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { create } from "zustand";
import { api, describeError } from "../../api/client";
import { clockLabel } from "../../agentWork/timelineView";
import { sizeLabel } from "./attachmentsLogic";
import { FileActions, Icon, IconButton } from "./fileActions";

/** Quanto de um arquivo de texto o visualizador mostra (o resto fica no download). */
const TEXT_PREVIEW_MAX = 200_000;

type FilesStore = {
  conversationId: string | null;
  files: CynoConversationFile[];
  viewing: CynoAttachment | null;
  panelOpen: boolean;
  /** Este navegador está no computador do Cyno: dá para mostrar os arquivos na pasta. */
  local: boolean;
  error: string | null;
  load: (conversationId: string) => Promise<void>;
  remove: (ids: readonly string[]) => Promise<void>;
  openFolder: () => Promise<void>;
  view: (file: CynoAttachment | null) => void;
  setPanel: (open: boolean) => void;
};

/** Os arquivos da conversa aberta, o que está no visualizador e o painel "Arquivos". */
export const useCynoFiles = create<FilesStore>()((set, get) => ({
  conversationId: null,
  files: [],
  viewing: null,
  panelOpen: false,
  local: false,
  error: null,
  async load(conversationId) {
    if (get().conversationId !== conversationId) set({ conversationId, files: [], panelOpen: false, viewing: null, error: null });
    try {
      const { files, local } = await api.cynoConversationFiles(conversationId);
      if (get().conversationId === conversationId) set({ files, local: local === true });
    } catch {
      // Sem rede: fica com o que tinha; a próxima mudança do chat busca de novo.
    }
  },
  async remove(ids) {
    set({ error: null });
    for (const id of ids) {
      try {
        await api.deleteCynoAttachment(id);
        set((state) => ({ files: state.files.map((file) => (file.id === id ? { ...file, deleted: true } : file)), viewing: state.viewing?.id === id ? null : state.viewing }));
      } catch (error) {
        set({ error: describeError(error) });
        return;
      }
    }
  },
  async openFolder() {
    const { conversationId } = get();
    if (!conversationId) return;
    set({ error: null });
    try {
      await api.revealCynoConversationFiles(conversationId);
    } catch (error) {
      set({ error: describeError(error) });
    }
  },
  view: (viewing) => set({ viewing }),
  setPanel: (panelOpen) => set({ panelOpen, error: null }),
}));

/** As ações em ícones, com "mostrar na pasta" quando o Cyno está neste computador. */
function Actions(props: { file: CynoAttachment; onView?: () => void; onDelete?: () => void }) {
  const local = useCynoFiles((state) => state.local);
  return <FileActions {...props} {...(local ? { onReveal: () => api.revealCynoAttachment(props.file.id) } : {})} />;
}

function Extension({ name }: { name: string }) {
  const extension = name.includes(".") ? name.split(".").at(-1)!.slice(0, 5) : "arq";
  return (
    <span className="cyno-ext" aria-hidden="true">
      {extension}
    </span>
  );
}

/** Um arquivo dentro de uma fala: imagem abre aqui mesmo, vídeo e áudio tocam no chat, o resto abre no visualizador ou baixa. */
function SentFile({ file }: { file: CynoAttachment }) {
  const deleted = useCynoFiles((state) => state.files.some((item) => item.id === file.id && item.deleted));
  const view = useCynoFiles((state) => state.view);
  const kind = cynoFileKind(file);
  if (deleted) {
    return (
      <li className="cyno-file cyno-file--gone" data-testid="cyno-file-gone">
        <span className="cyno-file__name">{file.name}</span>
        <span className="cyno-file__size">apagado</span>
      </li>
    );
  }
  const caption = (
    <span className="cyno-file__caption">
      <span className="cyno-file__name">{file.name}</span>
      <span className="cyno-file__size">{sizeLabel(file.size)}</span>
      <Actions file={file} />
    </span>
  );
  if (kind === "image") {
    return (
      <li className="cyno-media">
        <button type="button" className="cyno-media__open" onClick={() => view(file)} aria-label={`Ampliar ${file.name}`} data-testid="cyno-image">
          <img className="cyno-media__image" src={cynoAttachmentUrl(file.id)} alt={file.name} />
        </button>
        {caption}
      </li>
    );
  }
  if (kind === "video" || kind === "audio") {
    return (
      <li className="cyno-media">
        {kind === "video" ? <video className="cyno-media__video" src={cynoAttachmentUrl(file.id)} controls preload="metadata" data-testid="cyno-video" /> : <audio className="cyno-media__audio" src={cynoAttachmentUrl(file.id)} controls preload="metadata" data-testid="cyno-audio" />}
        {caption}
      </li>
    );
  }
  return (
    <li className="cyno-file">
      <Extension name={file.name} />
      <span className="cyno-file__name">{file.name}</span>
      <span className="cyno-file__size">{sizeLabel(file.size)}</span>
      <Actions file={file} {...(kind === "pdf" || kind === "text" ? { onView: () => view(file) } : {})} />
    </li>
  );
}

export function MessageFiles({ files }: { files: CynoAttachment[] }) {
  return (
    <ul className="cyno-files cyno-files--sent" aria-label="Arquivos anexados" data-testid="cyno-sent-files">
      {files.map((file) => (
        <SentFile key={file.id} file={file} />
      ))}
    </ul>
  );
}

function TextPreview({ id }: { id: string }) {
  const [text, setText] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    fetch(cynoAttachmentUrl(id))
      .then(async (response) => (response.ok ? response.text() : Promise.reject(new Error(String(response.status)))))
      .then(
        (body) => alive && setText(body.length > TEXT_PREVIEW_MAX ? `${body.slice(0, TEXT_PREVIEW_MAX)}\n…(o resto está no download)` : body),
        () => alive && setFailed(true),
      );
    return () => {
      alive = false;
    };
  }, [id]);
  return <pre className="cyno-viewer__text">{failed ? "Não deu para abrir o arquivo." : (text ?? "Carregando…")}</pre>;
}

function useEscape(close: () => void) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      close();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [close]);
}

/** O arquivo grande, por cima do chat (sem sair da página). Esc ou clique fora fecham. */
function Viewer({ file }: { file: CynoAttachment }) {
  const view = useCynoFiles((state) => state.view);
  const [close] = useState(() => () => view(null));
  useEscape(close);
  const kind = cynoFileKind(file);
  const url = cynoAttachmentUrl(file.id);
  return createPortal(
    <div className="cyno-viewer" onMouseDown={(event) => event.target === event.currentTarget && close()} data-testid="cyno-viewer">
      <div className={`cyno-viewer__box cyno-viewer__box--${kind}`} role="dialog" aria-modal="true" aria-label={file.name}>
        <header className="cyno-viewer__head">
          <span className="cyno-viewer__title">{file.name}</span>
          <Actions file={file} />
          <button type="button" className="cyno-viewer__close" onClick={close} aria-label="Fechar" autoFocus>
            ×
          </button>
        </header>
        <div className="cyno-viewer__body">
          {kind === "image" && <img className="cyno-viewer__image" src={url} alt={file.name} />}
          {kind === "video" && <video className="cyno-viewer__video" src={url} controls autoPlay />}
          {kind === "audio" && <audio src={url} controls autoPlay />}
          {kind === "pdf" && <iframe className="cyno-viewer__frame" src={url} title={file.name} />}
          {kind === "text" && <TextPreview id={file.id} />}
          {kind === "other" && <p>Este formato não abre aqui. Baixe o arquivo para abrir.</p>}
        </div>
      </div>
    </div>,
    document.body,
  );
}

function PanelItem({ file, now }: { file: CynoConversationFile; now: Date }) {
  const view = useCynoFiles((state) => state.view);
  const remove = useCynoFiles((state) => state.remove);
  const [confirming, setConfirming] = useState(false);
  const kind = cynoFileKind(file);
  return (
    <li className={`cyno-library__item${kind === "image" || kind === "video" ? " cyno-library__item--media" : ""}`} data-testid="cyno-library-item">
      <button type="button" className="cyno-library__thumb" onClick={() => view(file)} disabled={kind === "other"} aria-label={`Ver ${file.name}`}>
        {kind === "image" ? <img src={cynoAttachmentUrl(file.id)} alt="" /> : kind === "video" ? <video src={cynoAttachmentUrl(file.id)} preload="metadata" muted /> : <Extension name={file.name} />}
      </button>
      <span className="cyno-library__name" title={file.name}>
        {file.name}
      </span>
      <span className="cyno-file__size">
        {sizeLabel(file.size)} · {clockLabel(file.at, now)}
      </span>
      <span className="cyno-library__actions">
        {confirming ? (
          <span className="cyno-acts" role="group" aria-label={`Apagar ${file.name}?`}>
            <span className="cyno-acts__ask">Apagar?</span>
            <IconButton label="Apagar mesmo" onClick={() => void remove([file.id])} danger testId="cyno-library-confirm">
              <Icon name="copied" />
            </IconButton>
            <IconButton label="Não apagar" onClick={() => setConfirming(false)}>
              <Icon name="cancel" />
            </IconButton>
          </span>
        ) : (
          <Actions file={file} onDelete={() => setConfirming(true)} />
        )}
      </span>
    </li>
  );
}

function Panel({ now }: { now: Date }) {
  const files = useCynoFiles((state) => state.files);
  const viewing = useCynoFiles((state) => state.viewing);
  const error = useCynoFiles((state) => state.error);
  const setPanel = useCynoFiles((state) => state.setPanel);
  const remove = useCynoFiles((state) => state.remove);
  const local = useCynoFiles((state) => state.local);
  const openFolder = useCynoFiles((state) => state.openFolder);
  const [confirming, setConfirming] = useState(false);
  const [close] = useState(() => () => setPanel(false));
  const alive = files.filter((file) => !file.deleted);
  const total = alive.reduce((sum, file) => sum + file.size, 0);
  return createPortal(
    <div className="cyno-drawer" onMouseDown={(event) => event.target === event.currentTarget && close()} data-testid="cyno-library">
      {!viewing && <PanelEscape close={close} />}
      <aside className="cyno-drawer__box" role="dialog" aria-modal="true" aria-label="Arquivos desta conversa">
        <header className="cyno-viewer__head">
          <span className="cyno-viewer__title">
            Arquivos desta conversa
            <span className="cyno-drawer__sum">
              {alive.length} {alive.length === 1 ? "arquivo" : "arquivos"}
              {alive.length > 0 && ` · ${sizeLabel(total)}`}
            </span>
          </span>
          {local && alive.length > 0 && (
            <button type="button" className="ui-button ui-button--ghost cyno-library__folder" onClick={() => void openFolder()} title="Abrir a pasta onde estes arquivos estão" data-testid="cyno-library-folder">
              <Icon name="folder" />
              Abrir pasta
            </button>
          )}
          <button type="button" className="cyno-viewer__close" onClick={close} aria-label="Fechar" autoFocus>
            ×
          </button>
        </header>
        <div className="cyno-viewer__body cyno-library__body">
          {alive.length === 0 ? (
            <p className="cyno-library__empty">Nenhum arquivo nesta conversa.</p>
          ) : (
            <ul className="cyno-library__grid">
              {alive.map((file) => (
                <PanelItem key={file.id} file={file} now={now} />
              ))}
            </ul>
          )}
        </div>
        {error && (
          <p className="cyno-compose__error" role="alert">
            {error}
          </p>
        )}
        {alive.length > 0 && (
          <footer className="cyno-library__foot">
            <span>Apagar tira o arquivo do disco. O que já foi para a biblioteca de um workspace fica lá.</span>
            {confirming ? (
              <>
                <button
                  type="button"
                  className="ui-button cyno-solid"
                  onClick={() => {
                    setConfirming(false);
                    void remove(alive.map((file) => file.id));
                  }}
                  data-testid="cyno-library-clear-confirm"
                >
                  Apagar os {alive.length}
                </button>
                <button type="button" className="ui-button ui-button--ghost" onClick={() => setConfirming(false)}>
                  Cancelar
                </button>
              </>
            ) : (
              <button type="button" className="ui-button ui-button--ghost" onClick={() => setConfirming(true)} data-testid="cyno-library-clear">
                Limpar todos
              </button>
            )}
          </footer>
        )}
      </aside>
    </div>,
    document.body,
  );
}

/** Esc fecha o painel (com o visualizador por cima, o Esc é dele). */
function PanelEscape({ close }: { close: () => void }) {
  useEscape(close);
  return null;
}

/** O botão "Arquivos" do cabeçalho; só aparece quando a conversa tem algum. */
export function FilesButton() {
  const count = useCynoFiles((state) => state.files.filter((file) => !file.deleted).length);
  const setPanel = useCynoFiles((state) => state.setPanel);
  if (count === 0) return null;
  return (
    <button type="button" className="cyno-tool" onClick={() => setPanel(true)} aria-haspopup="dialog" aria-label={`Arquivos desta conversa (${count})`} title="Arquivos desta conversa" data-testid="cyno-files-open">
      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
        <path d="M20 11.5l-8.2 8.2a5 5 0 01-7.1-7.1l8.9-8.9a3.4 3.4 0 014.8 4.8l-8.9 8.9a1.7 1.7 0 01-2.4-2.4l8.2-8.2" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <span className="cyno-tool__badge">{count > 99 ? "99+" : count}</span>
    </button>
  );
}

/** A gaveta de arquivos e o visualizador; `conversationId` e `sent` (quantos anexos o chat mostra) dizem quando reler a lista. */
export function FilesLayer({ conversationId, sent, now }: { conversationId: string | undefined; sent: number; now: Date }) {
  const load = useCynoFiles((state) => state.load);
  const viewing = useCynoFiles((state) => state.viewing);
  const open = useCynoFiles((state) => state.panelOpen);
  useEffect(() => {
    if (conversationId) void load(conversationId);
  }, [conversationId, sent, load]);
  return (
    <>
      {open && <Panel now={now} />}
      {viewing && <Viewer key={viewing.id} file={viewing} />}
    </>
  );
}
