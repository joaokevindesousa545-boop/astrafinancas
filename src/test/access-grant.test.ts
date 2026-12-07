import { beforeEach, describe, expect, it, vi } from 'vitest';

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

const admin = vi.hoisted(() => ({
  from: vi.fn(),
}));
vi.mock('@/integrations/supabase/client.server', () => ({ supabaseAdmin: admin }));

import { grantFinanceLifetime, listFinanceLifetime } from '@/lib/access.functions';

type Context = {
  userId: string;
  supabase: {
    rpc: (name: string, args: unknown) => Promise<{ data: boolean; error: null }>;
    from: (table: string) => unknown;
  };
};
type Grant = (args: { data: { userId: string }; context: Context }) => Promise<{ granted: boolean }>;
type List = (args: { data: { userIds: string[]; environment: 'live' }; context: Context }) => Promise<{ lifetimeIds: string[] }>;
const grant = grantFinanceLifetime as unknown as Grant;
const list = listFinanceLifetime as unknown as List;
const targetId = '11111111-1111-4111-8111-111111111111';

function caller(isAdmin: boolean) {
  return {
    userId: '22222222-2222-4222-8222-222222222222',
    supabase: {
      rpc: async () => ({ data: isAdmin, error: null }),
      from: (table: string) => {
        if (table !== 'profiles') throw new Error('Unexpected table');
        const chain = {
          select: () => chain,
          eq: () => chain,
          maybeSingle: async () => ({ data: { id: targetId }, error: null }),
        };
        return chain;
      },
    },
  } satisfies Context;
}

beforeEach(() => { admin.from.mockReset(); });

describe('Liberação manual de acesso vitalício', () => {
  it('uma conta comum não pode liberar acesso nem consultar o de outras contas', async () => {
    const context = caller(false);
    await expect(grant({ data: { userId: targetId }, context })).rejects.toThrow('Somente o proprietário');
    await expect(list({ data: { userIds: [targetId], environment: 'live' }, context })).rejects.toThrow('Somente o proprietário');
    expect(admin.from).not.toHaveBeenCalled();
  });

  it('a liberação antes do teste não cria uma data de início', async () => {
    const insert = vi.fn(async () => ({ error: null }));
    const chain = {
      select: () => chain,
      eq: () => chain,
      maybeSingle: async () => ({ data: null, error: null }),
      insert,
    };
    admin.from.mockImplementation((table: string) => {
      if (table !== 'finance_access') throw new Error('Unexpected table');
      return chain;
    });
    await expect(grant({ data: { userId: targetId }, context: caller(true) })).resolves.toEqual({ granted: true });
    expect(insert).toHaveBeenCalledWith({ user_id: targetId, legacy_access: true, trial_started_at: null });
  });

  it('a liberação durante o teste preserva a data já iniciada', async () => {
    const started = '2026-12-05T16:34:00Z';
    const update = vi.fn(() => ({ eq: vi.fn(async () => ({ error: null })) }));
    const insert = vi.fn();
    const chain = {
      select: () => chain,
      eq: () => chain,
      maybeSingle: async () => ({ data: { trial_started_at: started }, error: null }),
      update,
      insert,
    };
    admin.from.mockImplementation(() => chain);
    await grant({ data: { userId: targetId }, context: caller(true) });
    expect(update).toHaveBeenCalledWith({ legacy_access: true });
    expect(insert).not.toHaveBeenCalled();
  });
});
