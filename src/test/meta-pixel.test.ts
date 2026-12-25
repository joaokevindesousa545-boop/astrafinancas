import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ canTrack: vi.fn(), readChoice: vi.fn() }));
vi.mock("@/lib/consent", () => ({
  canTrack: mocks.canTrack,
  readChoice: mocks.readChoice,
}));

import { getMetaConsentEvidence, installMetaPixel, trackMetaPurchase } from "@/lib/meta-pixel";

type TestFbq = ReturnType<typeof vi.fn> & { queue?: unknown[][]; callMethod?: (...args: unknown[]) => void; loaded?: boolean; version?: string };
type TestWindow = Window & { fbq?: TestFbq; _fbq?: TestFbq; __financeMetaPixelReady?: boolean };

function primePixel() {
  const host = window as TestWindow;
  const fbq = vi.fn();
  host.fbq = fbq;
  host._fbq = fbq;
  host.__financeMetaPixelReady = true;
  return fbq;
}

beforeEach(() => {
  localStorage.clear();
  document.querySelectorAll("script[data-finance-meta-pixel]").forEach((script) => script.remove());
  const host = window as TestWindow;
  delete host.fbq;
  delete host._fbq;
  delete host.__financeMetaPixelReady;
  mocks.canTrack.mockReset();
  mocks.readChoice.mockReset();
});

describe("Medição de compras com privacidade", () => {
  it("não envia compra recusada nem a repete se a permissão mudar depois", async () => {
    mocks.canTrack.mockResolvedValue(false);
    mocks.readChoice.mockReturnValue("denied");
    await trackMetaPurchase("cs_live_recusado");
    expect(localStorage.getItem("finance-meta-purchase-cs_live_recusado")).toBe("blocked");

    mocks.canTrack.mockResolvedValue(true);
    mocks.readChoice.mockReturnValue("granted");
    const fbq = primePixel();
    await trackMetaPurchase("cs_live_recusado");
    expect(fbq).not.toHaveBeenCalled();
  });

  it("envia uma única compra com o identificador compartilhado e sem dados dos lançamentos", async () => {
    mocks.canTrack.mockResolvedValue(true);
    mocks.readChoice.mockReturnValue("granted");
    const fbq = primePixel();
    await trackMetaPurchase("cs_live_confirmado");
    await trackMetaPurchase("cs_live_confirmado");

    const purchases = fbq.mock.calls.filter((call) => call[0] === "track" && call[1] === "Purchase");
    expect(purchases).toHaveLength(1);
    expect(purchases[0]).toEqual(["track", "Purchase", { value: 19.9, currency: "BRL" }, { eventID: "cs_live_confirmado" }]);
    expect(localStorage.getItem("finance-meta-purchase-cs_live_confirmado")).toBe("sent");
  });

  it("não envia compras de teste ao Pixel de produção", async () => {
    mocks.canTrack.mockResolvedValue(true);
    const fbq = primePixel();
    await trackMetaPurchase("cs_test_confirmado");
    expect(fbq).not.toHaveBeenCalled();
  });

  it("inicia o pixel sem dados do cliente e registra a evidência da escolha", async () => {
    mocks.canTrack.mockResolvedValue(true);
    mocks.readChoice.mockReturnValue("granted");
    localStorage.setItem("cookie_consent_advertising", JSON.stringify({ choice: "granted", at: 1234 }));
    await installMetaPixel();
    const host = window as TestWindow;
    const init = host.fbq?.queue ? Array.from(host.fbq.queue).find((call) => call[0] === "init") : undefined;
    expect(init?.[2]).toEqual({});
    expect(init?.[3]).toEqual({ agent: "lovable" });

    const evidence = await getMetaConsentEvidence();
    expect(evidence).toMatchObject({ allowed: true, choice: "granted", at: 1234 });
  });
});
