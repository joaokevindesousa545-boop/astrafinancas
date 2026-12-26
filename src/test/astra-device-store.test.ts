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
    await store.set(path('backup', 'saved'), { cents: 12345, paid: false, manualConfirmation: true, series: 'monthly' });
    const backup = await store.backup({ 'astra-cats': '{"receita":["Salário"]}', 'astra-transparent': '0', 'astra-onboarded': '1', 'astra-intro-started': '1796083200000' });
    await store.delete(path('backup', 'saved'));
    await store.set(path('backup', 'extra'), { cents: 500 });
    const { settings, legacySettings } = await store.restore(backup);
    expect(backup.version).toBe(2);
    expect(backup.settingsOwner).toBe('backup');
    expect(legacySettings).toEqual({});
    expect((await store.get(path('backup', 'saved')))?.data).toEqual({ cents: 12345, paid: false, manualConfirmation: true, series: 'monthly' });
    expect((await store.get(path('backup', 'extra')))?.data['cents']).toBe(500);
    expect(settings['astra-cats']).toBe('{"receita":["Salário"]}');
    expect(settings['astra-transparent']).toBe('0');
    expect(settings['astra-onboarded']).toBe('1');
    expect(settings['astra-intro-started']).toBe('1796083200000');
    await store.close();
  });
  it('exclui todos os lançamentos da conta sem tocar no cadastro nem em outra conta', async () => {
    const store = createDeviceStore('wipe'); const other = createDeviceStore('wipe-other');
    await store.set(path('wipe', 'one'), { cents: 100 });
    await store.set(path('wipe', 'two'), { cents: 200 });
    await store.set('contas/wipe', { empresa: 'Loja' });
    await other.set(path('wipe-other', 'keep'), { cents: 300 });
    await store.clearLedger();
    expect(await store.collection('data/users/wipe/ledger/items')).toEqual([]);
    expect((await store.get('contas/wipe'))?.data['empresa']).toBe('Loja');
    expect(await store.migrated()).toBe(true);
    expect((await other.get(path('wipe-other', 'keep')))?.data['cents']).toBe(300);
    await store.close(); await other.close();
  });
  it('rejeita integralmente uma cópia adulterada sem gravar dados parciais', async () => {
    const store = createDeviceStore('safe');
    const backup = await store.backup({});
    await expect(store.restore({ ...backup, documents: [{ path: path('safe', 'good'), data: { cents: 100 } }, { path: path('other', 'bad'), data: {} }] })).rejects.toThrow();
    expect(await store.get(path('safe', 'good'))).toBeUndefined();
    await store.close();
  });
  it('guarda na fila da cópia da conta o que foi criado, alterado e excluído', async () => {
    const store = createDeviceStore('queue');
    await store.set(path('queue', 'kept'), { cents: 100 });
    await store.set(path('queue', 'gone'), { cents: 200 });
    await store.delete(path('queue', 'gone'));
    const changes = await store.pendingChanges();
    expect(changes.map(change => [change.path, change.data])).toEqual([[path('queue', 'gone'), undefined], [path('queue', 'kept'), { cents: 100 }]]);
    await store.set(path('queue', 'kept'), { cents: 150 });
    await store.settle(changes);
    expect((await store.pendingChanges()).map(change => change.data)).toEqual([{ cents: 150 }]);
    await store.close();
  });
  it('recupera a cópia da conta em aparelho vazio, mas não depois de excluir tudo', async () => {
    const store = createDeviceStore('fresh');
    expect(await store.needsCloudPull()).toBe(true);
    await store.migrate([]);
    expect(await store.needsCloudPull()).toBe(true);
    await store.migrate([{ path: path('fresh', 'old'), data: { cents: 100 } }]);
    expect(await store.needsCloudPull()).toBe(false);
    expect(await store.pendingChanges()).toEqual([]);
    await store.clearLedger();
    expect(await store.needsCloudPull()).toBe(false);
    await store.close();
  });
});
describe('Proteção de exclusões offline e validação de backup', () => {
  it('não recupera o último lançamento excluído antes de enviar a exclusão à nuvem', async () => {
    const key = path('offline-last','last');
    const original = { path: key, data: { cents: 1990, date: '2026-12-03' } };
    const store = createDeviceStore('offline-last');
    await store.migrate([original]);
    await store.delete(key);
    await store.close();
    const reopened = createDeviceStore('offline-last');
    expect(await reopened.needsCloudPull()).toBe(false);
    // Mesmo que uma leitura da nuvem já tenha começado, sua cópia atrasada
    // não pode substituir a exclusão ainda pendente.
    await reopened.migrate([original]);
    expect(await reopened.get(key)).toBeUndefined();
    const pending = await reopened.pendingChanges();
    expect(pending).toHaveLength(1);
    expect(pending[0]?.path).toBe(key);
    expect(pending[0]?.data).toBeUndefined();
    await reopened.settle(pending);
    expect(await reopened.pendingChanges()).toEqual([]);
    await reopened.close();
  });

  it('rejeita valores imprecisos e datas impossíveis antes de importar qualquer registro', async () => {
    const store = createDeviceStore('invalid-backup');
    const backup = await store.backup({});
    const good = { path: path('invalid-backup','good'), data: { cents: 100, date: '2024-02-29' } };
    for (const invalid of [
      { cents: 1e20, date: '2026-12-03' },
      { cents: -1, date: '2026-12-03' },
      { cents: 1.25, date: '2026-12-03' },
      { cents: 100, date: '2026-02-29' },
      { cents: 100, date: '2026-13-01' },
    ]) {
      await expect(store.restore({ ...backup, documents: [good, { path: path('invalid-backup','bad'), data: invalid }] })).rejects.toThrow();
      expect(await store.get(good.path)).toBeUndefined();
    }
    await store.restore({ ...backup, documents: [good, { path: path('invalid-backup','legacy'), data: { cents: '100', date: '' } }] });
    expect((await store.get(good.path))?.data).toEqual(good.data);
    expect((await store.get(path('invalid-backup','legacy')))?.data['cents']).toBe('100');
    await store.close();
  });
});

describe('Cópias manuais com preferências da conta', () => {
  it('restaura v1 da própria conta, mas entrega as preferências antigas somente como opção explícita', async () => {
    const a = createDeviceStore('legacy-prefs-a'), b = createDeviceStore('legacy-prefs-b');
    const previous = {
      format: 'astra-finances-device', version: 1, userId: 'legacy-prefs-a',
      documents: [{ path: path('legacy-prefs-a','one'), data: { cents: 4200, date: '2026-12-25' } }],
      settings: { 'astra-cats': '{"extra":["Categoria anterior"]}', 'astra-transparent':'1', 'astra.bg.v1':'foreign media', 'foreign':'not allowed' },
    };
    await expect(b.restore(previous)).rejects.toThrow('ou de outra conta');
    expect(await b.collection('data/users/legacy-prefs-b/ledger/items')).toEqual([]);
    const candidate = await a.restore(previous);
    expect(candidate.settings).toEqual({});
    expect(candidate.legacySettings).toEqual({ 'astra-cats': '{"extra":["Categoria anterior"]}', 'astra-transparent':'1' });
    expect((await a.get(path('legacy-prefs-a','one')))?.data['cents']).toBe(4200);
    await a.close(); await b.close();
  });

  it('exporta v2 sem mídia e recusa usuário ou proprietário de settings divergente antes de alterar dados', async () => {
    const a = createDeviceStore('modern-prefs-a'), b = createDeviceStore('modern-prefs-b');
    const backup = await a.backup({ 'astra-cats':'{"extra":["A"]}', 'astra-theme':'dark', 'astra.bg.v1':'local media', 'foreign':'bad' });
    expect(backup).toMatchObject({ version:2, userId:'modern-prefs-a', settingsOwner:'modern-prefs-a', settings:{'astra-cats':'{"extra":["A"]}', 'astra-theme':'dark'} });
    expect(backup.settings).not.toHaveProperty('astra.bg.v1'); expect(backup.settings).not.toHaveProperty('foreign');
    await expect(b.restore(backup)).rejects.toThrow();
    await expect(a.restore({ ...backup, settingsOwner:'modern-prefs-b' })).rejects.toThrow();
    expect((await a.restore(backup)).legacySettings).toEqual({});
    await a.close(); await b.close();
  });
});
