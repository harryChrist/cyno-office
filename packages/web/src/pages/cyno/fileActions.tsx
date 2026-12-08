import { cynoAttachmentUrl, cynoFileKind, type CynoAttachment } from "@cyno/shared";
import { useEffect, useState, type ReactNode } from "react";
import { copyText } from "../../ui/clipboard";
import { api } from "../../api/client";

const PATHS = {
  view: "M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12zM12 15a3 3 0 100-6 3 3 0 000 6z",
  open: "M14 4h6v6M20 4l-9 9M11 6H5a1 1 0 00-1 1v12a1 1 0 001 1h12a1 1 0 001-1v-6",
  link: "M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1-1",
  copied: "M5 12.5l4.5 4.5L19 7.5",
  download: "M12 4v11M7 11l5 5 5-5M5 20h14",
  trash: "M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12",
  cancel: "M6 6l12 12M18 6L6 18",
  copy: "M9 9h10v11H9zM15 9V4H5v11h4",
  speak: "M4 9h4l5-4v14l-5-4H4zM16 9a4 4 0 010 6M18.5 6.5a8 8 0 010 11",
  stop: "M7 7h10v10H7z",
} as const;

export function Icon({ name }: { name: keyof typeof PATHS }) {
  return (
    <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
      <path d={PATHS[name]} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export const downloadUrl = (id: string) => `${cynoAttachmentUrl(id)}?download=1`;

/** `label` é o nome para leitor de tela; `tip`, a dica curta em cima (sem ela, o próprio nome). */
export function IconButton({ label, tip = label, onClick, children, danger, testId }: { label: string; tip?: string; onClick: () => void; children: ReactNode; danger?: boolean; testId?: string }) {
  return (
    <button type="button" className={`cyno-act${danger ? " cyno-act--danger" : ""}`} onClick={onClick} aria-label={label} data-tip={tip} data-testid={testId}>
      {children}
    </button>
  );
}

/** Copia o endereço completo do arquivo (para abrir fora; pede a senha do Cyno onde for aberto). */
function CopyLink({ file }: { file: CynoAttachment }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  useEffect(() => {
    if (state === "idle") return;
    const timer = window.setTimeout(() => setState("idle"), 2000);
    return () => window.clearTimeout(timer);
  }, [state]);
  const copy = () => {
    api
      .getCynoAttachmentLink(file.id)
      .then((link) => copyText(new URL(link.url, window.location.origin).href))
      .then(
        (done) => setState(done ? "copied" : "failed"),
        () => setState("failed"),
      );
  };
  const label = state === "copied" ? "Link copiado" : state === "failed" ? "Não deu para copiar o link" : `Copiar o link de ${file.name}`;
  return (
    <IconButton label={label} tip={state === "idle" ? "Copiar o link (abre sem senha neste computador, por 24 h)" : label} onClick={copy} testId="cyno-act-link">
      <Icon name={state === "copied" ? "copied" : "link"} />
    </IconButton>
  );
}

/** Salva uma cópia, com o nome de verdade, nos Downloads deste computador (e a mostra lá). */
function SaveCopyButton({ file, onSave }: { file: CynoAttachment; onSave: () => Promise<{ name: string }> }) {
  const [state, setState] = useState<{ saved?: string; failed?: boolean }>({});
  useEffect(() => {
    if (!state.saved && !state.failed) return;
    const timer = window.setTimeout(() => setState({}), 4000);
    return () => window.clearTimeout(timer);
  }, [state]);
  const run = () => {
    setState({});
    onSave().then(
      ({ name }) => setState({ saved: name }),
      () => setState({ failed: true }),
    );
  };
  const tip = state.saved ? `Salvo nos Downloads: ${state.saved}` : state.failed ? "Não deu para salvar" : "Salvar nos Downloads";
  return (
    <IconButton label={state.saved || state.failed ? tip : `Salvar ${file.name} nos Downloads`} tip={tip} onClick={run} danger={state.failed === true} testId="cyno-act-save">
      <Icon name={state.saved ? "copied" : "download"} />
    </IconButton>
  );
}

/**
 * As ações de um arquivo, em ícones: ver aqui, abrir em outra aba, copiar o link, baixar (no computador do Cyno, salvar
 * nos Downloads dele) e apagar.
 */
export function FileActions({ file, onView, onSave, onDelete }: { file: CynoAttachment; onView?: () => void; onSave?: () => Promise<{ name: string }>; onDelete?: () => void }) {
  const opens = cynoFileKind(file) !== "other";
  return (
    <span className="cyno-acts">
      {onView && opens && (
        <IconButton label={`Ver ${file.name} aqui`} tip="Ver aqui" onClick={onView} testId="cyno-file-view">
          <Icon name="view" />
        </IconButton>
      )}
      {opens && (
        <a className="cyno-act" href={cynoAttachmentUrl(file.id)} target="_blank" rel="noopener noreferrer" aria-label={`Abrir ${file.name} em outra aba`} data-tip="Abrir em outra aba" data-testid="cyno-act-open">
          <Icon name="open" />
        </a>
      )}
      <CopyLink file={file} />
      {onSave ? (
        <SaveCopyButton file={file} onSave={onSave} />
      ) : (
        <a className="cyno-act" href={downloadUrl(file.id)} download={file.name} aria-label={`Baixar ${file.name}`} data-tip="Baixar" data-testid="cyno-act-download">
          <Icon name="download" />
        </a>
      )}
      {onDelete && (
        <IconButton label={`Apagar ${file.name}`} tip="Apagar" onClick={onDelete} testId="cyno-library-delete">
          <Icon name="trash" />
        </IconButton>
      )}
    </span>
  );
}
