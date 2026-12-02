import { describe, expect, it } from "vitest";
import { guideSections, guideTools, searchGuides } from "./guide-tools";

const sample = ["# Guia", "abertura", "## Sua agenda", "Marque reuniões.", "### Horários livres", "O servidor acha o horário.", "```", "## isto é código", "```", "## Mural", "Compartilhe mídia."].join("\n");

describe("guias do aplicativo", () => {
  it("divide por seções, sem tratar bloco de código como título", () => {
    const sections = guideSections("g", sample);
    expect(sections.map((section) => section.title)).toEqual(["Introdução", "Sua agenda", "Sua agenda > Horários livres", "Mural"]);
    expect(sections[2]!.body).toContain("## isto é código");
  });

  it("a busca ignora acento e caixa e põe o título na frente", () => {
    expect(searchGuides(guideSections("g", sample), "AGENDA reunioes")[0]!.section.title).toBe("Sua agenda");
    expect(searchGuides(guideSections("g", sample), "foguete")).toEqual([]);
  });

  it("lê os guias de verdade do repositório: busca e abre uma seção", async () => {
    const tool = guideTools()[0]!;
    const found = await tool.call({ query: "agenda reunião" } as never);
    const id = /- (\S+#\d+)/.exec(found.text)![1]!;
    const read = await tool.call({ section: id } as never);
    expect(read.isError).toBeUndefined();
    expect(read.text.length).toBeGreaterThan(100);
  });

  it("sem os guias, diz que não dá para consultar", async () => {
    expect((await guideTools(() => "/pasta/que/nao/existe")[0]!.call({} as never)).isError).toBe(true);
  });
});
