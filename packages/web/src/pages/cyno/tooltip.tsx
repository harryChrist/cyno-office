import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

type Tip = { text: string; center: number; edge: number; below: boolean };

/** Perto do alto da janela não cabe em cima: a dica vai para baixo. */
const TOP_ROOM = 56;
const MARGIN = 8;

/**
 * A dica dos ícones: um balão em cima de quem tem `data-tip`, com o mouse ou o foco do teclado. É um só para a página
 * toda e fica no `body`, então nenhuma área que rola ou gaveta o corta. O nome para leitor de tela é o `aria-label`.
 */
export function TooltipLayer() {
  const [tip, setTip] = useState<Tip | null>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let current: HTMLElement | null = null;
    let timer = 0;
    const place = (element: HTMLElement) => {
      const rect = element.getBoundingClientRect();
      const below = rect.top < TOP_ROOM;
      setTip({ text: element.dataset.tip ?? "", center: rect.left + rect.width / 2, edge: below ? rect.bottom + MARGIN : rect.top - MARGIN, below });
    };
    const hide = () => {
      current = null;
      setTip(null);
    };
    const show = (target: EventTarget | null) => {
      const element = target instanceof Element ? target.closest<HTMLElement>("[data-tip]") : null;
      if (element === current) return;
      if (!element) return hide();
      current = element;
      place(element);
    };
    const onPointer = (event: PointerEvent) => {
      if (event.pointerType !== "touch") show(event.target);
    };
    const onFocus = (event: FocusEvent) => {
      if (event.target instanceof Element && event.target.matches(":focus-visible")) show(event.target);
    };
    // O clique pode trocar o texto ("Copiado") ou tirar o botão da tela: confere logo depois.
    const onClick = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (!current) return;
        if (current.isConnected) place(current);
        else hide();
      }, 60);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") hide();
    };
    document.addEventListener("pointerover", onPointer);
    document.addEventListener("focusin", onFocus);
    document.addEventListener("focusout", hide);
    document.addEventListener("click", onClick, true);
    document.addEventListener("keydown", onKey, true);
    window.addEventListener("scroll", hide, true);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("pointerover", onPointer);
      document.removeEventListener("focusin", onFocus);
      document.removeEventListener("focusout", hide);
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("keydown", onKey, true);
      window.removeEventListener("scroll", hide, true);
    };
  }, []);

  // Centraliza sobre o ícone sem deixar sair pelas laterais da janela.
  useLayoutEffect(() => {
    const element = box.current;
    if (!element || !tip) return;
    const width = element.offsetWidth;
    element.style.left = `${Math.max(MARGIN, Math.min(tip.center - width / 2, window.innerWidth - width - MARGIN))}px`;
  }, [tip]);

  if (!tip?.text) return null;
  return createPortal(
    <div ref={box} className={`cyno-tip${tip.below ? " cyno-tip--below" : ""}`} style={{ top: tip.edge }} aria-hidden="true" data-testid="cyno-tip">
      {tip.text}
    </div>,
    document.body,
  );
}
