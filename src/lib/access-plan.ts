// Stable catalog keys shared by preview and production; never substitute Stripe's internal IDs.
export const ACCESS_PLAN = {
  productId: "astra_financas_acesso",
  priceId: "astra_financas_vitalicio",
  amountInCents: 1990,
  currency: "brl",
  billing: "one_time",
  access: "lifetime",
  quantity: 1,
  trialDays: 3,
} as const;

export function trialEndsAt(startedAt: string): number {
  return Date.parse(startedAt) + ACCESS_PLAN.trialDays * 24 * 60 * 60 * 1000;
}

export function trialIsActive(expiresAt: number, now: number): boolean {
  return now < expiresAt;
}

export function financeUsage(access: { lifetime: boolean; trialStarted: boolean; expiresAt: number }, now: number) {
  return {
    canOpen: access.lifetime || access.trialStarted,
    canAdd: access.lifetime || (access.trialStarted && trialIsActive(access.expiresAt, now)),
    daysRemaining: access.trialStarted ? Math.max(0, Math.ceil((access.expiresAt - now) / 86400000)) : 0,
  };
}

export function paymentIsConfirmed(status: string): boolean {
  return status === "paid";
}