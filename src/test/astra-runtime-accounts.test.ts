import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { User } from '@supabase/supabase-js';

const mocks = vi.hoisted(() => ({
  upsert: vi.fn(async () => ({ error: null })),
  set: vi.fn(async () => undefined),
  from: vi.fn(),
  access: vi.fn(async () => ({ allowed: true })),
  get: vi.fn(async (_path: string): Promise<{ path: string; data: Record<string, unknown> } | undefined> => undefined),
  remove: vi.fn(async () => undefined),
  pending: vi.fn(async (): Promise<{ path: string; stamp: number; data?: Record<string, unknown> }[]> => []),
  settle: vi.fn(async (_done: { path: string }[]) => undefined),
  cloudDelete: vi.fn(async (_column: string, _paths: string[]) => ({ error: null })),
  cloudDeleteAll: vi.fn(async (_column: string, _path: string) => ({ error: null })),
  remaining: vi.fn(async () => ({ count: 0, error: null })),
  clearLedger: vi.fn(async () => undefined),
  cloudUpdate: vi.fn(async () => ({ data: [] as { path: string }[], error: null })),
}));

vi.mock('@/integrations/supabase/client', () => ({
  supabase: { from: mocks.from },
}));
vi.mock('@/lib/access.functions', () => ({
  getFinanceAccess: mocks.access,
  grantFinanceLifetime: vi.fn(),
  listFinanceLifetime: vi.fn(),
}));
vi.mock('@/lib/astra-device-store', () => ({
  createDeviceStore: () => ({
    migrated: async () => true,
    needsCloudPull: async () => false,
    pendingChanges: mocks.pending,
    settle: mocks.settle,
    close: async () => undefined,
    get: mocks.get,
    collection: async () => [],
    set: mocks.set,
    delete: mocks.remove,
    clearLedger: mocks.clearLedger,
  }),
}));

import { installAstraRuntime } from '@/lib/astra-runtime';

const user = { id: '11111111-1111-4111-8111-111111111111', email: 'teste@example.com', user_metadata: {} } as User;

beforeEach(() => {
  mocks.upsert.mockClear();
  mocks.set.mockClear();
  mocks.from.mockReset();
  mocks.access.mockReset(); mocks.access.mockResolvedValue({ allowed: true });
  mocks.get.mockReset(); mocks.get.mockResolvedValue(undefined);
  mocks.remove.mockClear();
  mocks.pending.mockReset(); mocks.pending.mockResolvedValue([]);
  mocks.settle.mockClear(); mocks.cloudDelete.mockClear(); mocks.cloudDeleteAll.mockClear(); mocks.clearLedger.mockClear();
  mocks.cloudUpdate.mockReset(); mocks.cloudUpdate.mockResolvedValue({ data: [], error: null });
  mocks.remaining.mockReset(); mocks.remaining.mockResolvedValue({ count: 0, error: null });
  mocks.from.mockImplementation((table: string) => {
    if (table !== 'docs') throw new Error('Unexpected table');
    return { upsert: mocks.upsert, delete: () => ({ eq: () => ({ in: mocks.cloudDelete, like: mocks.cloudDeleteAll }) }),
      select: () => ({ eq: () => ({ in: mocks.remaining, like: mocks.remaining }) }),
      update: () => ({ eq: () => ({ eq: () => ({ select: mocks.cloudUpdate }) }) }) };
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

  it('bloqueia novos lançamentos após o teste sem gravar dados', async () => {
    mocks.access.mockResolvedValue({ allowed: false });
    const purchase = vi.fn();
    const runtime = await installAstraRuntime(user, vi.fn(), purchase);
    runtime.activate();
    const api = Reflect.get(window, 'claude') as { use: (key: string) => Promise<{ doc: (path: string) => { set: (data: Record<string, unknown>) => Promise<void> } }> };
    const db = await api.use('db');
    await expect(db.doc(`data/users/${user.id}/ledger/items/new`).set({ cents: 100 })).rejects.toThrow('Seu teste terminou');
    expect(mocks.set).not.toHaveBeenCalled();
    expect(purchase).toHaveBeenCalledTimes(1);
    runtime.dispose();
  });

  it('permite consultar, editar, confirmar e excluir lançamentos existentes após o teste', async () => {
    mocks.access.mockResolvedValue({ allowed: false });
    const path = `data/users/${user.id}/ledger/items/existing`;
    mocks.get.mockResolvedValue({ path, data: { cents: 100, paid: false } });
    const runtime = await installAstraRuntime(user, vi.fn());
    runtime.activate();
    const api = Reflect.get(window, 'claude') as { use: (key: string) => Promise<{ doc: (path: string) => { get: () => Promise<{ exists: boolean }>; set: (data: Record<string, unknown>) => Promise<void>; delete: () => Promise<void> } }> };
    const db = await api.use('db'); const ref = db.doc(path);
    expect((await ref.get()).exists).toBe(true);
    await ref.set({ cents: 200, paid: false });
    await ref.set({ cents: 200, paid: true });
    await ref.delete();
    expect(mocks.set).toHaveBeenCalledTimes(2);
    expect(mocks.remove).toHaveBeenCalledWith(path);
    expect(mocks.access).not.toHaveBeenCalled();
    runtime.dispose();
  });

  it('envia para a cópia da conta os lançamentos e exclusões feitos no aparelho', async () => {
    const saved = `data/users/${user.id}/ledger/items/saved`, removed = `data/users/${user.id}/ledger/items/removed`;
    mocks.pending.mockResolvedValueOnce([{ path: saved, stamp: 1, data: { cents: 1990 } }, { path: removed, stamp: 2 }]);
    const runtime = await installAstraRuntime(user, vi.fn());
    await vi.waitFor(() => expect(mocks.settle).toHaveBeenCalledTimes(2));
    expect(mocks.upsert).toHaveBeenCalledWith([{ path: saved, parent: `data/users/${user.id}/ledger/items`, owner: user.id, data: { cents: 1990 } }]);
    expect(mocks.cloudDelete).toHaveBeenCalledWith('path', [removed]);
    runtime.dispose();
  });

  it('mantém na fila o que não chegou à cópia da conta', async () => {
    mocks.pending.mockResolvedValueOnce([{ path: `data/users/${user.id}/ledger/items/offline`, stamp: 1, data: { cents: 100 } }]);
    mocks.upsert.mockResolvedValueOnce({ error: { message: 'offline' } } as never);
    const runtime = await installAstraRuntime(user, vi.fn());
    await vi.waitFor(() => expect(mocks.upsert).toHaveBeenCalledTimes(1));
    expect(mocks.settle).not.toHaveBeenCalled();
    runtime.dispose();
  });

  it('ao expirar, sincroniza alterações de registros existentes, nunca insere os novos', async () => {
    const existing = `data/users/${user.id}/ledger/items/existing`;
    const missing = `data/users/${user.id}/ledger/items/new`;
    const change = { path: existing, stamp: 1, data: { cents: 200 } };
    mocks.pending.mockResolvedValueOnce([change, { path: missing, stamp: 2, data: { cents: 100 } }]);
    mocks.upsert.mockResolvedValueOnce({ error: { code: '42501' } } as never);
    mocks.cloudUpdate.mockResolvedValueOnce({ data: [{ path: existing }], error: null });
    const runtime = await installAstraRuntime(user, vi.fn());
    await vi.waitFor(() => expect(mocks.cloudUpdate).toHaveBeenCalledTimes(2));
    expect(mocks.settle).toHaveBeenCalledTimes(1);
    expect(mocks.settle).toHaveBeenCalledWith([change]);
    runtime.dispose();
  });

  it('não confirma apagar lançamentos se a cópia ainda existe na conta', async () => {
    mocks.remaining.mockResolvedValueOnce({ count: 1, error: null });
    const runtime = await installAstraRuntime(user, vi.fn()); runtime.activate();
    const api = Reflect.get(window, 'claude') as { use: (key: string) => Promise<{ wipeData: () => Promise<void> }> };
    const owner = await api.use('user');
    await expect(owner.wipeData()).rejects.toThrow('Não foi possível confirmar');
    expect(mocks.clearLedger).not.toHaveBeenCalled();
    await expect(owner.wipeData()).resolves.toBeUndefined();
    expect(mocks.clearLedger).toHaveBeenCalledTimes(1);
    runtime.dispose();
  });

  it('mantém exclusões na fila quando o RLS não apaga a cópia', async () => {
    const removed = `data/users/${user.id}/ledger/items/removed`;
    mocks.pending.mockResolvedValueOnce([{ path: removed, stamp: 1 }]);
    mocks.remaining.mockResolvedValueOnce({ count: 1, error: null });
    const runtime = await installAstraRuntime(user, vi.fn());
    await vi.waitFor(() => expect(mocks.remaining).toHaveBeenCalled());
    expect(mocks.settle).not.toHaveBeenCalled();
    runtime.dispose();
  });

  it('consulta o acesso confirmado antes de salvar um novo lançamento', async () => {
    const runtime = await installAstraRuntime(user, vi.fn()); runtime.activate();
    const api = Reflect.get(window, 'claude') as { use: (key: string) => Promise<{ doc: (path: string) => { set: (data: Record<string, unknown>) => Promise<void> } }> };
    const db = await api.use('db'); const path = `data/users/${user.id}/ledger/items/paid`;
    await db.doc(path).set({ cents: 1990 });
    expect(mocks.access).toHaveBeenCalledTimes(1);
    expect(mocks.set).toHaveBeenCalledWith(path, { cents: 1990 });
    runtime.dispose();
  });
});

describe('Preferências entregues somente pelo runtime autenticado', () => {
  it('mantém escopos e limpa a aparência do documento pai no logout ou na troca de conta', async () => {
    const a = await installAstraRuntime(user, vi.fn());
    a.preferences.set('astra-transparent','1');
    a.preferences.set('astra-cats','{"extra":["A"]}');
    a.activate();
    expect(document.documentElement.classList.contains('astra-solid')).toBe(false);
    expect(Reflect.get(window,'claude').preferences).toBe(a.preferences);
    const b = await installAstraRuntime({ ...user, id:'22222222-2222-4222-8222-222222222222' }, vi.fn());
    b.activate();
    expect(b.preferences.get('astra-cats')).toBeNull();
    expect(document.documentElement.classList.contains('astra-solid')).toBe(true);
    a.dispose();
    expect(Reflect.get(window,'claude').preferences).toBe(b.preferences);
    expect(document.documentElement.classList.contains('astra-solid')).toBe(true);
    b.dispose();
    expect(Reflect.get(window,'claude')).toBeUndefined();
    expect(document.documentElement.classList.contains('astra-solid')).toBe(false);
    const returned = await installAstraRuntime(user, vi.fn());
    returned.activate();
    expect(returned.preferences.get('astra-cats')).toContain('"A"');
    expect(returned.preferences.get('astra-transparent')).toBe('1');
    returned.dispose();
  });
});
