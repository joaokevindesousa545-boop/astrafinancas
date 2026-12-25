import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;
const mocks = vi.hoisted(() => ({
  rows: { finance_purchases: [] as Row[], finance_ad_conversions: [] as Row[] },
  getRequest: vi.fn(), getRequestIP: vi.fn(), verifyWebhook: vi.fn(),
}));
vi.mock('@tanstack/react-start/server', () => ({ getRequest: mocks.getRequest, getRequestIP: mocks.getRequestIP }));
vi.mock('@tanstack/react-router', () => ({ createFileRoute: () => (config: unknown) => config }));
vi.mock('@/lib/stripe.server', () => ({ verifyWebhook: mocks.verifyWebhook }));
vi.mock('@/integrations/supabase/client.server', () => ({
  supabaseAdmin: { from: (table: keyof typeof mocks.rows) => {
    const rows = mocks.rows[table];
    const filters: ((row: Row) => boolean)[] = [];
    let patch: Row | null = null;
    const execute = () => {
      const matched = rows.filter((row) => filters.every((filter) => filter(row)));
      if (patch) for (const row of matched) Object.assign(row, patch);
      return { data: matched, error: null };
    };
    const chain = {
      select: () => chain,
      eq: (key: string, value: unknown) => { filters.push(row => row[key] === value); return chain; },
      is: (key: string, value: unknown) => { filters.push(row => (row[key] ?? null) === value); return chain; },
      in: (key: string, values: unknown[]) => { filters.push(row => values.includes(row[key])); return chain; },
      or: (condition: string) => { const cutoff = condition.split('claimed_at.lt.')[1] ?? ''; filters.push(row => !row['claimed_at'] || String(row['claimed_at']) < cutoff); return chain; },
      update: (value: Row) => { patch = value; return chain; },
      maybeSingle: async () => { const data = execute().data[0]; return { data: data ? { ...data } : null, error: null }; },
      then: (resolve: (result: ReturnType<typeof execute>) => unknown) => Promise.resolve(resolve(execute())),
      upsert: async (value: Row, options?: { ignoreDuplicates?: boolean }) => {
        const row = rows.find(r => r['session_id'] === value['session_id']);
        if (!row) rows.push({ claimed_at: null, sent_at: null, ...value });
        else if (!options?.ignoreDuplicates) Object.assign(row, value);
        return { data: null, error: null };
      },
    };
    return chain;
  } },
}));

import { prepareFinancePurchaseConversion, reportFinancePurchaseConversion, revokePendingFinanceConversions } from '@/lib/meta-conversion.server';
import { Route } from '@/routes/api/public/payments/webhook';

const key = { sessionId: 'cs_live_customer', userId: '11111111-1111-4111-8111-111111111111', environment: 'live' as const };
const consent = { allowed: true, choice: 'granted' as const, at: Date.now() - 1000, notice: 'notice' };
const denied = { ...consent, allowed: false, choice: 'denied' as const };
const fetchMock = vi.fn();
const confirmedAt = 1_800_000_000;
function webhook(sessionId = key.sessionId, env = 'live', status = 'paid', overrides: Row = {}, eventLive = env === 'live') {
  mocks.verifyWebhook.mockResolvedValue({ type: 'checkout.session.async_payment_succeeded', created: confirmedAt, livemode: eventLive,
    data: { object: { id: sessionId, payment_status: status, mode: 'payment', livemode: env === 'live', amount_total: 1990, currency: 'brl', metadata: { userId: key.userId, priceId: 'astra_financas_vitalicio' }, ...overrides } } });
  const post = (Route as unknown as { server: { handlers: { POST: (arg: { request: Request }) => Promise<Response> } } }).server.handlers.POST;
  return post({ request: new Request(`https://financasmax.com/api/public/payments/webhook?env=${env}`, { method: 'POST' }) });
}

beforeEach(() => {
  mocks.rows.finance_purchases.length = 0;
  mocks.rows.finance_ad_conversions.length = 0;
  mocks.getRequest.mockReturnValue(new Request('https://financasmax.com/', { headers: { 'user-agent': 'customer-browser' } }));
  mocks.getRequestIP.mockReturnValue('192.0.2.10');
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => Response.json({ events_received: 1 }));
  vi.stubGlobal('fetch', fetchMock);
  vi.stubEnv('LOVABLE_API_KEY', 'mock-lovable');
  vi.stubEnv('META_ADS_API_KEY', 'mock-meta');
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe('Confirmação Pix independente do navegador', () => {
  it('não envia no checkout nem antes de Stripe confirmar; envia depois mesmo sem retorno do cliente', async () => {
    await prepareFinancePurchaseConversion(key, consent);
    expect(mocks.rows.finance_ad_conversions[0]?.['event_time']).toBe(0);
    expect(mocks.rows.finance_ad_conversions[0]?.['consent_at']).toBe(new Date(consent.at).toISOString());
    expect(await reportFinancePurchaseConversion(key)).toBe(false);
    expect((await webhook(key.sessionId, 'live', 'unpaid')).status).toBe(200);
    expect(fetchMock).not.toHaveBeenCalled();
    mocks.getRequest.mockReturnValue(new Request('https://financasmax.com/api/public/payments/webhook', { headers: { 'user-agent': 'Stripe' } }));
    mocks.getRequestIP.mockReturnValue('198.51.100.20');
    expect((await webhook()).status).toBe(200);
    expect(mocks.rows.finance_purchases[0]?.['paid']).toBe(true);
    const payload = JSON.parse(fetchMock.mock.calls[0]?.[1].body);
    expect(payload.data[0]).toMatchObject({ event_name: 'Purchase', event_id: key.sessionId, event_time: confirmedAt,
      user_data: { client_user_agent: 'customer-browser', client_ip_address: '192.0.2.10' }, custom_data: { value: 19.9, currency: 'BRL' } });
    expect((await webhook()).status).toBe(200);
    expect(await reportFinancePurchaseConversion(key)).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('preserva a compra e tenta novamente após falha de rede', async () => {
    await prepareFinancePurchaseConversion(key, consent);
    fetchMock.mockRejectedValueOnce(new Error('network'));
    expect((await webhook()).status).toBe(500);
    expect(mocks.rows.finance_purchases[0]?.['paid']).toBe(true);
    expect(mocks.rows.finance_ad_conversions[0]?.['claimed_at']).toBeNull();
    expect((await webhook()).status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('pede repetição quando o navegador e o webhook competem pelo mesmo envio', async () => {
    await prepareFinancePurchaseConversion(key, consent);
    let finish: (value: Response) => void = () => undefined;
    fetchMock.mockImplementationOnce(() => new Promise<Response>(resolve => { finish = resolve; }));
    const first = webhook();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect((await webhook()).status).toBe(500);
    finish(Response.json({ events_received: 1 }));
    expect((await first).status).toBe(200);
    expect((await webhook()).status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('não envia testes, checkout recusado, consentimento retirado ou compra sem evidência', async () => {
    await prepareFinancePurchaseConversion({ ...key, environment: 'sandbox', sessionId: 'cs_test_customer' }, consent);
    expect((await webhook('cs_test_customer', 'sandbox')).status).toBe(200);
    await prepareFinancePurchaseConversion(key, consent);
    await revokePendingFinanceConversions(key.userId, denied);
    expect((await webhook()).status).toBe(200);
    await prepareFinancePurchaseConversion({ ...key, sessionId: 'cs_live_denied' }, denied);
    expect((await webhook('cs_live_denied')).status).toBe(200);
    expect((await webhook('cs_live_unknown')).status).toBe(200);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mocks.rows.finance_purchases).toHaveLength(4);
  });

  it('não libera pagamento com valor, moeda, modo, metadata ou ambiente incorretos', async () => {
    for (const invalid of [
      { amount_total: 100 }, { currency: 'usd' }, { mode: 'subscription' },
      { livemode: false }, { metadata: { userId: 'not-a-user', priceId: 'astra_financas_vitalicio' } },
      { metadata: { userId: key.userId, priceId: 'different' } },
    ]) {
      expect((await webhook(key.sessionId, 'live', 'paid', invalid)).status).toBe(200);
    }
    expect((await webhook('cs_test_customer', 'live')).status).toBe(200);
    expect((await webhook(key.sessionId, 'live', 'paid', {}, false)).status).toBe(400);
    expect(mocks.rows.finance_purchases).toHaveLength(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('não envia eventos legados ou atuais sem consentimento positivo', async () => {
    await prepareFinancePurchaseConversion(key, { ...consent, choice: 'not_required' });
    expect(mocks.rows.finance_ad_conversions[0]?.['consent_choice']).toBe('unanswered');
    if (mocks.rows.finance_ad_conversions[0]) mocks.rows.finance_ad_conversions[0]['consent_choice'] = 'not_required';
    expect((await webhook()).status).toBe(200);
    expect(mocks.rows.finance_purchases).toHaveLength(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('respeita Global Privacy Control mesmo quando a evidência do navegador diz sim', async () => {
    mocks.getRequest.mockReturnValue(new Request('https://financasmax.com/', { headers: { 'sec-gpc': '1' } }));
    await prepareFinancePurchaseConversion(key, consent);
    expect((await webhook()).status).toBe(200);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
