import { cynoAttachmentUrl, cynoFileKind, type CynoAttachment } from "@cyno/shared";
import { useEffect, useState, type ReactNode } from "react";

const PATHS = {
  view: "M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12zM12 15a3 3 0 100-6 3 3 0 000 6z",
  open: "M14 4h6v6M20 4l-9 9M11 6H5a1 1 0 00-1 1v12a1 1 0 001 1h12a1 1 0 001-1v-6",
  link: "M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1-1",
  copied: "M5 12.5l4.5 4.5L19 7.5",
  download: "M12 4v11M7 11l5 5 5-5M5 20h14",
  trash: "M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12",
  cancel: "M6 6l12 12M18 6L6 18",
  folder: "M3 7a1 1 0 011-1h5l2 2h8a1 1 0 011 1v9a1 1 0 01-1 1H4a1 1 0 01-1-1z",
} as const;

export function Icon({ name }: { name: keyof typeof PATHS }) {
  return (
    <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
      <path d={PATHS[name]} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export const downloadUrl = (id: string) => `${cynoAttachmentUrl(id)}?download=1`;

export function IconButton({ label, onClick, children, danger, testId }: { label: string; onClick: () => void; children: ReactNode; danger?: boolean; testId?: string }) {
  return (
    <button type="button" className={`cyno-act${danger ? " cyno-act--danger" : ""}`} onClick={onClick} aria-label={label} title={label} data-testid={testId}>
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
    const address = new URL(cynoAttachmentUrl(file.id), window.location.origin).href;
    Promise.resolve()
      .then(() => navigator.clipboard.writeText(address))
      .then(
        () => setState("copied"),
        () => setState("failed"),
      );
  };
  const label = state === "copied" ? "Link copiado" : state === "failed" ? "Não deu para copiar o link" : `Copiar o link de ${file.name}`;
  return (
    <IconButton label={label} onClick={copy} testId="cyno-act-link">
      <Icon name={state === "copied" ? "copied" : "link"} />
    </IconButton>
  );
}

/** Abre o gerenciador de arquivos deste computador com o arquivo selecionado. */
function RevealButton({ file, onReveal }: { file: CynoAttachment; onReveal: () => Promise<void> }) {
  const [failed, setFailed] = useState(false);
  const reveal = () => {
    setFailed(false);
    onReveal().catch(() => setFailed(true));
  };
  return (
    <IconButton label={failed ? "Não deu para abrir a pasta" : `Mostrar ${file.name} na pasta`} onClick={reveal} danger={failed} testId="cyno-act-reveal">
      <Icon name="folder" />
    </IconButton>
  );
}

/** As ações de um arquivo, em ícones: ver aqui, abrir em outra aba, mostrar na pasta, copiar o link, baixar e apagar. */
export function FileActions({ file, onView, onReveal, onDelete }: { file: CynoAttachment; onView?: () => void; onReveal?: () => Promise<void>; onDelete?: () => void }) {
  const opens = cynoFileKind(file) !== "other";
  return (
    <span className="cyno-acts">
      {onView && opens && (
        <IconButton label={`Ver ${file.name} aqui`} onClick={onView} testId="cyno-file-view">
          <Icon name="view" />
        </IconButton>
      )}
      {opens && (
        <a className="cyno-act" href={cynoAttachmentUrl(file.id)} target="_blank" rel="noopener noreferrer" aria-label={`Abrir ${file.name} em outra aba`} title="Abrir em outra aba" data-testid="cyno-act-open">
          <Icon name="open" />
        </a>
      )}
      {onReveal && <RevealButton file={file} onReveal={onReveal} />}
      <CopyLink file={file} />
      <a className="cyno-act" href={downloadUrl(file.id)} download={file.name} aria-label={`Baixar ${file.name}`} title="Baixar" data-testid="cyno-act-download">
        <Icon name="download" />
      </a>
      {onDelete && (
        <IconButton label={`Apagar ${file.name}`} onClick={onDelete} testId="cyno-library-delete">
          <Icon name="trash" />
        </IconButton>
      )}
    </span>
  );
}
