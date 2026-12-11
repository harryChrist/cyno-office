import { describe, expect, it } from "vitest";
import { boardDomainMatches, checkBoardUrl, fillBoardSecrets, maskBoardSecrets } from "./board-fetch";

describe("internet do quadro: endereços e segredos", () => {
  it("o domínio vale para ele e para os subdomínios; com porta, a porta precisa bater", () => {
    const domains = ["api.clickup.com", "10.0.0.5:8080"];
    expect(boardDomainMatches(new URL("https://api.clickup.com/v2/task"), domains)).toBe(true);
    expect(boardDomainMatches(new URL("https://eu.api.clickup.com/"), domains)).toBe(true);
    expect(boardDomainMatches(new URL("https://clickup.com/"), domains)).toBe(false);
    expect(boardDomainMatches(new URL("https://api.clickup.com.mal.com/"), domains)).toBe(false);
    expect(boardDomainMatches(new URL("http://10.0.0.5:8080/x"), domains)).toBe(true);
    expect(boardDomainMatches(new URL("http://10.0.0.5:9090/x"), domains)).toBe(false);
  });

  it('com "*" só a internet pública: nomes da rede local e os que resolvem para ela ficam de fora', async () => {
    const resolve = async (hostname: string) => (hostname === "interno.empresa.com" ? ["192.168.0.10"] : ["93.184.216.34"]);
    await expect(checkBoardUrl("https://exemplo.com/a", ["*"], { resolve })).resolves.toBeInstanceOf(URL);
    await expect(checkBoardUrl("https://interno.empresa.com/a", ["*"], { resolve })).rejects.toThrow(/não está liberado/);
    await expect(checkBoardUrl("http://localhost:3000/", ["*"], { resolve })).rejects.toThrow(/não está liberado/);
    await expect(checkBoardUrl("http://169.254.169.254/latest", ["*"], { resolve })).rejects.toThrow(/não está liberado/);
    await expect(checkBoardUrl("file:///etc/passwd", ["*"], { resolve })).rejects.toThrow(/http e https/);
    await expect(checkBoardUrl("https://user:senha@exemplo.com/", ["*"], { resolve })).rejects.toThrow(/usuário e senha/);
  });

  it("troca os marcadores pelos segredos, recusa nome desconhecido e mascara o valor na volta", () => {
    const secrets = { clickup: "pk_123456" };
    expect(fillBoardSecrets("Bearer {{secret:clickup}} {{ segredo : clickup }}", secrets)).toBe("Bearer pk_123456 pk_123456");
    expect(() => fillBoardSecrets("{{secret:outro}}", secrets)).toThrow(/não existe/);
    expect(maskBoardSecrets('{"erro":"token pk_123456 inválido"}', secrets)).toBe('{"erro":"token •••••• inválido"}');
  });
});
