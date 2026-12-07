import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { User } from '@supabase/supabase-js';

const mocks = vi.hoisted(() => ({
  upsert: vi.fn(async () => ({ error: null })),
  set: vi.fn(async () => undefined),
  from: vi.fn(),
}));

vi.mock('@/integrations/supabase/client', () => ({
  supabase: { from: mocks.from },
}));
vi.mock('@/lib/access.functions', () => ({
  grantFinanceLifetime: vi.fn(),
  listFinanceLifetime: vi.fn(),
}));
vi.mock('@/lib/astra-device-store', () => ({
  createDeviceStore: () => ({
    migrated: async () => true,
    close: async () => undefined,
    get: async () => undefined,
    collection: async () => [],
    set: mocks.set,
    delete: async () => undefined,
  }),
}));

import { installAstraRuntime } from '@/lib/astra-runtime';

const user = { id: '11111111-1111-4111-8111-111111111111', email: 'teste@example.com', user_metadata: {} } as User;

beforeEach(() => {
  mocks.upsert.mockClear();
  mocks.set.mockClear();
  mocks.from.mockReset();
  mocks.from.mockImplementation((table: string) => {
    if (table !== 'docs') throw new Error('Unexpected table');
    return { upsert: mocks.upsert };
  });
});

describe('Cadastro on-line e lançamentos no aparelho', () => {
  it('mantém o cadastro visível para o proprietário sem sincronizar lançamentos', async () => {
    const runtime = await installAstraRuntime(user, vi.fn());
    runtime.activate();
    type Db = { doc: (path: string) => { set: (data: Record<string, unknown>) => Promise<void> } };
    const api = Reflect.get(window, 'claude') as { use: (key: string) => Promise<Db | null> } | undefined;
    if (!api) throw new Error('Runtime not installed');
    const db = await api.use('db');
    if (!db) throw new Error('Database API not available');

    const account = { createdAt: 1, empresa: 'Empresa teste' };
    await db.doc(`contas/${user.id}`).set(account);
    expect(mocks.upsert).toHaveBeenCalledWith({ path: `contas/${user.id}`, parent: 'contas', owner: user.id, data: account });

    await db.doc(`data/users/${user.id}/ledger/items/lancamento-teste`).set({ desc: 'Somente local', cents: 100 });
    expect(mocks.upsert).toHaveBeenCalledTimes(1);
    expect(mocks.set).toHaveBeenCalledTimes(2);
    runtime.dispose();
  });
});
