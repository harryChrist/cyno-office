import { CYNO_ATTACHMENTS_MAX, cynoAttachmentUrl, type CynoAttachment } from "@cyno/shared";
import { useCallback, useRef, useState, type ClipboardEvent, type DragEvent } from "react";
import { api, describeError, uploadCynoAttachment } from "../../api/client";
import { sizeLabel } from "./attachmentsLogic";

export type PendingAttachment = { key: string; name: string; size: number; file?: CynoAttachment; error?: string };

/**
 * Os arquivos que vão junto da próxima mensagem: escolhidos no botão, colados (Ctrl+V) ou arrastados para a caixa.
 * Cada um sobe na hora; `ids` só tem os que já subiram, e `busy` segura o envio enquanto algum sobe.
 */
export function useAttachments() {
  const [items, setItems] = useState<PendingAttachment[]>([]);
  const [dragging, setDragging] = useState(false);
  const count = useRef(0);

  const add = useCallback((files: FileList | readonly File[] | null) => {
    const list = Array.from(files ?? []);
    for (const file of list) {
      count.current += 1;
      const key = `${count.current}-${file.name}`;
      setItems((current) => {
        if (current.length >= CYNO_ATTACHMENTS_MAX) return current;
        return [...current, { key, name: file.name || "arquivo", size: file.size }];
      });
      const patch = (change: Partial<PendingAttachment>) => setItems((current) => current.map((item) => (item.key === key ? { ...item, ...change } : item)));
      uploadCynoAttachment(file).then(
        (saved) => patch({ file: saved, name: saved.name }),
        (error: unknown) => patch({ error: describeError(error) }),
      );
    }
  }, []);

  const hasFiles = (event: DragEvent) => Array.from(event.dataTransfer.types).includes("Files");

  return {
    items,
    dragging,
    add,
    remove: (key: string) => {
      // Tirado antes de enviar: já sai do disco (se não der, a limpeza diária leva).
      const gone = items.find((item) => item.key === key)?.file;
      if (gone) void api.deleteCynoAttachment(gone.id).catch(() => undefined);
      setItems((current) => current.filter((item) => item.key !== key));
    },
    clear: () => setItems([]),
    ids: items.flatMap((item) => (item.file ? [item.file.id] : [])),
    busy: items.some((item) => !item.file && !item.error),
    /** Para a caixa de texto: colar uma imagem ou arquivo anexa em vez de escrever o nome. */
    onPaste: (event: ClipboardEvent) => {
      if (event.clipboardData.files.length === 0) return;
      event.preventDefault();
      add(event.clipboardData.files);
    },
    /** Para o formulário: arrastar arquivos para cima dele. */
    drop: {
      onDragOver: (event: DragEvent) => {
        if (!hasFiles(event)) return;
        event.preventDefault();
        setDragging(true);
      },
      onDragLeave: (event: DragEvent) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
      },
      onDrop: (event: DragEvent) => {
        if (!hasFiles(event)) return;
        event.preventDefault();
        setDragging(false);
        add(event.dataTransfer.files);
      },
    },
  };
}

export type Attachments = ReturnType<typeof useAttachments>;

export function AttachButton({ attachments }: { attachments: Attachments }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        onChange={(event) => {
          attachments.add(event.currentTarget.files);
          event.currentTarget.value = "";
        }}
        data-testid="cyno-file-input"
      />
      <button type="button" className="cyno-attach" onClick={() => input.current?.click()} aria-label="Anexar arquivos" title="Anexar arquivos ou imagens (também dá para colar ou arrastar)" data-testid="cyno-attach">
        <svg viewBox="0 0 24 24" width="19" height="19" aria-hidden="true">
          <path d="M20 11.5l-8.2 8.2a5 5 0 01-7.1-7.1l8.9-8.9a3.4 3.4 0 014.8 4.8l-8.9 8.9a1.7 1.7 0 01-2.4-2.4l8.2-8.2" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
    </>
  );
}

/** Os anexos esperando o envio, acima da caixa, cada um com o botão de tirar. */
export function PendingList({ attachments }: { attachments: Attachments }) {
  if (attachments.items.length === 0) return null;
  return (
    <ul className="cyno-files" aria-label="Anexos desta mensagem" data-testid="cyno-files">
      {attachments.items.map((item) => (
        <li key={item.key} className={`cyno-file${item.error ? " cyno-file--error" : ""}`} title={item.error ?? item.name}>
          {item.file?.mime.startsWith("image/") && <img className="cyno-file__thumb" src={cynoAttachmentUrl(item.file.id)} alt="" />}
          <span className="cyno-file__name">{item.name}</span>
          <span className="cyno-file__size">{item.error ? item.error : item.file ? sizeLabel(item.size) : "enviando…"}</span>
          <button type="button" className="cyno-file__remove" onClick={() => attachments.remove(item.key)} aria-label={`Tirar ${item.name}`}>
            ×
          </button>
        </li>
      ))}
    </ul>
  );
}
