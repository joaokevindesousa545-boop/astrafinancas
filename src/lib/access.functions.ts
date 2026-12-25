import { createServerFn } from '@tanstack/react-start';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import type { Database } from '@/integrations/supabase/types';
import { getRequest } from '@tanstack/react-start/server';
import { createRequestThrottle } from '@/lib/request-throttle.server';
import { allowAccountRequest } from '@/lib/request-limit.server';
import { assertFinanceUserIdsBound, FINANCE_USERS_LIMIT } from '@/lib/server-input.server';
import { requireSupabaseAuth } from '@/integrations/supabase/auth-middleware';
import { createStripeClient, getStripeErrorMessage } from '@/lib/stripe.server';
import { ACCESS_PLAN, trialEndsAt, trialIsActive, paymentIsConfirmed, deployedFinanceEnvironment, financeCheckoutMatches } from '@/lib/access-plan';
const environment = z.enum(['sandbox', 'live']);
const deployedEnvironment = () => deployedFinanceEnvironment(import.meta.env['VITE_PAYMENTS_CLIENT_TOKEN']);
const allowPaymentRequest = createRequestThrottle();
const consentEvidence = z.object({
  allowed: z.boolean(),
  choice: z.enum(['granted', 'denied', 'not_required', 'unanswered']),
  at: z.number().int().positive().nullable(),
  notice: z.string().min(1).max(100),
});

// A Stripe customer must belong to this authenticated user, not merely share an email.
async function resolveOrCreateCustomer(
  stripe: ReturnType<typeof createStripeClient>,
  options: { email?: string; userId?: string },
): Promise<string> {
  if (options.userId && !/^[a-zA-Z0-9_-]+$/.test(options.userId)) throw new Error('Invalid userId');
  if (options.userId) {
    const found = await stripe.customers.search({ query: `metadata['userId']:'${options.userId}'`, limit: 1 });
    const customer = found.data[0];
    if (customer) return customer.id;
  }
  // Email is a contact detail, not an authorization identifier. In
  // particular, a recycled address must not grant access to a previous
  // customer's saved Stripe billing information.
  const created = await stripe.customers.create({
    ...(options.email && { email: options.email }),
    ...(options.userId && { metadata: { userId: options.userId } }),
  });
  return created.id;
}

export const getFinanceAccess = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ environment }).parse(input))
  .handler(async ({ data, context }) => {
    const [access, role, purchases] = await Promise.all([
      context.supabase.from('finance_access').select('legacy_access,trial_started_at').eq('user_id', context.userId).maybeSingle(),
      context.supabase.rpc('has_role', { _user_id: context.userId, _role: 'admin' }),
      context.supabase.from('finance_purchases').select('session_id').eq('user_id', context.userId).eq('environment', deployedEnvironment()).eq('paid', true).limit(1),
    ]);
    if (access.error || role.error || purchases.error) throw access.error || role.error || purchases.error;
    const started = access.data?.trial_started_at;
    const expiresAt = started ? trialEndsAt(started) : 0;
    const lifetime = !!role.data || !!access.data?.legacy_access || !!purchases.data?.length;
    const serverNow = Date.now();
    return { allowed: lifetime || trialIsActive(expiresAt, serverNow), lifetime, trialStarted: !!started, expiresAt, serverNow };
  });

// Compatibility endpoint: new trials are retired; existing timestamps stay intact.
export const startFinanceTrial = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .handler(async () => {
    throw new Error('O teste grátis não está mais disponível. Adquira o acesso vitalício por R$ 19,90.');
  });

async function assertFinanceAdmin(supabase: SupabaseClient<Database>, userId: string) {
  const { data: isAdmin, error } = await supabase.rpc('has_role', { _user_id: userId, _role: 'admin' });
  if (error) throw error;
  if (!isAdmin) throw new Error('Somente o proprietário pode gerenciar estes acessos.');
}

export const listFinanceLifetime = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => {
    assertFinanceUserIdsBound(input);
    return z.object({ userIds: z.array(z.string().uuid()).max(FINANCE_USERS_LIMIT), environment }).parse(input);
  })
  .handler(async ({ data, context }) => {
    await assertFinanceAdmin(context.supabase, context.userId);
    const userIds = [...new Set(data.userIds)];
    if (!userIds.length) return { lifetimeIds: [] as string[] };
    const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
    const [access, purchases, admins] = await Promise.all([
      supabaseAdmin.from('finance_access').select('user_id').in('user_id', userIds).eq('legacy_access', true),
      supabaseAdmin.from('finance_purchases').select('user_id').in('user_id', userIds).eq('environment', deployedEnvironment()).eq('paid', true),
      supabaseAdmin.from('user_roles').select('user_id').in('user_id', userIds).eq('role', 'admin'),
    ]);
    if (access.error || purchases.error || admins.error) throw access.error || purchases.error || admins.error;
    const lifetimeIds = [...new Set([...(access.data ?? []), ...(purchases.data ?? []), ...(admins.data ?? [])].map(row => row.user_id))];
    return { lifetimeIds };
  });

export const grantFinanceLifetime = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ userId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    await assertFinanceAdmin(context.supabase, context.userId);
    const { data: profile, error: profileError } = await context.supabase.from('profiles').select('id').eq('id', data.userId).maybeSingle();
    if (profileError) throw profileError;
    if (!profile) throw new Error('Conta não encontrada.');
    const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
    const existing = await supabaseAdmin.from('finance_access').select('trial_started_at').eq('user_id', data.userId).maybeSingle();
    if (existing.error) throw existing.error;
    // A manual grant never starts, moves or renews the optional free trial.
    const result = existing.data
      ? await supabaseAdmin.from('finance_access').update({ legacy_access: true }).eq('user_id', data.userId)
      : await supabaseAdmin.from('finance_access').insert({ user_id: data.userId, legacy_access: true, trial_started_at: null });
    if (result.error) throw result.error;
    return { granted: true };
  });

export const createFinanceCheckout = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ environment, consent: consentEvidence.optional() }).parse(input))
  .handler(async ({ data, context }) => {
    try {
      if (data.environment !== deployedEnvironment()) return { error: 'Ambiente de pagamento indisponível nesta versão.' };
      if (!allowPaymentRequest(`checkout:${context.userId}`, 10, 5 * 60_000) || !(await allowAccountRequest(context.userId, 'checkout', 10, 5 * 60))) return { error: 'Muitas tentativas. Aguarde alguns minutos antes de abrir outro pagamento.' };
      const stripe = createStripeClient(data.environment);
      const prices = await stripe.prices.list({ lookup_keys: [ACCESS_PLAN.priceId], active: true, limit: 1 });
      const price = prices.data[0];
      if (!price || price.unit_amount !== ACCESS_PLAN.amountInCents || price.currency !== ACCESS_PLAN.currency || price.type !== 'one_time') throw new Error('O preço configurado não corresponde ao acesso de R$ 19,90.');
      const product = await stripe.products.retrieve(typeof price.product === 'string' ? price.product : price.product.id);
      const email = typeof context.claims['email'] === 'string' ? context.claims['email'] : undefined;
      const customer = await resolveOrCreateCustomer(stripe, { userId: context.userId, ...(email && { email }) });
      const origin = new URL(getRequest().url).origin;
      const session = await stripe.checkout.sessions.create({
        mode: 'payment', ui_mode: 'embedded_page', redirect_on_completion: 'if_required', customer,
        line_items: [{ price_data: { currency: price.currency, product: product.id, unit_amount: price.unit_amount, tax_behavior: 'inclusive' }, quantity: 1 }],
        payment_method_types: ['pix'],
        billing_address_collection: 'required', customer_update: { address: 'auto', name: 'auto' },
        return_url: `${origin}/?session_id={CHECKOUT_SESSION_ID}`,
        payment_intent_data: { description: product.name },
        metadata: { userId: context.userId, priceId: ACCESS_PLAN.priceId, managed_payments: 'false' },
      });
      if (!session.client_secret) throw new Error('Stripe não retornou o formulário de pagamento.');
      try {
        const { prepareFinancePurchaseConversion } = await import('@/lib/meta-conversion.server');
        if (data.consent) await prepareFinancePurchaseConversion({ sessionId: session.id, userId: context.userId, environment: data.environment }, data.consent);
      } catch (error) { console.error('Could not prepare purchase conversion'); }
      return { clientSecret: session.client_secret, sessionId: session.id };
    } catch (error) { return { error: getStripeErrorMessage(error) }; }
  });

export const verifyFinancePayment = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({
    environment,
    sessionId: z.string().regex(/^cs_[a-zA-Z0-9_]+$/),
    consent: consentEvidence,
  }).parse(input))
  .handler(async ({ data, context }) => {
    try {
      if (data.environment !== deployedEnvironment()) return { error: 'Ambiente de pagamento indisponível nesta versão.' };
      if (!allowPaymentRequest(`verify:${context.userId}`, 30, 60_000) || !(await allowAccountRequest(context.userId, 'verify', 30, 60))) return { error: 'Muitas verificações. Aguarde um minuto e atualize.' };
      const stripe = createStripeClient(data.environment);
      const session = await stripe.checkout.sessions.retrieve(data.sessionId);
      if (!financeCheckoutMatches(session, data.environment, context.userId)) return { error: 'Pagamento inválido para esta conta ou acesso.' };
      if (!paymentIsConfirmed(session.payment_status)) return { paid: false };
      const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
      const { error } = await supabaseAdmin.from('finance_purchases').upsert({ session_id: session.id, user_id: context.userId, environment: data.environment, paid: true });
      if (error) throw error;
      try {
        const { prepareFinancePurchaseConversion, reportFinancePurchaseConversion } = await import('@/lib/meta-conversion.server');
        const key = { sessionId: session.id, userId: context.userId, environment: data.environment };
        await prepareFinancePurchaseConversion(key, data.consent);
        await reportFinancePurchaseConversion(key);
      } catch (conversionError) {
        // Payment access never depends on an advertising provider being available.
        console.error('Purchase conversion could not be recorded');
      }
      return { paid: true };
    } catch (error) { return { error: getStripeErrorMessage(error) }; }
  });

export const revokeFinanceAdvertisingConsent = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => consentEvidence.parse(input))
  .handler(async ({ data, context }) => {
    const { revokePendingFinanceConversions } = await import('@/lib/meta-conversion.server');
    await revokePendingFinanceConversions(context.userId, data);
  });
