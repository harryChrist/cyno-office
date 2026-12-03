import { describe, expect, it } from "vitest";
import { fullDateLabel, speakableText, speechChunks } from "./messageActionsLogic";

describe("ações de uma fala", () => {
  it("a leitura em voz alta não soletra as marcas do Markdown", () => {
    expect(speakableText("## Plano\n- **Hoje:** veja [o guia](https://exemplo.com) em `docs`\n```js\nx()\n```")).toBe("Plano\nHoje: veja o guia em docs\n Trecho de código.");
  });

  it("falas longas viram pedaços curtos, sem perder texto", () => {
    const text = "Uma frase comum de teste. ".repeat(30).trim();
    const chunks = speechChunks(text);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((chunk) => chunk.length <= 240)).toBe(true);
    expect(chunks.join(" ")).toBe(text);
  });

  it("a data por extenso, e vazio para data inválida", () => {
    expect(fullDateLabel("2026-12-03T15:00:00Z")).toContain("dezembro de 2026");
    expect(fullDateLabel("")).toBe("");
  });
});
