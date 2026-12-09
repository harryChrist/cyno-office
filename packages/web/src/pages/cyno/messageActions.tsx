import { useEffect, useState, type ReactNode } from "react";
import { create } from "zustand";
import { Icon, IconButton } from "./fileActions";
import { fullDateLabel, speakableText, speechChunks } from "./messageActionsLogic";

/** Qual fala está sendo lida em voz alta (uma por vez). */
const useSpeech = create<{ speaking: string | null }>()(() => ({ speaking: null }));

const synth = () => (typeof window !== "undefined" && "speechSynthesis" in window ? window.speechSynthesis : undefined);

function stopSpeaking() {
  useSpeech.setState({ speaking: null });
  synth()?.cancel();
}

/** Lê com a voz do próprio computador (nada sai para a internet por este código). */
function speak(id: string, text: string) {
  const voice = synth();
  if (!voice) return;
  voice.cancel();
  const chunks = speechChunks(speakableText(text));
  useSpeech.setState({ speaking: chunks.length > 0 ? id : null });
  chunks.forEach((chunk, index) => {
    const utterance = new SpeechSynthesisUtterance(chunk);
    utterance.lang = "pt-BR";
    const finished = () => {
      if (index === chunks.length - 1 && useSpeech.getState().speaking === id) useSpeech.setState({ speaking: null });
    };
    utterance.onend = finished;
    utterance.onerror = finished;
    voice.speak(utterance);
  });
}

function CopyText({ text }: { text: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  useEffect(() => {
    if (state === "idle") return;
    const timer = window.setTimeout(() => setState("idle"), 2000);
    return () => window.clearTimeout(timer);
  }, [state]);
  const copy = () => {
    Promise.resolve()
      .then(() => navigator.clipboard.writeText(text))
      .then(
        () => setState("copied"),
        () => setState("failed"),
      );
  };
  return (
    <IconButton label={state === "copied" ? "Copiado" : state === "failed" ? "Não deu para copiar" : "Copiar o texto"} onClick={copy} danger={state === "failed"} testId="cyno-msg-copy">
      <Icon name={state === "copied" ? "copied" : "copy"} />
    </IconButton>
  );
}

function ReadAloud({ id, text }: { id: string; text: string }) {
  const speaking = useSpeech((state) => state.speaking === id);
  // A fala saiu da tela (trocou de conversa ou de página): a leitura para junto.
  useEffect(
    () => () => {
      if (useSpeech.getState().speaking === id) stopSpeaking();
    },
    [id],
  );
  if (!synth()) return null;
  return (
    <IconButton label={speaking ? "Parar a leitura" : "Ler em voz alta"} onClick={() => (speaking ? stopSpeaking() : speak(id, text))} testId="cyno-msg-speak">
      <Icon name={speaking ? "stop" : "speak"} />
    </IconButton>
  );
}

/** A linha embaixo de uma fala: quem e a hora; com o mouse em cima (ou o foco), a data, copiar e, no que é do Cyno, ouvir. */
export function MessageMeta({ id, at, from, text, children }: { id: string; at: string; from: "user" | "agent"; text: string; children: ReactNode }) {
  const speaking = useSpeech((state) => state.speaking === id);
  return (
    <span className="mchat__meta cyno-meta">
      <span>
        {from === "user" ? "Você" : "Cyno"} · {children}
      </span>
      <span className="cyno-meta__more" data-open={speaking ? "true" : undefined} data-testid="cyno-msg-actions">
        <span className="cyno-meta__date">{fullDateLabel(at)}</span>
        {text && <CopyText text={text} />}
        {text && from === "agent" && <ReadAloud id={id} text={text} />}
      </span>
    </span>
  );
}
