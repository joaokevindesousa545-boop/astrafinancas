import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const html = readFileSync(path.resolve(process.cwd(), 'public/astra.html'), 'utf8');
const require = createRequire(path.resolve(process.cwd(), 'package.json'));

type AstraWindow = Window & typeof globalThis & { claude?: unknown };
type AstraDom = { window: AstraWindow };
type JsdomOptions = {
  runScripts: string;
  url: string;
  pretendToBeVisual: boolean;
  beforeParse: (window: AstraWindow) => void;
};
const { JSDOM } = require('jsdom') as { JSDOM: new (source: string, options: JsdomOptions) => AstraDom };

const opened: AstraDom[] = [];
afterEach(() => { opened.splice(0).forEach(dom => dom.window.close()); });

function runtime() {
  const snapshot = { docs: [], metadata: { fromCache: false } };
  const collection = {
    onSnapshot(callback: (value: typeof snapshot) => void) { callback(snapshot); return () => {}; },
    get: async () => snapshot,
    add: async (data: Record<string, unknown>) => ({ id: 'new-entry', data }),
    doc: () => ({ set: async () => {}, delete: async () => {} }),
  };
  const db = {
    collection: () => collection,
    doc: () => ({
      collection: () => collection,
      get: async () => ({ exists: false, data: () => ({}) }),
      set: async () => {},
    }),
  };
  const user = {
    isOwner: async () => true,
    me: async () => ({ id: 'owner', name: 'Pessoa teste', email: 'teste@example.com' }),
    can: async () => true,
  };
  return { use: async (key: string) => key === 'db' ? db : key === 'user' ? user : null };
}

function loadAstra(options: { introSeen?: boolean; transparent?: string } = {}) {
  const dom = new JSDOM(html, {
    runScripts: 'dangerously',
    url: 'https://astra.test/',
    pretendToBeVisual: true,
    beforeParse(window) {
      if (options.introSeen) window.localStorage.setItem('astra-onboarded', '1');
      if (options.transparent) window.localStorage.setItem('astra-transparent', options.transparent);
      window.claude = runtime();
      window.scrollTo = () => {};
      Object.defineProperty(window.HTMLDialogElement.prototype, 'showModal', {
        configurable: true,
        value(this: HTMLDialogElement) { this.setAttribute('open', ''); },
      });
      Object.defineProperty(window.HTMLDialogElement.prototype, 'close', {
        configurable: true,
        value(this: HTMLDialogElement) { this.removeAttribute('open'); this.dispatchEvent(new window.Event('close')); },
      });
    },
  });
  opened.push(dom);
  return dom;
}

async function settled(dom: AstraDom) {
  await vi.waitFor(() => expect(dom.window.document.querySelector('#abtn')?.hasAttribute('hidden')).toBe(false));
}

describe('Apresentação e aparência do Astra', () => {
  it('abre a apresentação no primeiro acesso e não reabre depois de concluída', async () => {
    const first = loadAstra();
    await vi.waitFor(() => expect(first.window.document.querySelector('#intro')?.hasAttribute('open')).toBe(true));
    first.window.document.querySelector<HTMLButtonElement>('[data-act="introclose"]')?.click();
    expect(first.window.localStorage.getItem('astra-onboarded')).toBe('1');
    expect(first.window.document.querySelector('#intro')?.hasAttribute('open')).toBe(false);

    const returning = loadAstra({ introSeen: true });
    await settled(returning);
    expect(returning.window.document.querySelector('#intro')?.hasAttribute('open')).toBe(false);
  });

  it('usa fundo transparente por padrão', async () => {
    const dom = loadAstra({ introSeen: true });
    await settled(dom);
    expect(dom.window.document.documentElement.classList.contains('solid')).toBe(false);
    expect(dom.window.document.querySelector('#transbtn')?.getAttribute('aria-checked')).toBe('true');
  });

  it('mantém a transparência desativada e permite ativá-la novamente', async () => {
    const dom = loadAstra({ introSeen: true, transparent: '0' });
    await settled(dom);
    expect(dom.window.document.documentElement.classList.contains('solid')).toBe(true);
    expect(dom.window.document.querySelector('#transbtn')?.getAttribute('aria-checked')).toBe('false');

    dom.window.document.querySelector<HTMLButtonElement>('#transbtn')?.click();
    expect(dom.window.localStorage.getItem('astra-transparent')).toBe('1');
    expect(dom.window.document.documentElement.classList.contains('solid')).toBe(false);
  });

  it('orienta a confirmação depois de adicionar um lançamento', async () => {
    const dom = loadAstra({ introSeen: true });
    await settled(dom);
    const doc = dom.window.document;
    doc.querySelector<HTMLButtonElement>('#fab')?.click();
    doc.querySelector<HTMLInputElement>('#f-cat')!.value = 'Mercado';
    doc.querySelector<HTMLInputElement>('#f-val')!.value = '1000';
    doc.querySelector<HTMLFormElement>('#form')?.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));

    await vi.waitFor(() => expect(doc.querySelector('#toast')?.textContent).toBe('Despesa adicionada. Toque no círculo para confirmar e contabilizar.'));
  });
});
