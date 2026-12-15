import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { JSDOM, VirtualConsole } from 'jsdom';
import { afterEach, describe, expect, it } from 'vitest';

const html = readFileSync(resolve(process.cwd(), 'public/astra.html'), 'utf8');
const apps: JSDOM[] = [];

function openAstra(saved: Record<string, string> = {}, signedIn = false, now = Date.now(), writes: Array<Record<string, unknown>> = [], initialDocs: Array<{ id: string; data: Record<string, unknown> }> = []) {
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
        const snapshot = { docs: initialDocs.map(row => ({ id: row.id, exists: true, data: () => row.data })), metadata: { fromCache: false } };
        const collection = () => ({
          onSnapshot(callback: (value: typeof snapshot) => void) {
            queueMicrotask(() => callback(snapshot));
            return () => {};
          },
          get: async () => snapshot,
          doc: (id: string) => documentRef(id),
          add: async (data: Record<string, unknown>) => { writes.push(data); return { id: 'new' }; },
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

describe('Agrupamento de subcategorias', () => {
  it('soma vendas repetidas da subcategoria e abre cada venda separadamente', async () => {
    const docs = [
      { id: 'insta-1', data: { type: 'receita', desc: 'Instagram', cents: 10000, date: '2026-12-03', cat: 'Vendas', paid: true, createdAt: 1 } },
      { id: 'insta-2', data: { type: 'receita', desc: 'Instagram', cents: 20000, date: '2026-12-08', cat: 'Vendas', paid: true, createdAt: 2 } },
      { id: 'loja-1', data: { type: 'receita', desc: 'Loja física', cents: 50000, date: '2026-12-12', cat: 'Vendas', paid: true, createdAt: 3 } },
    ];
    const { dom, errors } = openAstra({ 'astra-onboarded': '1' }, true, Date.UTC(2026, 11, 15), [], docs);
    await settled();
    const document = dom.window.document;
    document.querySelector<HTMLButtonElement>('[data-act="sec"][data-k="receita"]')?.click();
    document.querySelector<HTMLButtonElement>('#p-receita > .acc-b > .acc-i > .lst > .grp > .grp-h')?.click();

    const subGroup = document.querySelector<HTMLButtonElement>('#p-receita .sub-lst > .sub-grp > .grp-h');
    expect(subGroup?.querySelector('.row-t')?.textContent).toBe('Instagram');
    expect(subGroup?.querySelector('.row-v')?.textContent).toContain('300,00');
    expect(subGroup?.getAttribute('aria-expanded')).toBe('false');
    expect(document.querySelectorAll('#p-receita .sub-lst > .row.sub')).toHaveLength(1);
    expect(document.querySelector('#p-receita .lst-t')?.textContent).toContain('800,00');

    subGroup?.click();
    expect(subGroup?.getAttribute('aria-expanded')).toBe('true');
    const sales = document.querySelectorAll('#p-receita .sub-grp > .acc-b > .acc-i > .row.sub');
    expect(sales).toHaveLength(2);
    expect(Array.from(sales).map(row => row.querySelector('.row-v')?.textContent)).toEqual([
      expect.stringContaining('200,00'),
      expect.stringContaining('100,00'),
    ]);
    expect(errors).toEqual([]);
  });
});

describe('Confirmação automática por data', () => {
  const dateFromToday = (offset: number) => {
    const date = new Date();
    date.setDate(date.getDate() + offset);
    const pad = (value: number) => String(value).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  };

  async function saveEntry(dom: JSDOM, date: string, repeat = 1) {
    await settled();
    dom.window.document.querySelector<HTMLButtonElement>('#fab')?.click();
    const category = dom.window.document.querySelector<HTMLInputElement>('#f-cat');
    const value = dom.window.document.querySelector<HTMLInputElement>('#f-val');
    const dateInput = dom.window.document.querySelector<HTMLInputElement>('#f-date');
    const repeatInput = dom.window.document.querySelector<HTMLSelectElement>('#f-rep');
    if (!category || !value || !dateInput || !repeatInput) throw new Error('Formulário não abriu');
    category.value = 'Vendas';
    value.value = '1000';
    dateInput.value = date;
    dateInput.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    repeatInput.value = String(repeat);
    dom.window.document.querySelector('#form')?.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
    await settled();
  }

  it('confirma automaticamente um lançamento de hoje', async () => {
    const writes: Array<Record<string, unknown>> = [];
    const { dom, errors } = openAstra({ 'astra-onboarded': '1' }, true, Date.now(), writes);
    await saveEntry(dom, dateFromToday(0));
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({ date: dateFromToday(0), paid: true });
    expect(errors).toEqual([]);
  });

  it('confirma automaticamente um lançamento de data passada', async () => {
    const writes: Array<Record<string, unknown>> = [];
    const { dom } = openAstra({ 'astra-onboarded': '1' }, true, Date.now(), writes);
    await saveEntry(dom, dateFromToday(-1));
    expect(writes[0]).toMatchObject({ date: dateFromToday(-1), paid: true });
  });

  it('mantém um lançamento futuro sem confirmação', async () => {
    const writes: Array<Record<string, unknown>> = [];
    const { dom } = openAstra({ 'astra-onboarded': '1' }, true, Date.now(), writes);
    await saveEntry(dom, dateFromToday(1));
    expect(writes[0]).toMatchObject({ date: dateFromToday(1), paid: false });
  });

  it('confirma só o lançamento de hoje ao repetir para os próximos meses', async () => {
    const writes: Array<Record<string, unknown>> = [];
    const { dom } = openAstra({ 'astra-onboarded': '1' }, true, Date.now(), writes);
    await saveEntry(dom, dateFromToday(0), 3);
    expect(writes).toHaveLength(3);
    expect(writes.map(entry => entry['paid'])).toEqual([true, false, false]);
  });
});
