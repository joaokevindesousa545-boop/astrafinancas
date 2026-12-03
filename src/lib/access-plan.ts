// Stable catalog keys shared by preview and production; never substitute Stripe's internal IDs.
export const ACCESS_PLAN = {
  productId: "astra_financas_acesso",
  priceId: "astra_financas_vitalicio",
  amountInCents: 1990,
  currency: "brl",
  billing: "one_time",
  access: "lifetime",
  quantity: 1,
} as const;