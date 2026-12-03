import { describe, expect, it } from "vitest";
import { ACCESS_PLAN } from "@/lib/access-plan";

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
});