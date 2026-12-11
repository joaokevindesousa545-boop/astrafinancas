import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { JSDOM, VirtualConsole } from 'jsdom';
import { afterEach, describe, expect, it } from 'vitest';

const html = readFileSync(resolve(process.cwd(), 'public/astra.html'), 'utf8');
const apps: JSDOM[] = [];

function openAstra(saved: Record<string, string> = {}, signedIn = false, now = Date.now()) {
  const errors: Error[] = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', error => errors.push(error));
  const dom = new JSDOM(html, {
    url: 'https://astra.test/',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    virtualConsole,
    beforeParse(window) {
      window.Date.now = () => now;
      Object.entries(saved).forEach(([key, value]) => window.localStorage.setItem(key, value));
      Object.defineProperty(window, 'matchMedia', {
        writable: true,
        value: (query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }),
      });
      Object.defineProperty(window, 'scrollTo', { writable: true, value() {} });
      window.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
      window.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); this.dispatchEvent(new window.Event('close')); };
      if (signedIn) {
        const snapshot = { docs: [], metadata: { fromCache: false } };
        const collection = () => ({
          onSnapshot(callback: (value: typeof snapshot) => void) {
            queueMicrotask(() => callback(snapshot));
            return () => {};
          },
          get: async () => snapshot,
          doc: (id: string) => documentRef(id),
          add: async () => ({ id: 'new' }),
        });
        const documentRef = (_id: string) => ({
          collection,
          get: async () => ({ exists: true, data: () => ({ imported: true }), metadata: { fromCache: false } }),
          onSnapshot: () => () => {},
          set: async () => {},
          delete: async () => {},
        });
        Object.defineProperty(window, 'claude', { value: {
          use: async (key: string) => key === 'db' ? { collection, doc: documentRef } : key === 'user' ? {
            isOwner: async () => true,
            me: async () => ({ id: 'owner', name: 'Proprietário', email: 'owner@example.com', avatarUrl: '' }),
            can: async () => true,
          } : null,
          signOut: async () => {},
        } });
      }
    },
  });
  apps.push(dom);
  return { dom, errors };
}

async function settled() { await new Promise(resolve => setTimeout(resolve, 20)); }

afterEach(() => { while (apps.length) apps.pop()?.window.close(); });

describe('Apresentação e aparência do Astra', () => {
  it('usa fundo transparente por padrão', () => {
    const { dom, errors } = openAstra();
    expect(dom.window.document.documentElement.classList.contains('solid')).toBe(false);
    expect(dom.window.document.querySelector('#transbtn')?.getAttribute('aria-checked')).toBe('true');
    expect(errors).toEqual([]);
  });

  it('desativa a transparência e preserva a escolha', () => {
    const { dom } = openAstra();
    const button = dom.window.document.querySelector<HTMLButtonElement>('#transbtn');
    button?.click();
    expect(dom.window.document.documentElement.classList.contains('solid')).toBe(true);
    expect(dom.window.localStorage.getItem('astra-transparent')).toBe('0');
    expect(button?.getAttribute('aria-checked')).toBe('false');
  });

  it('abre a apresentação no primeiro acesso liberado', async () => {
    const { dom, errors } = openAstra({}, true);
    await settled();
    expect(dom.window.document.querySelector('#intro')?.hasAttribute('open')).toBe(true);
    expect(errors).toEqual([]);
  });

  it('não repete a apresentação depois que ela foi concluída', async () => {
    const { dom } = openAstra({ 'astra-onboarded': '1' }, true);
    await settled();
    expect(dom.window.document.querySelector('#intro')?.hasAttribute('open')).toBe(false);
  });

  it('mantém o botão durante os primeiros sete dias sem renovar o início', async () => {
    const started = Date.UTC(2026, 11, 1);
    const { dom } = openAstra({ 'astra-onboarded': '1', 'astra-intro-started': String(started) }, true, started + 6 * 86400000);
    await settled();
    dom.window.document.querySelector<HTMLButtonElement>('[data-act="prof"]')?.click();
    expect(dom.window.document.querySelector<HTMLButtonElement>('#prof [data-act="intro"]')?.hidden).toBe(false);
    expect(dom.window.localStorage.getItem('astra-intro-started')).toBe(String(started));
  });

  it.each([7, 8])('oculta o botão após %i dias do primeiro acesso', async days => {
    const started = Date.UTC(2026, 11, 1);
    const { dom } = openAstra({ 'astra-onboarded': '1', 'astra-intro-started': String(started) }, true, started + days * 86400000);
    await settled();
    dom.window.document.querySelector<HTMLButtonElement>('[data-act="prof"]')?.click();
    expect(dom.window.document.querySelector<HTMLButtonElement>('#prof [data-act="intro"]')?.hidden).toBe(true);
    expect(dom.window.document.querySelector('#intro')?.hasAttribute('open')).toBe(false);
  });

  it('registra o primeiro acesso para contar a semana', async () => {
    const now = Date.UTC(2026, 11, 1);
    const { dom } = openAstra({}, true, now);
    await settled();
    expect(dom.window.localStorage.getItem('astra-intro-started')).toBe(String(now));
    expect(dom.window.document.querySelector<HTMLButtonElement>('#prof [data-act="intro"]')?.hidden).toBe(false);
  });

  it('deixa só categorias e subcategorias pretas, sem pintar o painel da lista', () => {
    const rule = html.match(/html\.solid :is\(([^)]*)\)\{background:#000!important\}/);
    expect(rule).not.toBeNull();
    const painted = (rule?.[1] ?? '').split(',').map(s => s.trim());
    expect(painted).not.toContain('.lst');
    expect(painted).toContain('.lst>.it');
    expect(painted).toContain('.lst>.grp.open>.grp-h');
    expect(painted).toContain('.grp>.acc-b>.acc-i>.it');
  });
});
