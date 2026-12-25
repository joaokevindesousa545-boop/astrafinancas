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
// Derive the payment environment from the deployed build, never a browser request.
// While checkout is unavailable, existing live entitlements remain readable.
export function deployedFinanceEnvironment(token: string | undefined): 'sandbox' | 'live' {
  return token?.startsWith('pk_test_') ? 'sandbox' : 'live';
}

export function financeCheckoutMatches(session: {
  id: string;
  livemode: boolean;
  mode: string | null;
  amount_total: number | null;
  currency: string | null;
  metadata: Record<string, string> | null;
}, environment: 'sandbox' | 'live', userId?: string): boolean {
  const uid = session.metadata?.['userId'];
  return session.id.startsWith(environment === 'live' ? 'cs_live_' : 'cs_test_')
    && session.livemode === (environment === 'live')
    && session.mode === 'payment'
    && session.amount_total === ACCESS_PLAN.amountInCents
    && session.currency === ACCESS_PLAN.currency
    && session.metadata?.['priceId'] === ACCESS_PLAN.priceId
    && typeof uid === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(uid)
    && (userId === undefined || uid === userId);
}
