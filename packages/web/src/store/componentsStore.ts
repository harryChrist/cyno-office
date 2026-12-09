import { isComponentBusy, type CynoComponent } from "@cyno/shared";
import { create } from "zustand";
import { api } from "../api/client";
import { needsPreparing, pendingDownloads } from "../system/prepareView";

/** "Continuar sem": a tela não volta até o app ser aberto de novo. */
const LATER_KEY = "cyno.componentes.depois";
const POLL_MS = 800;

type ComponentsState = {
  components: CynoComponent[] | null;
  /** A tela "Preparando o Cyno" está aberta. */
  open: boolean;
  /** Recomendados que o dono desmarcou (não entram no "Baixar e preparar"). */
  unchecked: ReadonlySet<string>;
  /** "Conferir de novo" em andamento. */
  checking: boolean;
  /** Falha ao falar com o servidor (a falha do download em si vem no componente). */
  error: string | null;
  /** Ao abrir o app: confere o que há e, faltando algo necessário, abre a tela. */
  boot: () => Promise<void>;
  /** `fresh`: o servidor confere o computador de novo (depois de o dono rodar um comando). */
  refresh: (fresh?: boolean) => Promise<void>;
  /** Baixa os componentes dados (ou tenta de novo o que falhou). */
  install: (ids: readonly string[]) => Promise<void>;
  /** "Baixar e preparar": o necessário e os recomendados marcados. */
  installPending: () => Promise<void>;
  toggle: (id: string) => void;
  show: () => void;
  dismiss: () => void;
};

let timer: ReturnType<typeof setTimeout> | undefined;

const skipped = (): boolean => {
  try {
    return window.sessionStorage.getItem(LATER_KEY) === "1";
  } catch {
    return false;
  }
};

export const useComponentsStore = create<ComponentsState>()((set, get) => {
  /** Enquanto algo baixa, pergunta o andamento; uma falha de rede no meio só adia a próxima pergunta. */
  const follow = () => {
    clearTimeout(timer);
    if (get().components?.some((component) => isComponentBusy(component.state))) timer = setTimeout(() => void get().refresh(), POLL_MS);
  };
  return {
    components: null,
    open: false,
    unchecked: new Set<string>(),
    checking: false,
    error: null,
    boot: async () => {
      await get().refresh();
      const components = get().components;
      if (components && needsPreparing(components) && !skipped()) set({ open: true });
    },
    refresh: async (fresh = false) => {
      if (fresh) set({ checking: true });
      try {
        const response = await api.getComponents(fresh);
        // A demonstração (sem servidor) e um servidor antigo não têm a rota: sem lista, nada aparece.
        if (Array.isArray(response?.components)) set({ components: response.components, error: null });
      } catch (error) {
        if (get().components) set({ error: error instanceof Error ? error.message : String(error) });
      }
      if (fresh) set({ checking: false });
      follow();
    },
    install: async (ids) => {
      set({ error: null });
      for (const id of ids) {
        try {
          const { component: started } = await api.installComponent(id);
          set({ components: (get().components ?? []).map((item) => (item.id === started.id ? started : item)) });
        } catch (error) {
          set({ error: error instanceof Error ? error.message : String(error) });
        }
      }
      follow();
    },
    installPending: () => get().install(pendingDownloads(get().components ?? [], get().unchecked).map((component) => component.id)),
    toggle: (id) => {
      const unchecked = new Set(get().unchecked);
      if (!unchecked.delete(id)) unchecked.add(id);
      set({ unchecked });
    },
    show: () => {
      set({ open: true });
      void get().refresh(true);
    },
    dismiss: () => {
      try {
        window.sessionStorage.setItem(LATER_KEY, "1");
      } catch {
        // Sem armazenamento: a tela volta ao recarregar.
      }
      set({ open: false });
    },
  };
});
