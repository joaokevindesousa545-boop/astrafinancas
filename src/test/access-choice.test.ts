import { describe, expect, it, vi } from 'vitest';

vi.mock('@tanstack/react-start', () => ({
  createServerFn: () => {
    const builder = {
      middleware: () => builder,
      inputValidator: () => builder,
      handler: (handler: unknown) => handler,
    };
    return builder;
  },
}));
vi.mock('@tanstack/react-start/server', () => ({ getRequest: vi.fn() }));
vi.mock('@/integrations/supabase/auth-middleware', () => ({ requireSupabaseAuth: {} }));
vi.mock('@/lib/stripe.server', () => ({ createStripeClient: vi.fn(), getStripeErrorMessage: vi.fn() }));

import { getFinanceAccess, startFinanceTrial } from '@/lib/access.functions';

function account(started: string | null = null, lifetime = false, paid?: 'live' | 'sandbox') {
  const state = { started, queriedEnvironment: '' };
  const rpc = vi.fn(async (name: string) => {
    if (name === 'start_finance_trial') {
      state.started ??= '2026-12-05T16:34:00Z';
      return { data: state.started, error: null };
    }
    return { data: false, error: null };
  });
  const supabase = {
    rpc,
    from: (table: string) => {
      const chain = {
        select: () => chain,
        eq: (column: string, value: string) => { if (column === 'environment') state.queriedEnvironment = value; return chain; },
        maybeSingle: async () => ({ data: state.started || lifetime ? { trial_started_at: state.started, legacy_access: lifetime } : null, error: null }),
        limit: async () => ({ data: state.queriedEnvironment === paid ? [{ session_id: 'existing' }] : [], error: null }),
      };
      if (table !== 'finance_access' && table !== 'finance_purchases') throw new Error('Unexpected table');
      return chain;
    },
  };
  return { context: { supabase, userId: 'test-user' }, rpc, state };
}

type TestAccount = ReturnType<typeof account>;
// The mock above exposes the actual handlers without TanStack's transport wrapper.
const read = getFinanceAccess as unknown as (args: { data: { environment: 'live' | 'sandbox' }; context: TestAccount['context'] }) => Promise<{ allowed: boolean; lifetime: boolean; trialStarted: boolean; expiresAt: number }>;
const choose = startFinanceTrial as unknown as (args: { context: TestAccount['context'] }) => Promise<{ started: boolean }>;

describe('Venda direta sem novos testes gratuitos', () => {
  it('consultar acesso não inicia o teste nem libera uma conta nova', async () => {
    const user = account();
    const access = await read({ data: { environment: 'live' }, context: user.context });
    expect(access.allowed).toBe(false);
    expect(access.trialStarted).toBe(false);
    expect(user.state.started).toBeNull();
    expect(user.rpc).not.toHaveBeenCalledWith('start_finance_trial');
  });

  it('recusa iniciar um novo teste sem criar prazo nem chamar o RPC', async () => {
    const user = account();
    await expect(choose({ context: user.context })).rejects.toThrow('O teste grátis não está mais disponível.');
    expect(user.state.started).toBeNull();
    expect(user.rpc).not.toHaveBeenCalled();
  });

  it('preserva o prazo de um teste existente sem permitir renovação', async () => {
    const user = account('2020-01-01T00:00:00Z');
    await expect(choose({ context: user.context })).rejects.toThrow('O teste grátis não está mais disponível.');
    const access = await read({ data: { environment: 'live' }, context: user.context });
    expect(access.allowed).toBe(false);
    expect(user.state.started).toBe('2020-01-01T00:00:00Z');
    expect(access.expiresAt).toBe(Date.parse('2020-01-04T00:00:00Z'));
  });

  it('honra até o vencimento o teste que já tinha sido iniciado', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-05T16:34:00Z'));
    try {
      const user = account('2026-12-05T16:34:00Z');
      const access = await read({ data: { environment: 'live' }, context: user.context });
      expect(access.allowed).toBe(true);
      expect(access.expiresAt).toBe(Date.parse('2026-12-08T16:34:00Z'));
      expect(user.rpc).not.toHaveBeenCalledWith('start_finance_trial');
    } finally { vi.useRealTimers(); }
  });

  it('usa ambiente da implantação, não o ambiente escolhido pelo navegador', async () => {
    vi.stubEnv('VITE_PAYMENTS_CLIENT_TOKEN', 'pk_live_fixture');
    try {
      const sandboxOnly = account(null, false, 'sandbox');
      const liveOnly = account(null, false, 'live');
      const bypass = await read({ data: { environment: 'sandbox' }, context: sandboxOnly.context });
      expect(bypass.allowed).toBe(false);
      expect(sandboxOnly.state.queriedEnvironment).toBe('live');
      const priorPurchase = await read({ data: { environment: 'sandbox' }, context: liveOnly.context });
      expect(priorPurchase.lifetime).toBe(true);
    } finally { vi.unstubAllEnvs(); }
  });

  it('preserva acesso vitalício sem exigir teste', async () => {
    const user = account(null, true);
    const access = await read({ data: { environment: 'live' }, context: user.context });
    expect(access.lifetime).toBe(true);
    expect(access.allowed).toBe(true);
    expect(user.state.started).toBeNull();
  });
});