import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@tanstack/react-start', () => ({
  createServerFn: () => {
    const builder = { middleware: () => builder, inputValidator: () => builder, handler: (handler: unknown) => handler };
    return builder;
  },
}));
vi.mock('@tanstack/react-start/server', () => ({ getRequest: vi.fn() }));
vi.mock('@/integrations/supabase/auth-middleware', () => ({ requireSupabaseAuth: {} }));
const mocks = vi.hoisted(() => ({ retrieve: vi.fn(), createStripeClient: vi.fn(), upsert: vi.fn(), prepare: vi.fn(), report: vi.fn() }));
vi.mock('@/lib/stripe.server', () => ({ createStripeClient: mocks.createStripeClient, getStripeErrorMessage: () => 'Falha de pagamento' }));
vi.mock('@/integrations/supabase/client.server', () => ({ supabaseAdmin: { from: () => ({ upsert: mocks.upsert }) } }));
vi.mock('@/lib/meta-conversion.server', () => ({ prepareFinancePurchaseConversion: mocks.prepare, reportFinancePurchaseConversion: mocks.report }));
import { verifyFinancePayment } from '@/lib/access.functions';

const userId = '55555555-5555-4555-8555-555555555555';
const base = { id: 'cs_live_verified', livemode: true, mode: 'payment', amount_total: 1990, currency: 'brl', payment_status: 'paid', metadata: { userId, priceId: 'astra_financas_vitalicio' } };
const verify = verifyFinancePayment as unknown as (args: { data: { environment: 'live' | 'sandbox'; sessionId: string; consent: unknown }; context: { userId: string } }) => Promise<{ error?: string; paid?: boolean }>;
function call(environment: 'live' | 'sandbox' = 'live') {
  return verify({ context: { userId }, data: { environment, sessionId: base.id, consent: { allowed: false, choice: 'denied', at: null, notice: 'fixture' } } });
}
beforeEach(() => {
  vi.stubEnv('VITE_PAYMENTS_CLIENT_TOKEN', 'pk_live_fixture');
  vi.clearAllMocks();
  mocks.createStripeClient.mockReturnValue({ checkout: { sessions: { retrieve: mocks.retrieve } } });
  mocks.upsert.mockResolvedValue({ error: null });
});
afterEach(() => vi.unstubAllEnvs());

describe('Verificação real do handler de pagamento', () => {
  it('recusa ambiente incompatível, preço adulterado, moeda diferente, outra conta e pagamento não confirmado', async () => {
    expect((await call('sandbox')).error).toBeTruthy();
    expect(mocks.retrieve).not.toHaveBeenCalled();
    for (const invalid of [
      { amount_total: 99 }, { currency: 'usd' }, { livemode: false }, { mode: 'subscription' },
      { metadata: { ...base.metadata, userId: '66666666-6666-4666-8666-666666666666' } },
    ]) {
      mocks.retrieve.mockResolvedValueOnce({ ...base, ...invalid });
      expect((await call()).error).toBeTruthy();
    }
    mocks.retrieve.mockResolvedValueOnce({ ...base, payment_status: 'unpaid' });
    expect((await call()).paid).toBe(false);
    expect(mocks.upsert).not.toHaveBeenCalled();
  });
  it('registra uma compra legítima e mantém identificadores para deduplicação', async () => {
    mocks.retrieve.mockResolvedValueOnce(base);
    expect((await call()).paid).toBe(true);
    expect(mocks.upsert).toHaveBeenCalledWith({ session_id: base.id, user_id: userId, environment: 'live', paid: true });
    expect(mocks.prepare).toHaveBeenCalledTimes(1);
    expect(mocks.report).toHaveBeenCalledTimes(1);
  });
});
