import { describe, expect, it } from "vitest";
import { ACCESS_PLAN, trialEndsAt, trialIsActive, paymentIsConfirmed } from "@/lib/access-plan";

describe("Preço confirmado do acesso", () => {
  it("custa R$ 19,90", () => {
    expect(ACCESS_PLAN.amountInCents).toBe(1990);
    expect(ACCESS_PLAN.currency).toBe("brl");
  });

  it("é pagamento único, não recorrente", () => {
    expect(ACCESS_PLAN.billing).toBe("one_time");
  });

  it("oferece acesso vitalício", () => {
    expect(ACCESS_PLAN.access).toBe("lifetime");
  });

  it("o teste termina exatamente após 3 dias", () => {
    expect(ACCESS_PLAN.trialDays).toBe(3);
    expect(trialEndsAt("2026-12-03T13:00:00Z")).toBe(Date.parse("2026-12-06T13:00:00Z"));
  });

  it("libera antes do fim dos 3 dias e bloqueia no instante do vencimento", () => {
    const expires = Date.parse("2026-12-06T13:00:00Z");
    expect(trialIsActive(expires, Date.parse("2026-12-06T12:59:59Z"))).toBe(true);
    expect(trialIsActive(expires, expires)).toBe(false);
  });

  it("só confirma acesso vitalício quando o pagamento está pago", () => {
    expect(paymentIsConfirmed("paid")).toBe(true);
    expect(paymentIsConfirmed("unpaid")).toBe(false);
  });
});