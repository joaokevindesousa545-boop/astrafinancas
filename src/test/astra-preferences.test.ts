import { describe, expect, it } from 'vitest';
import { createAstraPreferences, portablePreferences } from '@/lib/astra-preferences';

function device(seed: Record<string, string> = {}) {
  const data = new Map(Object.entries(seed));
  return {
    data, getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
  };
}

describe('Preferências vinculadas à conta autenticada', () => {
  it('separa categorias, valores ocultos, apresentação, aparência e mídia, preservando a cópia antiga sem atribuição', () => {
    const legacy = {
      'astra-cats': '{"extra":["Categoria antiga privada"]}',
      'astra-transparent': '1', 'astra-hide-saldo': '1',
      'astra-onboarded': '1', 'astra-intro-started': '123456',
      'astra.bg.v1': '{"k":"image","s":{"l":0.4,"d":0.3}}',
    };
    const storage = device(legacy);
    const a = createAstraPreferences('account-a', storage), b = createAstraPreferences('account-b', storage);
    for (const key of Object.keys(legacy)) { expect(a.get(key)).toBeNull(); expect(b.get(key)).toBeNull(); }
    expect(a.snapshotPortable()).toEqual({});
    expect(a.backgroundDatabase).not.toBe(b.backgroundDatabase);
    expect(a.backgroundDatabase).not.toBe('astra-bg');
    a.applyPortable({ 'astra-cats': '{"extra":["Minha categoria A"]}', 'astra-transparent': '1', 'astra-hide-receita': '1', 'astra-onboarded': '1', 'astra-intro-started': '456789', 'astra-theme': 'dark' });
    a.set('astra.bg.v1', '{"k":"video","s":{"l":0.3,"d":0.5}}');
    b.applyPortable({ 'astra-cats': '{"extra":["Minha categoria B"]}', 'astra-theme': 'light' });
    const reopened = createAstraPreferences('account-a', storage);
    expect(reopened.get('astra-cats')).toContain('Minha categoria A');
    expect(reopened.get('astra-transparent')).toBe('1');
    expect(reopened.get('astra-hide-receita')).toBe('1');
    expect(reopened.get('astra-intro-started')).toBe('456789');
    expect(reopened.get('astra-theme')).toBe('dark');
    expect(reopened.get('astra.bg.v1')).toContain('video');
    expect(b.get('astra-transparent')).toBeNull();
    expect(b.get('astra-hide-receita')).toBeNull();
    expect(b.get('astra-intro-started')).toBeNull();
    expect(b.get('astra.bg.v1')).toBeNull();
    expect(b.get('astra-cats')).toContain('Minha categoria B');
    expect(reopened.snapshotPortable()).not.toHaveProperty('astra.bg.v1');
    reopened.remove('astra-cats'); // existing "Excluir todos os dados" action clears only own categories
    expect(a.get('astra-cats')).toBeNull();
    expect(b.get('astra-cats')).toContain('Minha categoria B');
    for (const [key,value] of Object.entries(legacy)) expect(storage.data.get(key)).toBe(value);
  });

  it('não importa mídia, chaves estranhas nem preferências de outra conta através de um arquivo de preferências', () => {
    const storage = device(), a = createAstraPreferences('a:b', storage), b = createAstraPreferences('a%3Ab', storage);
    expect(a.storageKey).not.toBe(b.storageKey);
    expect(a.backgroundDatabase).not.toBe(b.backgroundDatabase);
    expect(portablePreferences({ 'astra-cats':'{}', 'astra.bg.v1':'private', 'astra-hide-random':'1', 'astra:preferences:v2:other':'private', 'astra-theme':'dark' }))
      .toEqual({ 'astra-cats':'{}', 'astra-theme':'dark' });
    a.set('astra.bg.v1','own-local-background');
    expect(a.applyPortable({ 'astra-cats':'{}', 'astra.bg.v1':'foreign', 'astra:preferences:v2:other':'private' })).toBe(true);
    expect(a.get('astra.bg.v1')).toBe('own-local-background');
    expect(a.snapshotPortable()).toEqual({ 'astra-cats':'{}' });
    expect(b.snapshotPortable()).toEqual({});
  });

  it('guarda a dica de meses futuros apenas por conta e aparelho, sem backup nem timestamp da apresentação', () => {
    const storage=device({'astra-future-hint-seen':'1'});
    const a=createAstraPreferences('account-a',storage), b=createAstraPreferences('account-b',storage);
    expect(a.get('astra-future-hint-seen')).toBeNull();
    a.set('astra-intro-started','123456');
    expect(a.set('astra-future-hint-seen','1')).toBe(true);
    expect(createAstraPreferences('account-a',storage).get('astra-future-hint-seen')).toBe('1');
    expect(b.get('astra-future-hint-seen')).toBeNull();
    expect(a.get('astra-intro-started')).toBe('123456');
    expect(a.snapshotPortable()).not.toHaveProperty('astra-future-hint-seen');
    b.applyPortable({'astra-future-hint-seen':'1'});
    expect(b.get('astra-future-hint-seen')).toBeNull();
  });

  it('não recorre ao armazenamento legado se o navegador falhar; mudanças temporárias só vivem nesta instância', () => {
    const failed = { getItem: (_key: string) => { throw Error('blocked'); }, setItem: (_key: string, _value: string) => { throw Error('blocked'); } };
    const a = createAstraPreferences('a', failed);
    expect(a.set('astra-transparent','1')).toBe(false);
    expect(a.get('astra-transparent')).toBe('1');
    expect(createAstraPreferences('b', failed).get('astra-transparent')).toBeNull();
    expect(createAstraPreferences('a', failed).get('astra-transparent')).toBeNull();
  });
});
