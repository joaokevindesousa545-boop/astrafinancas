import 'fake-indexeddb/auto';
import { beforeAll, describe, expect, it } from 'vitest';
import { serialize, deserialize } from 'node:v8';
import { createDeviceStore } from '@/lib/astra-device-store';

beforeAll(() => { globalThis.structuredClone ??= value => deserialize(serialize(value)); });
const path = (user: string, id: string) => `data/users/${user}/ledger/items/${id}`;

describe('Lançamentos guardados no aparelho', () => {
  it('copia os dados existentes e preserva valor, data e confirmação', async () => {
    const store = createDeviceStore('copy');
    const data = { type: 'despesa', cents: 1990, date: '2026-12-03', paid: true };
    await store.migrate([{ path: path('copy', 'old'), data }]);
    expect(await store.migrated()).toBe(true);
    expect((await store.get(path('copy', 'old')))?.data).toEqual(data);
    await store.close();
  });
  it('mantém alterações locais ao repetir uma cópia da nuvem', async () => {
    const store = createDeviceStore('keep');
    await store.set(path('keep', 'old'), { cents: 5000, paid: true });
    await store.migrate([{ path: path('keep', 'old'), data: { cents: 1000, paid: false } }]);
    expect((await store.get(path('keep', 'old')))?.data).toEqual({ cents: 5000, paid: true });
    await store.close();
  });
  it('persiste lançamento sem servidor e mantém exclusão ao reabrir', async () => {
    const store = createDeviceStore('persist');
    await store.set(path('persist', 'new'), { cents: 150000 });
    await store.close();
    const reopened = createDeviceStore('persist');
    expect((await reopened.get(path('persist', 'new')))?.data['cents']).toBe(150000);
    await reopened.delete(path('persist', 'new'));
    await reopened.close();
    const final = createDeviceStore('persist');
    expect(await final.get(path('persist', 'new'))).toBeUndefined();
    await final.close();
  });
  it('separa os lançamentos de contas diferentes no mesmo aparelho', async () => {
    const a = createDeviceStore('a'); const b = createDeviceStore('b');
    await a.set(path('a', 'one'), { cents: 2000 });
    expect(await b.get(path('a', 'one'))).toBeUndefined();
    await expect(b.set(path('a', 'two'), { cents: 3000 })).rejects.toThrow();
    await a.close(); await b.close();
  });
  it('restaura cópia em outro aparelho sem apagar lançamentos adicionais', async () => {
    const store = createDeviceStore('backup');
    await store.set(path('backup', 'saved'), { cents: 12345, paid: true, series: 'monthly' });
    const backup = await store.backup({ 'astra-cats': '{"receita":["Salário"]}' });
    await store.delete(path('backup', 'saved'));
    await store.set(path('backup', 'extra'), { cents: 500 });
    const settings = await store.restore(backup);
    expect((await store.get(path('backup', 'saved')))?.data).toEqual({ cents: 12345, paid: true, series: 'monthly' });
    expect((await store.get(path('backup', 'extra')))?.data['cents']).toBe(500);
    expect(settings['astra-cats']).toBe('{"receita":["Salário"]}');
    await store.close();
  });
  it('preserva a transparência e a apresentação concluída na cópia de segurança', async () => {
    const store = createDeviceStore('appearance');
    const backup = await store.backup({ 'astra-transparent': '0', 'astra-onboarded': '1', 'outra-configuracao': 'ignorar' });
    const settings = await store.restore(backup);
    expect(settings['astra-transparent']).toBe('0');
    expect(settings['astra-onboarded']).toBe('1');
    expect(settings['outra-configuracao']).toBeUndefined();
    await store.close();
  });
  it('rejeita integralmente uma cópia adulterada sem gravar dados parciais', async () => {
    const store = createDeviceStore('safe');
    const backup = await store.backup({});
    await expect(store.restore({ ...backup, documents: [{ path: path('safe', 'good'), data: { cents: 100 } }, { path: path('other', 'bad'), data: {} }] })).rejects.toThrow();
    expect(await store.get(path('safe', 'good'))).toBeUndefined();
    await store.close();
  });
});