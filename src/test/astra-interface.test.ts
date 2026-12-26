import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { JSDOM, VirtualConsole } from 'jsdom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAstraPreferences } from '@/lib/astra-preferences';

const html = readFileSync(resolve(process.cwd(), 'public/astra.html'), 'utf8');
const apps: JSDOM[] = [];

function openAstra(saved: Record<string, string> = {}, signedIn = false, now = Date.now(), writes: Array<Record<string, unknown>> = [], stored: Array<{ id: string; data: Record<string, unknown> }> = [], sets: Array<{ id: string; data: Record<string, unknown> }> = [], deletes: string[] = [], legacy: Record<string, string> = {}, syncWrites = false, simulateViewport = false) {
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
      if (simulateViewport) {
        Object.defineProperty(window, 'visualViewport', {
          value: Object.assign(new window.EventTarget(), { height: window.innerHeight, offsetTop: 0 }),
        });
      }
      const preferences = createAstraPreferences('owner', window.localStorage);
      Object.entries(saved).forEach(([key, value]) => preferences.set(key, value));
      Object.entries(legacy).forEach(([key, value]) => window.localStorage.setItem(key, value));
      Object.defineProperty(window, 'matchMedia', {
        writable: true,
        value: (query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }),
      });
      Object.defineProperty(window, 'scrollTo', { writable: true, value() {} });
      window.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
      window.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); this.dispatchEvent(new window.Event('close')); };
      if (signedIn) {
        const snapshot = { docs: stored.map(row => ({ id: row.id, exists: true, data: () => ({ ...row.data }) })), metadata: { fromCache: false } };
        const watchers: Array<(value: typeof snapshot) => void> = [];
        const collection = () => ({
          onSnapshot(callback: (value: typeof snapshot) => void) {
            watchers.push(callback);
            queueMicrotask(() => callback(snapshot));
            return () => {};
          },
          get: async () => snapshot,
          doc: (id: string) => documentRef(id),
          add: async (data: Record<string, unknown>) => {
            writes.push(data);
            const id = `new${writes.length}`;
            snapshot.docs.push({ id, exists: true, data: () => ({ ...data }) });
            watchers.forEach(run => run(snapshot));
            return { id };
          },
        });
        const documentRef = (id: string) => ({
          collection,
          get: async () => ({ exists: true, data: () => ({ imported: true }), metadata: { fromCache: false } }),
          onSnapshot: () => () => {},
          set: async (data: Record<string, unknown>) => {
            sets.push({ id, data });
            if (syncWrites) {
              const index = snapshot.docs.findIndex(row => row.id === id);
              if (index !== -1) snapshot.docs[index] = { id, exists: true, data: () => ({ ...data }) };
              watchers.forEach(run => run(snapshot));
            }
          },
          delete: async () => {
            deletes.push(id);
            if (syncWrites) {
              snapshot.docs = snapshot.docs.filter(row => row.id !== id);
              watchers.forEach(run => run(snapshot));
            }
          },
        });
        Object.defineProperty(window, 'claude', { value: {
          preferences,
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
  it('vem sem fundo transparente por padrão', () => {
    const { dom, errors } = openAstra();
    expect(dom.window.document.documentElement.classList.contains('solid')).toBe(true);
    expect(dom.window.document.querySelector('#transbtn')?.getAttribute('aria-checked')).toBe('false');
    expect(errors).toEqual([]);
  });

  it('ativa a transparência e preserva a escolha da conta', async () => {
    const { dom } = openAstra({ 'astra-onboarded': '1' }, true);
    await settled();
    const button = dom.window.document.querySelector<HTMLButtonElement>('#transbtn');
    button?.click();
    expect(dom.window.document.documentElement.classList.contains('solid')).toBe(false);
    expect(createAstraPreferences('owner', dom.window.localStorage).get('astra-transparent')).toBe('1');
    expect(dom.window.localStorage.getItem('astra-transparent')).toBeNull();
    expect(button?.getAttribute('aria-checked')).toBe('true');
  });

  it('abre a apresentação no primeiro acesso liberado', async () => {
    const { dom, errors } = openAstra({}, true);
    await settled();
    expect(dom.window.document.querySelector('#intro')?.hasAttribute('open')).toBe(true);
    expect(createAstraPreferences('owner', dom.window.localStorage).get('astra-onboarded')).toBe('1');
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
    expect(createAstraPreferences('owner', dom.window.localStorage).get('astra-intro-started')).toBe(String(started));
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
    expect(createAstraPreferences('owner', dom.window.localStorage).get('astra-intro-started')).toBe(String(now));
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

describe('Ordem dos campos do lançamento', () => {
  it.each(['#f-cat', '#f-desc', '#f-val', '#f-note'])('reativa %s no toque mesmo se já estiver focado, sem perder texto ou seleção', async selector => {
    const writes: Array<Record<string, unknown>> = [];
    const { dom, errors } = openAstra({ 'astra-onboarded': '1' }, true, Date.now(), writes);
    await settled();
    const doc = dom.window.document;
    doc.querySelector<HTMLButtonElement>('#fab')?.click();
    const field = doc.querySelector<HTMLInputElement>(selector);
    if (!field) throw new Error('Campo não encontrado');
    field.value = selector === '#f-val' ? '100,00' : 'Instagram';
    field.focus();
    field.setSelectionRange(1, 3);
    const focus = vi.spyOn(field, 'focus');
    let blurs = 0;
    field.addEventListener('blur', () => blurs++);
    const tap = new dom.window.MouseEvent('click', { bubbles: true, cancelable: true });
    field.dispatchEvent(tap);
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    expect(doc.activeElement).toBe(field);
    expect(field.value).toBe(selector === '#f-val' ? '100,00' : 'Instagram');
    expect([field.selectionStart, field.selectionEnd]).toEqual([1, 3]);
    expect(blurs).toBe(0);
    expect(tap.defaultPrevented).toBe(false);
    expect(writes).toEqual([]);
    expect(errors).toEqual([]);
    focus.mockRestore();
  });

  it('foca Categoria no próprio toque de abrir e ao reabrir, sem apagar os campos durante a digitação', async () => {
    const { dom, errors } = openAstra({ 'astra-onboarded': '1' }, true);
    await settled();
    const doc = dom.window.document;
    const category = doc.querySelector<HTMLInputElement>('#f-cat');
    if (!category) throw new Error('Campo não encontrado');
    for (let i = 0; i < 3; i++) {
      doc.querySelector<HTMLButtonElement>('#fab')?.click();
      expect(doc.activeElement).toBe(category);
      category.value = 'Vendas';
      category.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
      expect(doc.activeElement).toBe(category);
      expect(category.value).toBe('Vendas');
      doc.querySelector<HTMLButtonElement>('#sheet [data-act="close"]')?.click();
    }
    expect(errors).toEqual([]);
  });

  it('foca Categoria ao editar sem mudar o lançamento', async () => {
    const entry = { type: 'receita', desc: 'Instagram', cat: 'Vendas', cents: 1000, date: '2026-12-21', paid: true, note: '', createdAt: 1 };
    const { dom, errors } = openAstra({ 'astra-onboarded': '1' }, true, Date.now(), [], [{ id: 'a', data: entry }]);
    await settled();
    const doc = dom.window.document;
    doc.querySelector<HTMLElement>('[data-act="edit"][data-id="a"]')?.click();
    expect(doc.activeElement).toBe(doc.querySelector('#f-cat'));
    expect(doc.querySelector<HTMLInputElement>('#f-cat')?.value).toBe('Vendas');
    expect(doc.querySelector<HTMLInputElement>('#f-desc')?.value).toBe('Instagram');
    expect(errors).toEqual([]);
  });

  it.each([['#f-cat', '#f-desc'], ['#f-desc', '#f-val']])('Seguinte em %s avança para %s sem salvar', async (from, to) => {
    const writes: Array<Record<string, unknown>> = [];
    const { dom, errors } = openAstra({ 'astra-onboarded': '1' }, true, Date.now(), writes);
    await settled();
    const doc = dom.window.document;
    doc.querySelector<HTMLButtonElement>('#fab')?.click();
    const field = doc.querySelector<HTMLInputElement>(from);
    if (!field) throw new Error('Campo não encontrado');
    field.focus();
    const event = new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    field.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(doc.activeElement).toBe(doc.querySelector(to));
    expect(writes).toEqual([]);
    expect(doc.querySelector('#f-err')?.hasAttribute('hidden')).toBe(true);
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

  it('mantém Receitas fechada após um lançamento e termina no valor novo', async () => {
    const { dom, errors } = openAstra({ 'astra-onboarded': '1' }, true);
    await saveEntry(dom, dateFromToday(0));
    const card = dom.window.document.querySelector('#trio .kp[data-act="sec"]');
    expect(card?.getAttribute('aria-expanded')).toBe('false');
    await new Promise(resolve => setTimeout(resolve, 1200));
    const shown = [...dom.window.document.querySelectorAll('#trio .kp:not(.none) .kv b')].map(node => node.textContent);
    expect(shown).toEqual(['10,00', '10,00']);
    expect(errors).toEqual([]);
  });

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

  it('não soma no mês futuro o lançamento que ainda não foi confirmado', async () => {
    const next = new Date(); next.setDate(1); next.setMonth(next.getMonth() + 1);
    const date = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}-10`;
    const base = { type: 'receita', desc: '', cat: 'Vendas', note: '', date };
    const { dom, errors } = openAstra({ 'astra-onboarded': '1' }, true, Date.now(), [], [
      { id: 'open', data: { ...base, cents: 50000, paid: false, createdAt: 1 } },
      { id: 'done', data: { ...base, cents: 10000, paid: true, createdAt: 2 } },
    ]);
    await settled();
    dom.window.document.querySelector<HTMLElement>(`[data-act="month"][data-m="${date.slice(0, 7)}"]`)?.click();
    await settled();
    const shown = [...dom.window.document.querySelectorAll('#trio .kp .kv b')].map(node => node.textContent);
    expect(shown).toEqual(['100,00', '0,00', '100,00']);
    expect(dom.window.document.querySelector('#trio .kp.inc')?.getAttribute('aria-label')).toContain('1 em aberto');
    expect(errors).toEqual([]);
  });

  it('mostra agendados e confirmados nas barras futuras sem somar agendados nos cartões', async () => {
    const next = new Date(); next.setDate(1); next.setMonth(next.getMonth() + 1);
    const month = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}`;
    const base = { desc: '', cat: 'Vendas', note: '', date: `${month}-10`, createdAt: 1 };
    const { dom, errors } = openAstra({ 'astra-onboarded': '1' }, true, Date.now(), [], [
      { id: 'open', data: { ...base, type: 'receita', cents: 9700, paid: false } },
      { id: 'done', data: { ...base, type: 'receita', cents: 10000, paid: true } },
      { id: 'expense', data: { ...base, type: 'despesa', cents: 50100, paid: false } },
    ]);
    await settled();
    const column = dom.window.document.querySelector<HTMLButtonElement>(`#mchart [data-m="${month}"]`);
    expect(column?.getAttribute('aria-label')).toContain('receitas R$ 197,00, despesas R$ 501,00');
    expect(Number(column?.style.getPropertyValue('--hi'))).toBeGreaterThan(0);
    expect(Number(column?.style.getPropertyValue('--he'))).toBeGreaterThan(0);
    column?.click();
    const hover = new dom.window.Event('pointerover', { bubbles: true });
    Object.defineProperty(hover, 'pointerType', { value: 'mouse' });
    dom.window.document.querySelector(`#mchart [data-m="${month}"]`)?.dispatchEvent(hover);
    expect(dom.window.document.querySelector('#tip')?.textContent).toContain('197,00');
    expect([...dom.window.document.querySelectorAll('#trio .kp .kv b')].map(node => node.textContent)).toEqual(['100,00', '0,00', '100,00']);
    expect(errors).toEqual([]);
  });

  it('mantém a barra do mês atual contando só confirmados', async () => {
    const todayDate = dateFromToday(0), month = todayDate.slice(0, 7);
    const next = new Date(); next.setDate(1); next.setMonth(next.getMonth() + 1);
    const futureDay = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}-10`;
    const base = { type: 'receita', desc: '', cat: 'Vendas', note: '', createdAt: 1 };
    const { dom, errors } = openAstra({ 'astra-onboarded': '1' }, true, Date.now(), [], [
      { id: 'done', data: { ...base, date: todayDate, cents: 10000, paid: true } },
      { id: 'open', data: { ...base, date: futureDay, cents: 9700, paid: false } },
    ]);
    await settled();
    const column = dom.window.document.querySelector(`#mchart [data-m="${month}"]`);
    expect(column?.getAttribute('aria-label')).toContain('receitas R$ 100,00');
    expect(errors).toEqual([]);
  });

  it('tira a confirmação automática ao mudar um lançamento de hoje para uma data futura', async () => {
    const sets: Array<{ id: string; data: Record<string, unknown> }> = [];
    const entry = { type: 'receita', desc: '', cents: 1000, date: dateFromToday(0), cat: 'Vendas', note: '', paid: true, createdAt: 1 };
    const { dom } = openAstra({ 'astra-onboarded': '1' }, true, Date.now(), [], [{ id: 'a', data: entry }], sets);
    await settled();
    const doc = dom.window.document;
    doc.querySelector<HTMLElement>('[data-act="edit"][data-id="a"]')?.click();
    const dateInput = doc.querySelector<HTMLInputElement>('#f-date');
    if (!dateInput) throw new Error('Formulário não abriu');
    dateInput.value = dateFromToday(40);
    dateInput.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    doc.querySelector('#form')?.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
    await settled();
    expect(sets.at(-1)?.data).toMatchObject({ date: dateFromToday(40), paid: false });
  });

  it('exclui uma categoria com lançamento, que vai para Outros', async () => {
    const sets: Array<{ id: string; data: Record<string, unknown> }> = [];
    const entry = { type: 'despesa', desc: 'Aula', cents: 1000, date: dateFromToday(0), cat: 'Cursos', note: '', paid: true, createdAt: 1 };
    const { dom, errors } = openAstra({ 'astra-onboarded': '1' }, true, Date.now(), [], [{ id: 'a', data: entry }], sets);
    const doc = dom.window.document;
    const chip = () => doc.querySelector<HTMLButtonElement>('#cat-chips [data-c="Cursos"]');
    await settled();
    doc.querySelector<HTMLButtonElement>('#fab')?.click();
    doc.querySelector<HTMLButtonElement>('#cat-ed')?.click();
    expect(chip()?.dataset['act']).toBe('catmod');
    chip()?.click();
    expect(doc.querySelector('#cd-info')?.textContent).toContain('1 lançamento vai');
    doc.querySelector<HTMLButtonElement>('#cd-del')?.click();
    await settled();
    expect(sets).toHaveLength(1);
    expect(sets[0]).toMatchObject({ id: 'a', data: { cat: 'Outros', cents: 1000, paid: true } });
    expect(chip()).toBeNull();
    expect(errors).toEqual([]);
  });
});

describe('Histórico completo de lançamentos', () => {
  const entries = [
    { id: 'old', data: { type: 'despesa', desc: 'Domínio anual', cat: 'Domínios', note: 'Renovação', cents: 1990, date: '2026-01-10', createdAt: 1, paid: true } },
    { id: 'income', data: { type: 'receita', desc: 'Venda de site', cat: 'Serviços', note: '', cents: 200000, date: '2026-12-20', createdAt: 2, paid: true } },
    { id: 'future', data: { type: 'despesa', desc: 'Assinatura Lovable', cat: 'Software e IA', note: 'Mensalidade', cents: 8000, date: '2027-02-15', createdAt: 3, paid: false } },
    { id: 'undated', data: { type: 'receita', desc: 'Crédito sem data', cat: 'Outros', note: '', cents: 500, date: '', createdAt: 4, paid: false } },
  ];
  const ids = (doc: Document) => Array.from(doc.querySelectorAll('#result-list .row')).map(row => row.getAttribute('data-id'));
  const choose = (dom: JSDOM, value: string) => {
    const select = dom.window.document.querySelector<HTMLSelectElement>('#history-sort')!;
    select.value = value;
    select.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  };
  async function search(dom: JSDOM, value: string) {
    const input = dom.window.document.querySelector<HTMLInputElement>('#q')!;
    input.value = value;
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    await new Promise(resolve => setTimeout(resolve, 150));
  }

  it('começa recolhido, abre os três recentes e expande todos na mesma tela sem alterar os dados', async () => {
    const writes: Array<Record<string, unknown>> = [];
    const sets: Array<{ id: string; data: Record<string, unknown> }> = [];
    const { dom, errors } = openAstra({ 'astra-onboarded': '1' }, true, Date.now(), writes, entries, sets);
    await settled();
    const doc = dom.window.document;
    const button = doc.querySelector<HTMLButtonElement>('#history-btn')!;
    const history = doc.querySelector<HTMLElement>('#results')!;
    expect(history.parentElement?.id).toBe('home');
    expect(history.previousElementSibling?.id).toBe('secs');
    expect(doc.querySelector<HTMLElement>('#trio')?.hidden).toBe(false);
    expect(history.hidden).toBe(false);
    const title = doc.querySelector<HTMLButtonElement>('#history-title-toggle')!;
    const body = doc.querySelector<HTMLElement>('#history-body')!;
    expect(body.hidden).toBe(true);
    expect(title.getAttribute('aria-expanded')).toBe('false');
    title.click();
    expect(body.hidden).toBe(false);
    expect(title.getAttribute('aria-expanded')).toBe('true');
    expect(doc.querySelector<HTMLElement>('#history-tools')?.hidden).toBe(true);
    expect(ids(doc)).toEqual(['future', 'income', 'old']);
    expect(button.hidden).toBe(false);
    expect(button.textContent?.trim()).toBe('Ver mais');
    const scroll = vi.spyOn(dom.window, 'scrollTo');
    button.click();
    expect(doc.querySelector<HTMLElement>('#home')?.hidden).toBe(false);
    expect(doc.querySelector<HTMLElement>('#trio')?.hidden).toBe(false);
    expect(history.hidden).toBe(false);
    expect(doc.querySelector<HTMLElement>('#history-tools')?.hidden).toBe(false);
    expect(button.textContent?.trim()).toBe('Ver menos');
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(scroll).not.toHaveBeenCalled();
    expect(ids(doc)).toEqual(['future', 'income', 'old', 'undated']);
    expect(doc.querySelector('#result-list [data-id="future"] .row-s')?.textContent).toContain('15/02/2027');
    expect(doc.querySelector('#result-list [data-id="undated"] .row-s')?.textContent).toContain('Sem data');
    expect(doc.querySelector('#history-count')?.textContent).toBe('4 lançamentos');
    choose(dom, 'old');
    expect(ids(doc)).toEqual(['old', 'income', 'future', 'undated']);
    choose(dom, 'high');
    expect(ids(doc)).toEqual(['income', 'future', 'old', 'undated']);
    choose(dom, 'low');
    expect(ids(doc)).toEqual(['undated', 'old', 'future', 'income']);
    choose(dom, 'recent');
    expect(ids(doc)).toEqual(['future', 'income', 'old', 'undated']);
    choose(dom, 'low');
    button.click();
    expect(doc.querySelector<HTMLElement>('#home')?.hidden).toBe(false);
    expect(history.hidden).toBe(false);
    expect(doc.querySelector<HTMLElement>('#history-tools')?.hidden).toBe(true);
    expect(button.textContent?.trim()).toBe('Ver mais');
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(ids(doc)).toEqual(['future', 'income', 'old']);
    expect(scroll).not.toHaveBeenCalled();
    button.click(); choose(dom,'low'); await search(dom,'receita');
    expect(button.getAttribute('aria-expanded')).toBe('true');
    title.click();
    expect(body.hidden).toBe(true);
    expect(title.getAttribute('aria-expanded')).toBe('false');
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(doc.querySelector<HTMLInputElement>('#q')?.value).toBe('');
    expect(doc.querySelector<HTMLSelectElement>('#history-sort')?.value).toBe('recent');
    title.click();
    expect(body.hidden).toBe(false);
    expect(ids(doc)).toEqual(['future','income','old']);
    expect(writes).toEqual([]); expect(sets).toEqual([]); expect(errors).toEqual([]);
  });

  it('combina pesquisa por descrição, categoria, nota, valor e data com a ordenação escolhida', async () => {
    const { dom, errors } = openAstra({ 'astra-onboarded': '1' }, true, Date.now(), [], entries);
    await settled();
    const doc = dom.window.document;
    if (doc.querySelector<HTMLElement>('#history-body')?.hidden) doc.querySelector<HTMLButtonElement>('#history-title-toggle')?.click();
    doc.querySelector<HTMLButtonElement>('#history-btn')?.click();
    choose(dom, 'low');
    await search(dom, '  receita  ');
    expect(ids(doc)).toEqual(['undated', 'income']);
    expect(doc.querySelector('#history-count')?.textContent).toBe('2 lançamentos de 4');
    await search(dom, 'dominio renovacao');
    expect(ids(doc)).toEqual(['old']);
    await search(dom, 'R$ 80,00');
    expect(ids(doc)).toEqual(['future']);
    await search(dom, '20/12/2026');
    expect(ids(doc)).toEqual(['income']);
    await search(dom, 'sem data');
    expect(ids(doc)).toEqual(['undated']);
    await search(dom, 'não existe');
    expect(doc.querySelector('#result-list')?.textContent).toContain('Nada encontrado');
    doc.querySelector<HTMLButtonElement>('#history-clear')?.click();
    expect(ids(doc)).toEqual(['undated', 'old', 'future', 'income']);
    expect(doc.querySelector<HTMLSelectElement>('#history-sort')?.value).toBe('low');
    expect(doc.querySelector<HTMLElement>('#results')?.hidden).toBe(false);
    expect(errors).toEqual([]);
  });

  it('abre um lançamento existente no editor original e retorna ao histórico pesquisado', async () => {
    const { dom } = openAstra({ 'astra-onboarded': '1' }, true, Date.now(), [], entries);
    await settled();
    const doc = dom.window.document;
    if (doc.querySelector<HTMLElement>('#history-body')?.hidden) doc.querySelector<HTMLButtonElement>('#history-title-toggle')?.click();
    doc.querySelector<HTMLButtonElement>('#history-btn')?.click();
    await search(dom, 'Lovable');
    doc.querySelector<HTMLButtonElement>('#result-list [data-id="future"]')?.click();
    expect(doc.querySelector('#sheet')?.hasAttribute('open')).toBe(true);
    expect(doc.querySelector<HTMLInputElement>('#f-desc')?.value).toBe('Assinatura Lovable');
    doc.querySelector<HTMLButtonElement>('#sheet [data-act="close"]')?.click();
    expect(doc.querySelector<HTMLElement>('#results')?.hidden).toBe(false);
    expect(ids(doc)).toEqual(['future']);
    doc.querySelector<HTMLButtonElement>('#bn-home')?.click();
    expect(doc.querySelector<HTMLElement>('#home')?.hidden).toBe(false);
    expect(ids(doc)).toEqual(['future', 'income', 'old']);
    expect(doc.querySelector<HTMLElement>('#history-tools')?.hidden).toBe(true);
  });

  it('mostra um a três lançamentos sem exibir Ver mais quando não há outros', async () => {
    const { dom, errors } = openAstra({ 'astra-onboarded': '1' }, true, Date.now(), [], entries.slice(0, 3));
    await settled();
    const doc = dom.window.document;
    expect(ids(doc)).toEqual(['future', 'income', 'old']);
    expect(doc.querySelector<HTMLElement>('#results')?.hidden).toBe(false);
    expect(doc.querySelector<HTMLButtonElement>('#history-btn')?.hidden).toBe(true);
    expect(errors).toEqual([]);
  });

  it('mostra estado vazio para uma conta que ainda não tem lançamentos', async () => {
    const { dom } = openAstra({ 'astra-onboarded': '1' }, true);
    await settled();
    const doc = dom.window.document;
    expect(doc.querySelector<HTMLElement>('#results')?.hidden).toBe(false);
    expect(doc.querySelector<HTMLButtonElement>('#history-btn')?.hidden).toBe(true);
    expect(doc.querySelector('#history-count')?.textContent).toBe('0 lançamentos');
    expect(doc.querySelector('#result-list')?.textContent).toContain('Nenhum lançamento');
  });
});

describe('Identidade visual dos cartões de lançamento', () => {
  it('mantém o símbolo apenas na categoria e no histórico, com etiquetas e contorno sem alterar valores', async () => {
    const current = new Date();
    const month = `${current.getFullYear()}-${String(current.getMonth() + 1).padStart(2, '0')}`;
    const data = [
      { id: 'food-a', data: { type: 'despesa', desc: 'Padaria', cat: 'Food', note: 'Exemplo', cents: 700, date: `${month}-07`, paid: true, createdAt: 1 } },
      { id: 'food-b', data: { type: 'despesa', desc: 'Mercado', cat: 'Food', cents: 2000, date: `${month}-05`, paid: true, createdAt: 2 } },
      { id: 'offering', data: { type: 'despesa', desc: 'Oferta', cat: 'Oferta', cents: 5000, date: `${month}-06`, paid: true, createdAt: 3 } },
      { id: 'income', data: { type: 'receita', desc: 'Venda', cat: 'Serviços', cents: 100000, date: `${month}-04`, paid: true, createdAt: 4 } },
    ];
    const { dom, errors } = openAstra({ 'astra-onboarded': '1' }, true, Date.now(), [], data);
    await settled();
    const doc = dom.window.document;
    const recent = doc.querySelector('#result-list .row[data-id="food-a"]')!;
    expect(recent.classList.contains('expense')).toBe(true);
    expect(recent.querySelector('.record-ico')?.getAttribute('data-icon')).toBe('i-food');
    expect(recent.querySelector('.record-glyph linearGradient')).not.toBeNull();
    expect(recent.querySelector('.tile')).toBeNull();
    expect(recent.querySelector('.record-date')?.textContent).toBe(({ 7: 'Hoje', 8: 'Ontem', 9: 'Anteontem' } as Record<number, string>)[current.getDate()] ?? `07/${month.slice(5)}/${month.slice(0, 4)}`);
    expect(recent.querySelector('.record-cat')?.textContent).toBe('Food');
    expect(recent.querySelector('.row-v')?.textContent).toContain('7,00');
    expect(doc.querySelector('#result-list [data-id="offering"] .record-ico')?.getAttribute('data-icon')).toBe('i-coin');
    doc.querySelector<HTMLButtonElement>('[data-act="sec"][data-k="despesa"]')?.click();
    const group = doc.querySelector<HTMLButtonElement>('#p-despesa .grp-h[data-g$="|food"]')!;
    expect(group.classList.contains('expense')).toBe(true);
    expect(group.querySelector('.record-date, .stk-n, .record-note')).toBeNull();
    expect(group.textContent).not.toContain('itens');
    expect(group.getAttribute('aria-expanded')).toBe('false');
    group.click();
    expect(group.getAttribute('aria-expanded')).toBe('true');
    const monthly = doc.querySelector('#p-despesa .row[data-id="food-a"]')!;
    expect(group.querySelector('.record-ico')?.getAttribute('data-icon')).toBe(recent.querySelector('.record-ico')?.getAttribute('data-icon'));
    expect(monthly.querySelector('.record-ico, .record-glyph')).toBeNull();
    expect(monthly.querySelector('.record-date')?.textContent).toBe(`07/${month.slice(5)}/${month.slice(0, 4)}`);
    expect(monthly.querySelector('.record-cat')).toBeNull();
    expect(recent.querySelector('.record-cat')?.textContent).toBe('Food');
    expect(monthly.querySelector('.tile')).toBeNull();
    expect(monthly.querySelector('.record-note')).toBeNull();
    expect(monthly.querySelector('.row-v')?.textContent).toBe(recent.querySelector('.row-v')?.textContent);
    if (doc.querySelector<HTMLElement>('#history-body')?.hidden) doc.querySelector<HTMLButtonElement>('#history-title-toggle')?.click();
    doc.querySelector<HTMLButtonElement>('#history-btn')?.click();
    const income = doc.querySelector('#result-list .row[data-id="income"]')!;
    expect(income.classList.contains('expense')).toBe(false);
    expect(income.classList.contains('inc')).toBe(true);
    expect(income.querySelector('.record-cat')?.textContent).toBe('Serviços');
    expect(income.querySelector('.record-glyph')).not.toBeNull();
    expect(doc.querySelectorAll('.record-glyph linearGradient').length).toBe(new Set(Array.from(doc.querySelectorAll('.record-glyph linearGradient')).map(g => g.id)).size);
    expect(errors).toEqual([]);
  });

  it('mantém o fundo transparente no símbolo, vermelho em despesas e verde em receitas', () => {
    expect(html).toMatch(/\.record-ico\{[^}]*background:none!important/);
    expect(html).toMatch(/\.row\.record-card\.expense\{[^}]*--record-red/);
    expect(html).not.toMatch(/\.row\.record-card\.inc\{[^}]*--record-red/);
    expect(html).toMatch(/\.row\.record-card\.inc\{[^}]*--pos-fill/);
    expect(html).toContain('.lst>.grp.open>.grp-h.record-card,.grp.open>.acc-b>.acc-i>.record-card{box-shadow:none!important}');
    expect(html).toContain('.lst>.grp.expense{--group-outline:var(--record-red);');
    expect(html).toContain('.lst>.grp.inc{--group-outline:var(--pos-fill);');
    expect(html).toContain('box-shadow:inset 0 0 0 1.2px var(--group-outline)');
    expect(html).not.toContain('.lst>.grp.open{padding:10px;border-radius:30px;box-shadow:inset 0 0 0 1px var(--gold)');
  });
});

describe('Datas recentes simplificadas', () => {
  it('mostra Hoje, Ontem e Anteontem, mantendo a data completa a partir de três dias', async () => {
    const days = [0, -1, -2, -3].map(offset => {
      const date = new Date();
      date.setDate(date.getDate() + offset);
      return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    });
    const stored = days.map((date, i) => ({ id: String(i), data: { type: 'receita', desc: 'Venda', cat: 'Vendas', cents: 100, date, paid: true } }));
    const { dom, errors } = openAstra({ 'astra-onboarded': '1' }, true, Date.now(), [], stored);
    await settled();
    const doc = dom.window.document;
    const labels = () => [...doc.querySelectorAll('#result-list .record-date')].map(el => el.textContent);
    expect(labels()).toEqual(['Hoje', 'Ontem', 'Anteontem']);
    if (doc.querySelector<HTMLElement>('#history-body')?.hidden) doc.querySelector<HTMLButtonElement>('#history-title-toggle')?.click();
    doc.querySelector<HTMLButtonElement>('#history-btn')?.click();
    expect(labels()).toEqual(['Hoje', 'Ontem', 'Anteontem', days[3]!.split('-').reverse().join('/')]);
    const input = doc.querySelector<HTMLInputElement>('#q')!;
    input.value = 'ontem';
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    await new Promise(resolve => setTimeout(resolve, 160));
    expect(labels()).toEqual(['Ontem']);
    expect(errors).toEqual([]);
  });
});

describe('Menu de ordenação e navegação do histórico', () => {
  it('exibe opções personalizadas, permite escolher com teclado e fecha ao recolher', async () => {
    const entries = [100, 300, 200, 400].map((cents, i) => ({
      id: String(i), data: { type: 'receita', desc: 'Item ' + i, cat: 'Vendas', cents, date: '2026-12-01', paid: true, createdAt: i },
    }));
    const { dom, errors } = openAstra({ 'astra-onboarded': '1' }, true, Date.now(), [], entries);
    await settled();
    const doc = dom.window.document;
    doc.querySelector<HTMLButtonElement>('#history-title-toggle')?.click();
    const more = doc.querySelector<HTMLButtonElement>('#history-btn')!;
    more.click();
    const menu = doc.querySelector<HTMLElement>('#history-sort-menu')!;
    const trigger = doc.querySelector<HTMLButtonElement>('#history-sort-trigger')!;
    const options = [...menu.querySelectorAll<HTMLButtonElement>('[role="option"]')];
    expect(more.getAttribute('aria-expanded')).toBe('true');
    expect(menu.hidden).toBe(true);
    trigger.click();
    expect(menu.hidden).toBe(false);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(doc.activeElement).toBe(options[0]);
    options[0]?.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    expect(doc.activeElement).toBe(options[3]);
    options[3]?.click();
    expect(menu.hidden).toBe(true);
    expect(trigger.textContent).toContain('Menor valor primeiro');
    expect(options[3]?.getAttribute('aria-selected')).toBe('true');
    expect(doc.querySelector('#result-list [data-id]')?.getAttribute('data-id')).toBe('0');
    trigger.click();
    options[3]?.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(menu.hidden).toBe(true);
    expect(doc.activeElement).toBe(trigger);
    trigger.click();
    more.click();
    expect(menu.hidden).toBe(true);
    expect(more.getAttribute('aria-expanded')).toBe('false');
    expect(doc.querySelectorAll('#result-list .record-card').length).toBe(3);
    expect(errors).toEqual([]);
  });
});

const currentDay = () => {
  const date = new Date();
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
};
const nextDate = (offset: number, day = 6) => {
  const date = new Date();
  date.setDate(1); date.setMonth(date.getMonth() + offset);
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(day).padStart(2, '0')].join('-');
};

describe('Distribuição por categoria e cartões compactos', () => {
  it('troca entre barras e rosca, conserva os confirmados por mês, tipo e sem data', async () => {
    const day = currentDay(), future = nextDate(1);
    const stored = [
      { id: 'expense', data: { type: 'despesa', desc: 'Compra', cat: 'Mercado', cents: 12345, date: day, paid: true } },
      { id: 'uncategorized', data: { type: 'despesa', desc: 'Avulso', cat: '', cents: 7655, date: day, paid: true } },
      { id: 'income', data: { type: 'receita', desc: 'Venda', cat: 'Serviços', cents: 25000, date: day, paid: true } },
      { id: 'future-pending', data: { type: 'despesa', desc: 'Aguardando', cat: 'Mercado', cents: 9900, date: future, paid: false } },
      { id: 'future-confirmed', data: { type: 'despesa', desc: 'Pago', cat: 'Equipamento', cents: 1890, date: future, paid: true } },
      { id: 'undated', data: { type: 'despesa', desc: 'Sem data', cat: 'Serviços', cents: 700, date: '', paid: false } },
    ];
    const sets: Array<{ id: string; data: Record<string, unknown> }> = [];
    const { dom, errors } = openAstra({ 'astra-onboarded': '1' }, true, Date.now(), [], stored, sets);
    await settled();
    const doc = dom.window.document;
    const click = (sel: string) => doc.querySelector<HTMLButtonElement>(sel)!.click();
    const total = () => doc.querySelector('.cat-total')?.textContent;
    const labels = () => [...doc.querySelectorAll('.cat-label')].map(e => e.textContent);
    const monthly = doc.querySelector<HTMLElement>('#mchart')!;
    const category = doc.querySelector<HTMLElement>('#categorychart')!;
    expect(monthly.hidden).toBe(false); expect(category.hidden).toBe(true);
    expect(doc.querySelector('[data-act="chartmode"][data-k="category"]')?.getAttribute('aria-pressed')).toBe('false');
    click('[data-act="chartmode"][data-k="category"]');
    expect(monthly.hidden).toBe(true); expect(category.hidden).toBe(false);
    expect(total()).toContain('200,00');
    expect(labels()).toEqual(['Mercado', 'Outros']);
    expect(doc.querySelectorAll('.cat-donut circle')).toHaveLength(2);
    click('[data-act="charttype"][data-t="receita"]');
    expect(total()).toContain('250,00');
    expect(labels()).toEqual(['Serviços']);
    click('[data-act="charttype"][data-t="despesa"]'); click('[data-act="next"]');
    expect(total()).toContain('18,90'); expect(labels()).toEqual(['Equipamento']);
    click('[data-act="charttype"][data-t="receita"]');
    expect(category.textContent).toContain('Nenhum valor confirmado');
    click('[data-act="charttype"][data-t="despesa"]'); click('[data-act="chartmode"][data-k="monthly"]');
    expect(monthly.hidden).toBe(false);
    const futureBar = monthly.querySelector('[data-m="' + future.slice(0,7) + '"]');
    expect(futureBar?.getAttribute('aria-label')).toContain('117,90');
    click('[data-act="chartmode"][data-k="category"]'); click('#cfoot [data-act="sd"]');
    expect(total()).toContain('7,00');
    expect(labels()).toEqual(['Serviços']);
    expect(sets).toEqual([]);
    expect(errors).toEqual([]);
  });

  it('agrupa somente os órfãos em Outros, empilha descrições iguais e mantém categorias reais e IDs', async () => {
    const day = currentDay();
    const stored = [
      { id: 'orphan-a', data: { type: 'despesa', desc: 'Avulso', cat: '', cents: 1200, date: day, paid: true } },
      { id: 'orphan-b', data: { type: 'despesa', desc: 'Avulso', cat: '   ', cents: 2300, date: day, paid: true } },
      { id: 'own', data: { type: 'despesa', desc: 'Outra compra', cat: 'Categoria própria', cents: 5000, date: day, paid: true } },
      { id: 'known', data: { type: 'receita', desc: 'Avulso receita', cat: 'Outros', cents: 1000, date: day, paid: true } },
    ];
    const sets: Array<{ id: string; data: Record<string, unknown> }> = [];
    const { dom, errors } = openAstra({ 'astra-onboarded': '1' }, true, Date.now(), [], stored, sets);
    await settled();
    const doc = dom.window.document;
    doc.querySelector<HTMLButtonElement>('[data-act="sec"][data-k="despesa"]')!.click();
    const group = doc.querySelector<HTMLButtonElement>('#p-despesa .grp-h[data-g$="|outros"]')!;
    expect(group.querySelector('.record-group-cat')?.textContent).toBe('Outros');
    expect(group.querySelector('.row-v')?.textContent).toContain('35,00');
    const ownGroup = doc.querySelector<HTMLButtonElement>('#p-despesa .grp-h[data-g$="|categoria propria"]')!;
    expect(ownGroup.querySelector('.record-group-cat')?.textContent).toBe('Categoria própria');
    expect(ownGroup.getAttribute('aria-expanded')).toBe('false');
    expect(ownGroup.closest('.grp')?.classList.contains('single')).toBe(true);
    expect(doc.querySelector('#p-despesa .lst > [data-act="edit"]')).toBeNull();
    ownGroup.click();
    expect(ownGroup.getAttribute('aria-expanded')).toBe('true');
    expect(ownGroup.closest('.grp')?.querySelector('[data-id="own"] .record-cat')).toBeNull();
    expect(ownGroup.closest('.grp')?.querySelector('[data-id="own"] .record-date')).not.toBeNull();
    group.click();
    const sub = doc.querySelector<HTMLButtonElement>('#p-despesa .desc-group > .grp-h')!;
    expect(sub.querySelector('.row-t')?.textContent).toBe('Avulso');
    expect(group.querySelector('.record-ico')).not.toBeNull();
    expect(sub.querySelector('.record-ico')).toBeNull();
    expect(sub.querySelector('.row-v')?.textContent).toContain('35,00');
    sub.click();
    const ids = [...doc.querySelectorAll('#p-despesa .desc-group [data-act="edit"]')].map(e => e.getAttribute('data-id')).sort();
    expect(ids).toEqual(['orphan-a', 'orphan-b']);
    expect(doc.querySelectorAll('#p-despesa .desc-group .record-ico, #p-despesa .desc-group .record-cat')).toHaveLength(0);
    doc.querySelector<HTMLButtonElement>('[data-act="sec"][data-k="receita"]')!.click();
    expect(doc.querySelector('#p-receita .grp-h .record-group-cat')?.textContent).toBe('Outros');
    expect(doc.querySelector('#p-receita .grp-h .row-v')?.textContent).toContain('10,00');
    const incGroup = doc.querySelector<HTMLButtonElement>('#p-receita .grp-h')!;
    expect(incGroup.querySelector('.record-ico')).not.toBeNull();
    incGroup.click();
    expect(incGroup.closest('.grp')?.querySelector('.record-card.sub .record-ico, .record-card.sub .record-cat')).toBeNull();
    if (doc.querySelector<HTMLElement>('#history-body')?.hidden) doc.querySelector<HTMLButtonElement>('#history-title-toggle')?.click();
    doc.querySelector<HTMLButtonElement>('#history-btn')!.click();
    const input = doc.querySelector<HTMLInputElement>('#q')!;
    input.value = 'outros'; input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    await new Promise(resolve => setTimeout(resolve,160));
    expect([...doc.querySelectorAll('#result-list [data-act="edit"]')].map(e => e.getAttribute('data-id')).sort()).toEqual(['known','orphan-a','orphan-b']);
    expect(sets).toEqual([]);
    expect(errors).toEqual([]);
  });

  it('limita a escala das barras mesmo com valor legado muito grande', async () => {
    const { dom, errors } = openAstra({ 'astra-onboarded': '1' }, true, Date.now(), [], [
      { id: 'large', data: { type: 'despesa', desc: 'Legado', cat: 'Outros', cents: 1e20, date: currentDay(), paid: true } },
    ]);
    await settled();
    const ticks = dom.window.document.querySelectorAll('#mchart .yaxis span:not(.ysz)');
    expect(ticks.length).toBeGreaterThan(1); expect(ticks.length).toBeLessThanOrEqual(6);
    expect(errors).toEqual([]);
  });

  it('mantém os controles verticalmente centralizados nas duas linhas dos cartões', () => {
    expect(html).toMatch(/\.row\.record-card>\.vals\{[^}]*grid-row:1 \/ -1[^}]*align-self:center/);
    expect(html).toMatch(/\.row\.record-card>\.pay\{[^}]*grid-row:1 \/ -1[^}]*align-self:center/);
    expect(html).toMatch(/\.row\.record-card \.row-s\{grid-column:2;/);
  });
});

describe('Perfil e proteção de séries', () => {
  it('oculta o e-mail até abrir Dados da conta e limpa ao fechar o perfil', async () => {
    const { dom, errors } = openAstra({ 'astra-onboarded': '1' }, true);
    await settled();
    const doc = dom.window.document;
    doc.querySelector<HTMLButtonElement>('[data-act="prof"]')!.click();
    expect(doc.querySelector('#pf-name')?.textContent).toBe('Proprietário');
    const toggle = doc.querySelector<HTMLButtonElement>('#pf-data-toggle')!;
    const panel = doc.querySelector<HTMLElement>('#pf-data')!;
    expect(panel.hidden).toBe(true); expect(doc.querySelector('#pf-mail')?.textContent).toBe('');
    toggle.click(); expect(panel.hidden).toBe(false); expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(doc.querySelector('#pf-mail')?.textContent).toBe('owner@example.com');
    doc.querySelector<HTMLButtonElement>('[data-act="pclose"]')!.click();
    expect(panel.hidden).toBe(true); expect(doc.querySelector('#pf-mail')?.textContent).toBe('');
    expect(errors).toEqual([]);
  });

  it('confirma parcela sem perder a série; mudar data preserva todas as parcelas', async () => {
    const records = [0,1,2].map(i => ({ id: 'rep'+i, data: { type: 'despesa', desc: 'Mensalidade', cat: 'Serviços', cents: 1000, date: nextDate(i+1), paid: false, series: 'fixture-series', createdAt: i } }));
    const sets: Array<{ id: string; data: Record<string, unknown> }> = [], deletes: string[] = [];
    const { dom, errors } = openAstra({ 'astra-onboarded': '1' }, true, Date.now(), [], records, sets, deletes);
    await settled();
    const doc = dom.window.document;
    doc.querySelector<HTMLElement>('#result-list [data-act="paid"][data-id="rep0"]')!.click();
    await settled();
    expect(sets.at(-1)?.data).toMatchObject({ paid: true, series: 'fixture-series' });
    sets.length = 0;
    doc.querySelector<HTMLButtonElement>('#result-list [data-act="edit"][data-id="rep0"]')!.click();
    const select = doc.querySelector<HTMLSelectElement>('#f-rep')!;
    expect(select.value).toBe('3');
    const date = doc.querySelector<HTMLInputElement>('#f-date')!;
    date.value = nextDate(1, 9); date.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    expect(select.value).toBe('3');
    doc.querySelector('#form')!.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
    await settled();
    expect(sets.map(x => x.id)).toEqual(['rep0','rep1','rep2']);
    expect(sets.every(x => x.data['series'] === 'fixture-series')).toBe(true);
    expect(sets.map(x => x.data['date'])).toEqual([nextDate(1,9),nextDate(2,9),nextDate(3,9)]);
    expect(deletes).toEqual([]); expect(errors).toEqual([]);
  });

  it('reduzir duração não exclui parcelas até a confirmação explícita', async () => {
    const records = [0,1,2].map(i => ({ id: 'reduce'+i, data: { type: 'despesa', desc: 'Mensalidade', cat: 'Serviços', cents: 1000, date: nextDate(i+1), paid: false, series: 'reduce-series', createdAt: i } }));
    const sets: Array<{id:string;data:Record<string,unknown>}> = [], deletes: string[] = [];
    const { dom, errors } = openAstra({ 'astra-onboarded': '1' }, true, Date.now(), [], records, sets, deletes);
    await settled(); const doc = dom.window.document;
    doc.querySelector<HTMLButtonElement>('#result-list [data-act="edit"][data-id="reduce0"]')!.click();
    const select = doc.querySelector<HTMLSelectElement>('#f-rep')!;
    select.value = '1'; select.dispatchEvent(new dom.window.Event('change',{bubbles:true}));
    const submit = () => doc.querySelector('#form')!.dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true}));
    submit(); await settled();
    expect(sets).toEqual([]); expect(deletes).toEqual([]);
    expect(doc.querySelector('#f-err')?.textContent).toContain('exclui 2 parcela(s)');
    expect(doc.querySelector('#btn-save')?.textContent).toBe('Confirmar redução');
    submit(); await settled();
    expect(deletes).toEqual(['reduce1','reduce2']); expect(sets.map(x=>x.id)).toEqual(['reduce0']);
    expect(errors).toEqual([]);
  });

  it('previsão de saldo não contabiliza uma receita futura sem confirmação e preferências nulas não travam o formulário', async () => {
    const { dom, errors } = openAstra({ 'astra-onboarded':'1', 'astra-cats':'null' }, true);
    await settled();
    const doc = dom.window.document;
    doc.querySelector<HTMLButtonElement>('#fab')!.click();
    const date = doc.querySelector<HTMLInputElement>('#f-date')!; date.value = nextDate(1);
    date.dispatchEvent(new dom.window.Event('change',{bubbles:true}));
    const val = doc.querySelector<HTMLInputElement>('#f-val')!; val.value = '10000';
    val.dispatchEvent(new dom.window.Event('input',{bubbles:true}));
    expect(doc.querySelector('#bal-r')?.textContent).toContain('0,00');
    expect(doc.querySelector('#bal-r')?.textContent).not.toContain('100,00');
    expect(doc.querySelectorAll('#cat-chips button').length).toBeGreaterThan(0);
    expect(errors).toEqual([]);
  });
});

describe('Preferências da conta e quarentena legada no HTML do aplicativo', () => {
  it('HTML aberto fora de um runtime autenticado não usa preferências da conta nem do aparelho', () => {
    const { dom, errors } = openAstra({ 'astra-transparent':'1', 'astra-theme':'dark' }, false, Date.now(), [], [], [], [], { 'astra-transparent':'1', 'astra-theme':'dark', 'astra.bg.v1':'private' });
    const doc = dom.window.document;
    expect(doc.documentElement.classList.contains('solid')).toBe(true);
    expect(doc.documentElement.getAttribute('data-theme')).toBeNull();
    expect(Reflect.get(dom.window,'__astraPreferenceScope')).toEqual({version:2,userId:null});
    expect(doc.querySelector('#bgm')).toBeNull();
    expect(errors).toEqual([]);
  });

  it('o primeiro acesso de outra conta não usa aparência, categorias ou apresentação legadas', async () => {
    const legacy = { 'astra-cats':'{"extra":["Categoria secreta"]}', 'astra-transparent':'1', 'astra-onboarded':'1', 'astra-intro-started':'1234567' };
    const { dom, errors } = openAstra({}, true, Date.now(), [], [], [], [], legacy);
    await settled();
    const doc = dom.window.document;
    expect(doc.documentElement.classList.contains('solid')).toBe(true);
    expect(doc.querySelector('#intro')?.hasAttribute('open')).toBe(true);
    doc.querySelector<HTMLButtonElement>('[data-act="introclose"]')?.click();
    doc.querySelector<HTMLButtonElement>('#fab')?.click();
    expect(doc.querySelector('#cat-chips')?.textContent).not.toContain('Categoria secreta');
    for (const [key,value] of Object.entries(legacy)) expect(dom.window.localStorage.getItem(key)).toBe(value);
    expect(errors).toEqual([]);
  });

  it('excluir os dados apaga somente categorias da conta ativa, sem apagar configurações de outra conta ou dados legados', async () => {
    const { dom, errors } = openAstra({ 'astra-cats':'{"extra":["Categoria A"]}', 'astra-onboarded':'1' }, true, Date.now(), [], [], [], [], { 'astra-cats':'{"extra":["Categoria antiga"]}' });
    await settled();
    const b = createAstraPreferences('other-account', dom.window.localStorage);
    b.set('astra-cats','{"extra":["Categoria B"]}');
    const doc = dom.window.document;
    doc.querySelector<HTMLButtonElement>('[data-act="prof"]')?.click();
    doc.querySelector<HTMLButtonElement>('[data-act="askwipe"]')?.click();
    const input = doc.querySelector<HTMLInputElement>('#wipe-in')!; input.value = 'excluir';
    input.dispatchEvent(new dom.window.Event('input',{bubbles:true}));
    doc.querySelector<HTMLButtonElement>('#wipe-go')?.click();
    await settled();
    expect(createAstraPreferences('owner', dom.window.localStorage).get('astra-cats')).toBeNull();
    expect(b.get('astra-cats')).toContain('Categoria B');
    expect(dom.window.localStorage.getItem('astra-cats')).toContain('Categoria antiga');
    expect(errors).toEqual([]);
  });
});

describe('Cartões compactos e apresentação sem repetição', () => {
  it('mantém a data e categoria na mesma linha e o estado/nota separados, com nomes completos acessíveis', async () => {
    const category = 'Categoria muito longa para caber no cartão';
    const desc = 'Subcategoria muito longa, mas não perde seu texto original';
    const { dom, errors } = openAstra({ 'astra-onboarded':'1' },true,Date.now(),[],[
      {id:'long',data:{type:'despesa',desc,cat:category,date:'2099-12-31',cents:99999999999,paid:false,note:'Observação extensa'}},
    ]);
    await settled();
    const doc=dom.window.document;
    doc.querySelector<HTMLButtonElement>('#history-title-toggle')!.click();
    const row=doc.querySelector('#result-list [data-id="long"]')!;
    expect(row.querySelector('.record-meta > .record-date')?.textContent).toBe('31/12/2099');
    expect(row.querySelector('.record-meta > .record-cat')?.textContent).toBe(category.slice(0,40));
    expect(row.querySelector('.record-meta > .record-cat')?.getAttribute('title')).toBe(category.slice(0,40));
    expect(row.querySelector('.row-t')?.getAttribute('title')).toBe(desc);
    expect(row.querySelector('.record-extra > .record-status')?.textContent).toBe('Agendado');
    expect(row.querySelector('.record-extra > .record-note')?.textContent).toBe('Observação extensa');
    expect(row.querySelector('.row-v')?.textContent).toContain('999.999.999,99');
    expect(html).toContain('.row.record-card .record-meta>.record-cat{flex:0 1 auto;min-width:0');
    expect(html).toContain('flex-wrap:nowrap;align-items:center;min-width:0');
    expect(html).toContain('min-height:var(--record-height,58px)');
    expect(errors).toEqual([]);
  });

  it('não reabre apresentação após sair no meio; revisão em sete dias mantém o primeiro horário', async () => {
    const now = Date.UTC(2026,11,1);
    const first = openAstra({},true,now); await settled();
    const saved = createAstraPreferences('owner',first.dom.window.localStorage).snapshotPortable();
    expect(saved['astra-onboarded']).toBe('1');
    expect(saved['astra-intro-started']).toBe(String(now));
    const returned = openAstra(saved,true,now+86400000); await settled();
    const doc = returned.dom.window.document;
    expect(doc.querySelector('#intro')?.hasAttribute('open')).toBe(false);
    doc.querySelector<HTMLButtonElement>('[data-act="prof"]')!.click();
    doc.querySelector<HTMLButtonElement>('#prof [data-act="intro"]')!.click();
    expect(doc.querySelector('#intro')?.hasAttribute('open')).toBe(true);
    doc.querySelector<HTMLButtonElement>('[data-act="introclose"]')!.click();
    expect(createAstraPreferences('owner',returned.dom.window.localStorage).get('astra-intro-started')).toBe(String(now));
    expect(returned.errors).toEqual([]);
  });
});

describe('Gráfico Geral de todo o histórico confirmado', () => {
  it('compara receitas, despesas e saldo de todos os períodos, sem depender do seletor mensal', async () => {
    const stored = [
      { id: 'old-income', data: { type: 'receita', date: '2020-01-01', paid: false, cents: 10000 } },
      { id: 'income', data: { type: 'receita', date: currentDay(), paid: true, cents: 50000 } },
      { id: 'future-paid', data: { type: 'receita', date: nextDate(2), paid: true, cents: 21000 } },
      { id: 'future-pending-income', data: { type: 'receita', date: nextDate(2), paid: false, cents: 999999 } },
      { id: 'old-expense', data: { type: 'despesa', date: '2020-02-01', paid: false, cents: 23100 } },
      { id: 'undated', data: { type: 'despesa', date: '', paid: false, cents: 10000 } },
      { id: 'future-paid-expense', data: { type: 'despesa', date: nextDate(2), paid: true, cents: 52000 } },
      { id: 'future-pending-expense', data: { type: 'despesa', date: nextDate(2), paid: false, cents: 999999 } }
    ];
    const writes: Array<Record<string, unknown>> = [], sets: Array<{ id: string, data: Record<string, unknown> }> = [], deletes:string[] = [];
    const { dom, errors } = openAstra({'astra-onboarded':'1'},true,Date.now(),writes,stored,sets,deletes);
    await settled();
    const doc = dom.window.document, chart = doc.querySelector<HTMLElement>('#overallchart')!;
    const click = (selector:string) => doc.querySelector<HTMLButtonElement>(selector)!.click();
    const values = () => [...chart.querySelectorAll('.overall-label strong')].map(e => e.textContent?.replaceAll('\u00a0',' '));
    expect(chart.hidden).toBe(true);
    click('[data-k="overall"]');
    expect(chart.hidden).toBe(false);
    expect(doc.querySelector('[data-k="overall"]')?.getAttribute('aria-pressed')).toBe('true');
    expect(doc.querySelector<HTMLElement>('#mchart')?.hidden).toBe(true);
    expect(doc.querySelector<HTMLElement>('#categorychart')?.hidden).toBe(true);
    expect(values()).toEqual(['R$ 810,00','R$ 851,00','− R$ 41,00']);
    expect(chart.textContent).toContain('6 lançamentos confirmados');
    expect(chart.querySelector('.overall-row.balance')?.classList.contains('negative')).toBe(true);
    expect(chart.querySelector<HTMLElement>('.overall-row.exp .overall-fill')?.style.getPropertyValue('--overall-width')).toBe('100%');
    click('[data-act="next"]');
    expect(values()).toEqual(['R$ 810,00','R$ 851,00','− R$ 41,00']);
    click('[data-k="category"]'); expect(chart.hidden).toBe(true);
    expect(doc.querySelector<HTMLElement>('#categorychart')?.hidden).toBe(false);
    click('[data-k="monthly"]'); expect(doc.querySelector<HTMLElement>('#mchart')?.hidden).toBe(false);
    click('[data-k="overall"]'); expect(values()).toEqual(['R$ 810,00','R$ 851,00','− R$ 41,00']);
    expect(writes).toEqual([]); expect(sets).toEqual([]); expect(deletes).toEqual([]); expect(errors).toEqual([]);
  });

  it.each([{stored:[]},{stored:[{ id:'pending',data:{type:'receita',date:nextDate(2),paid:false,cents:100}}]}])('mostra zeros e não prevê valores pendentes', async ({stored}) => {
    const {dom,errors}=openAstra({'astra-onboarded':'1'},true,Date.now(),[],stored);
    await settled();
    dom.window.document.querySelector<HTMLButtonElement>('[data-k="overall"]')!.click();
    const chart=dom.window.document.querySelector('#overallchart')!;
    expect([...chart.querySelectorAll('.overall-label strong')].map(e=>e.textContent?.replaceAll('\u00a0',' '))).toEqual(['R$ 0,00','R$ 0,00','R$ 0,00']);
    expect(chart.textContent).toContain('Nenhum lançamento confirmado');
    expect([...chart.querySelectorAll<HTMLElement>('.overall-fill')].map(e=>e.style.getPropertyValue('--overall-width'))).toEqual(['0%','0%','0%']);
    expect(errors).toEqual([]);
  });

  it('soma centavos de valores históricos grandes sem perder precisão nem abreviar', async () => {
    const date = currentDay();
    const stored = [
      {id:'a',data:{type:'receita',date,paid:true,cents:9007199254740991}},
      {id:'b',data:{type:'receita',date,paid:true,cents:2}},
      {id:'c',data:{type:'despesa',date,paid:true,cents:1}}
    ];
    const {dom,errors}=openAstra({'astra-onboarded':'1'},true,Date.now(),[],stored);
    await settled();
    dom.window.document.querySelector<HTMLButtonElement>('[data-k="overall"]')!.click();
    const chart=dom.window.document.querySelector('#overallchart')!;
    expect([...chart.querySelectorAll('.overall-label strong')].map(e=>e.textContent?.replaceAll('\u00a0',' '))).toEqual(['R$ 90.071.992.547.409,93','R$ 0,01','R$ 90.071.992.547.409,92']);
    expect(chart.innerHTML).not.toContain('NaN'); expect(chart.innerHTML).not.toContain('Infinity'); expect(errors).toEqual([]);
  });
});

describe('Ticket de lançamentos a confirmar no mês futuro', () => {
  it('transfere receita e despesa ao confirmar e desfazer, sem misturar meses ou duplicar valores', async () => {
    const date=nextDate(1), later=nextDate(2), base={cat:'Vendas',desc:'Lançamento',date};
    const rows=[
      {id:'confirmed-income',data:{...base,type:'receita',paid:true,cents:15000}},
      {id:'confirmed-expense',data:{...base,type:'despesa',paid:true,cents:3000}},
      {id:'pending-income',data:{...base,type:'receita',paid:false,cents:25000}},
      {id:'pending-expense',data:{...base,type:'despesa',paid:false,cents:40000}},
      {id:'later',data:{...base,type:'receita',date:later,paid:false,cents:1999}},
      {id:'current',data:{...base,type:'despesa',date:currentDay(),paid:false,cents:99999}}
    ];
    const sets: Array<{id:string,data:Record<string,unknown>}>=[];
    const {dom,errors}=openAstra({'astra-onboarded':'1'},true,Date.now(),[],rows,sets,[],{},true);
    await settled();
    const doc=dom.window.document,ticket=doc.querySelector<HTMLElement>('#pending-ticket')!;
    const click=(sel:string)=>doc.querySelector<HTMLElement>(sel)!.click();
    const pending=()=>[...ticket.querySelectorAll('[data-pending]')].map(e=>e.textContent?.replaceAll('\u00a0',' '));
    const confirmed=()=>[...doc.querySelectorAll('#trio .kp .kv b')].map(e=>e.textContent);
    expect(ticket.hidden).toBe(true);
    click('[data-act="next"]');
    expect(ticket.hidden).toBe(false);
    expect(pending()).toEqual(['R$ 250,00','R$ 400,00','− R$ 150,00']);
    expect(confirmed()).toEqual(['150,00','30,00','120,00']);
    expect(ticket.querySelector('.neg [data-pending="saldo"]')).not.toBeNull();
    const marker=ticket.querySelector('.pay.pending-marker')!;
    expect(marker.getAttribute('aria-hidden')).toBe('true');expect(marker.hasAttribute('tabindex')).toBe(false);expect(marker.hasAttribute('data-act')).toBe(false);
    expect(ticket.getAttribute('aria-label')).toBe('Lançamentos a confirmar neste mês');
    expect(ticket.lastElementChild).toBe(marker);
    expect(ticket.querySelector('.pending-ticket-h, h3, small')).toBeNull();
    expect(ticket.textContent).not.toContain('A confirmar');
    expect(ticket.textContent).not.toContain('lançamentos');
    expect(html).toContain('.pending-ticket-grid .exp strong{color:var(--exp)}');
    click('#history-title-toggle');click('#history-btn');
    click('#result-list [data-act="paid"][data-id="pending-income"]');
    expect(pending()).toEqual(['R$ 0,00','R$ 400,00','− R$ 400,00']);
    expect(confirmed()).toEqual(['400,00','30,00','370,00']);
    click('#result-list [data-act="paid"][data-id="pending-expense"]');
    expect(ticket.hidden).toBe(true);
    expect(confirmed()).toEqual(['400,00','430,00','30,00']);
    expect(doc.querySelector('#trio .kp.sal .ks')?.textContent).toBe('−');
    click('#result-list [data-act="paid"][data-id="pending-expense"]');
    expect(pending()).toEqual(['R$ 0,00','R$ 400,00','− R$ 400,00']);
    expect(confirmed()).toEqual(['400,00','30,00','370,00']);
    click('#result-list [data-act="paid"][data-id="pending-income"]');
    expect(pending()).toEqual(['R$ 250,00','R$ 400,00','− R$ 150,00']);
    expect(confirmed()).toEqual(['150,00','30,00','120,00']);
    expect(sets.map(x=>[x.id,x.data['paid']])).toEqual([['pending-income',true],['pending-expense',true],['pending-expense',false],['pending-income',false]]);
    click('[data-act="next"]');expect(pending()).toEqual(['R$ 19,99','R$ 0,00','R$ 19,99']);
    click('[data-act="today"]');expect(ticket.hidden).toBe(true);
    expect(errors).toEqual([]);
  });
  it('atualiza após edição/exclusão e respeita máscara de valor', async () => {
    const date=nextDate(1),rows=[
      {id:'a',data:{type:'receita',cat:'Vendas',desc:'Venda',date,paid:false,cents:25000}},
      {id:'b',data:{type:'despesa',cat:'Mercado',desc:'Gasto',date,paid:false,cents:10000}}
    ];
    const sets: Array<{id:string,data:Record<string,unknown>}>=[],deletes:string[]=[];
    const {dom,errors}=openAstra({'astra-onboarded':'1'},true,Date.now(),[],rows,sets,deletes,{},true);
    await settled();
    const doc=dom.window.document,ticket=doc.querySelector<HTMLElement>('#pending-ticket')!;
    const click=(sel:string)=>doc.querySelector<HTMLElement>(sel)!.click();
    const pending=()=>[...ticket.querySelectorAll('[data-pending]')].map(e=>e.textContent?.replaceAll('\u00a0',' '));
    click('[data-act="next"]');
    expect(pending()).toEqual(['R$ 250,00','R$ 100,00','R$ 150,00']);
    click('#trio [data-act="eye"][data-k="receita"]');expect(pending()[0]).toBe('R$ •••••');
    click('#trio [data-act="eye"][data-k="receita"]');expect(pending()[0]).toBe('R$ 250,00');
    click('#history-title-toggle');click('#result-list [data-act="edit"][data-id="a"]');
    const value=doc.querySelector<HTMLInputElement>('#f-val')!;
    value.value='500,00';value.dispatchEvent(new dom.window.Event('input',{bubbles:true}));
    doc.querySelector<HTMLFormElement>('#form')!.dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true}));
    await settled();expect(pending()).toEqual(['R$ 500,00','R$ 100,00','R$ 400,00']);
    click('#result-list [data-act="edit"][data-id="b"]');click('#btn-del');click('#btn-del');
    await settled();expect(deletes).toEqual(['b']);expect(pending()).toEqual(['R$ 500,00','R$ 0,00','R$ 500,00']);
    expect(errors).toEqual([]);
  });
  it('preserva centavos quando a soma excede a precisão Number', async () => {
    const date=nextDate(1),base={date,paid:false};
    const {dom,errors}=openAstra({'astra-onboarded':'1'},true,Date.now(),[],[
      {id:'a',data:{...base,type:'receita',cents:9007199254740991}},
      {id:'b',data:{...base,type:'receita',cents:2}},
      {id:'c',data:{...base,type:'despesa',cents:1}}
    ]);
    await settled();dom.window.document.querySelector<HTMLElement>('[data-act="next"]')!.click();
    expect([...dom.window.document.querySelectorAll('#pending-ticket [data-pending]')].map(e=>e.textContent?.replaceAll('\u00a0',' '))).toEqual(['R$ 90.071.992.547.409,93','R$ 0,01','R$ 90.071.992.547.409,92']);
    expect(errors).toEqual([]);
  });
});

describe('Formulário de lançamento com viewport reduzida pelo teclado', () => {
  it('ajusta e restaura a folha quando teclado reduz ou desloca a área visível, mantendo foco e conteúdo', async () => {
    const writes: Array<Record<string,unknown>>=[];
    const {dom,errors}=openAstra({'astra-onboarded':'1'},true,Date.now(),writes,[],[],[],{},false,true);
    await settled();
    const doc=dom.window.document, sheet=doc.querySelector<HTMLDialogElement>('#sheet')!;
    const vv=dom.window.visualViewport as unknown as EventTarget & {height:number;offsetTop:number};
    doc.querySelector<HTMLButtonElement>('#fab')!.click();
    const cat=doc.querySelector<HTMLInputElement>('#f-cat')!;
    cat.value='Serviços';
    expect(doc.activeElement).toBe(cat);
    expect(sheet.hasAttribute('data-keyboard')).toBe(false);
    vv.height=320;vv.offsetTop=65;vv.dispatchEvent(new dom.window.Event('resize'));
    await new Promise(r=>setTimeout(r,45));
    expect(sheet.hasAttribute('data-keyboard')).toBe(true);
    expect(sheet.style.getPropertyValue('--sheet-vv-top')).toBe('65px');
    expect(sheet.style.getPropertyValue('--sheet-vv-bottom')).toBe((dom.window.innerHeight-385)+'px');
    expect(sheet.style.getPropertyValue('--sheet-vv-height')).toBe('316px');
    expect(doc.activeElement).toBe(cat);expect(cat.value).toBe('Serviços');
    cat.dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));
    expect(doc.activeElement).toBe(doc.querySelector('#f-desc'));
    vv.height=dom.window.innerHeight;vv.offsetTop=0;vv.dispatchEvent(new dom.window.Event('resize'));
    await new Promise(r=>setTimeout(r,45));
    expect(sheet.hasAttribute('data-keyboard')).toBe(false);
    expect(sheet.style.getPropertyValue('--sheet-vv-height')).toBe('');
    expect(sheet.open).toBe(true);expect(writes).toEqual([]);
    vv.height=300;vv.dispatchEvent(new dom.window.Event('resize'));
    await new Promise(r=>setTimeout(r,45));expect(sheet.hasAttribute('data-keyboard')).toBe(true);
    doc.querySelector<HTMLButtonElement>('#sheet [data-act="close"]')!.click();
    expect(sheet.hasAttribute('data-keyboard')).toBe(false);expect(sheet.style.getPropertyValue('--sheet-vv-height')).toBe('');
    expect(errors).toEqual([]);
  });
  it('abre edição pelo histórico com rodapé separado, sem salvar ao navegar nos campos', async () => {
    const sets:Array<{id:string,data:Record<string,unknown>}>=[];
    const {dom,errors}=openAstra({'astra-onboarded':'1'},true,Date.now(),[],[{id:'keyboard-edit',data:{type:'despesa',desc:'Mercado',cat:'Compras',date:currentDay(),cents:1990,paid:true}}],sets,[],{},false,true);
    await settled();const doc=dom.window.document;
    doc.querySelector<HTMLButtonElement>('#history-title-toggle')!.click();
    doc.querySelector<HTMLButtonElement>('#result-list [data-id="keyboard-edit"]')!.click();
    const vv=dom.window.visualViewport as unknown as EventTarget & {height:number;offsetTop:number};
    vv.height=280;vv.dispatchEvent(new dom.window.Event('resize'));await new Promise(r=>setTimeout(r,45));
    const sheet=doc.querySelector<HTMLDialogElement>('#sheet')!;
    expect(sheet.hasAttribute('data-keyboard')).toBe(true);
    expect(doc.querySelector('#sheet-body')?.contains(doc.querySelector('#f-note'))).toBe(true);
    expect(doc.querySelector('#sheet-body')?.contains(doc.querySelector('#btn-save'))).toBe(false);
    expect(doc.querySelector('#form > .sheet-f #btn-save')).not.toBeNull();
    expect(doc.querySelector<HTMLButtonElement>('#btn-del')?.hidden).toBe(false);
    doc.querySelector<HTMLInputElement>('#f-note')!.focus();await new Promise(r=>setTimeout(r,45));
    expect(doc.activeElement).toBe(doc.querySelector('#f-note'));expect(sets).toEqual([]);expect(errors).toEqual([]);
  });
});

describe('Orientação contextual de primeiro acesso a mês futuro', () => {
  it('exibe apenas na primeira visita futura, grava ao mostrar e não repete após trocar mês/reabrir', async () => {
    const started=Date.now()-1000;
    const {dom,errors}=openAstra({'astra-onboarded':'1','astra-intro-started':String(started)},true);
    await settled();
    const doc=dom.window.document,hint=doc.querySelector<HTMLElement>('#future-hint')!,prefs=createAstraPreferences('owner',dom.window.localStorage);
    const click=(sel:string)=>doc.querySelector<HTMLElement>(sel)!.click();
    expect(hint.hidden).toBe(true);expect(prefs.get('astra-future-hint-seen')).toBeNull();
    click('[data-act="next"]');
    expect(hint.hidden).toBe(false);
    expect(hint.textContent).toContain('lançamentos confirmados');
    expect(hint.textContent).toContain('receitas, despesas e saldo a confirmar');
    expect(hint.textContent).toContain('Mesmo após a data, ele continua pendente até você confirmar');
    expect(prefs.get('astra-future-hint-seen')).toBe('1');
    expect(prefs.get('astra-intro-started')).toBe(String(started));
    expect(doc.querySelector('#intro')?.hasAttribute('open')).toBe(false);
    expect(doc.querySelector('dialog[open]')).toBeNull();
    expect(doc.querySelector('#future-hint-live')?.textContent).toContain('Meses futuros');
    click('[data-act="next"]');expect(hint.hidden).toBe(true);
    click('[data-act="prev"]');expect(hint.hidden).toBe(true);
    const reopened=openAstra({'astra-onboarded':'1','astra-intro-started':String(started),'astra-future-hint-seen':prefs.get('astra-future-hint-seen')!},true);
    await settled();
    reopened.dom.window.document.querySelector<HTMLElement>('[data-act="next"]')!.click();
    expect(reopened.dom.window.document.querySelector<HTMLElement>('#future-hint')?.hidden).toBe(true);
    expect(errors).toEqual([]);expect(reopened.errors).toEqual([]);
  });

  it('aguarda fechar apresentação geral, depois pode dispensar dica sem interferir no timestamp ou navegação', async () => {
    const now=Date.now(),{dom,errors}=openAstra({},true,now);
    await settled();
    const doc=dom.window.document,hint=doc.querySelector<HTMLElement>('#future-hint')!,prefs=createAstraPreferences('owner',dom.window.localStorage);
    const click=(sel:string)=>doc.querySelector<HTMLElement>(sel)!.click();
    expect(doc.querySelector('#intro')?.hasAttribute('open')).toBe(true);
    click('[data-act="next"]'); // background click simulated to prove modal guard
    expect(hint.hidden).toBe(true);expect(prefs.get('astra-future-hint-seen')).toBeNull();
    click('#intro [data-act="introclose"]');
    expect(doc.querySelector('#intro')?.hasAttribute('open')).toBe(false);
    expect(hint.hidden).toBe(false);expect(prefs.get('astra-future-hint-seen')).toBe('1');
    click('#future-hint-ok');
    expect(hint.hidden).toBe(true);expect(doc.activeElement?.id).toBe('mcap');
    click('[data-act="today"]');click('[data-act="next"]');expect(hint.hidden).toBe(true);
    expect(prefs.get('astra-intro-started')).toBe(String(now));
    expect(errors).toEqual([]);
  });
});

describe('Confirmação manual de agendamentos vencidos, preservando registros antigos', () => {
  it('separa agendamento antigo rastreável, marcador novo e histórico ambíguo; confirma/desfaz vencido sem dupla contagem', async () => {
    const past=nextDate(-1,10),month=past.slice(0,7), createdBefore=new Date(past+'T12:00:00').getTime()-2*86400000, createdAfter=new Date(past+'T12:00:00').getTime()+86400000;
    const base={type:'receita',cat:'Vendas',desc:'Crédito',date:past};
    const rows=[
      {id:'legacy-missing',data:{...base,cents:10000}},
      {id:'legacy-false',data:{...base,cents:20000,paid:false,createdAt:createdAfter}},
      {id:'ambiguous',data:{...base,cents:30000,paid:false,createdAt:1}},
      {id:'scheduled',data:{...base,cents:40000,paid:false,createdAt:createdBefore}},
      {id:'marker-missing-paid',data:{...base,type:'despesa',cents:50000,manualConfirmation:true}},
      {id:'confirmed',data:{...base,cents:60000,paid:true,createdAt:createdBefore}},
      {id:'new-historical',data:{...base,cents:1000,paid:true,manualConfirmation:false,createdAt:createdBefore}},
      {id:'future-confirmed',data:{...base,date:nextDate(1),cents:10000,paid:true}},
      {id:'future-pending',data:{...base,date:nextDate(1),cents:25000,paid:false}},
    ];
    const sets:Array<{id:string,data:Record<string,unknown>}>=[];
    const {dom,errors}=openAstra({'astra-onboarded':'1','astra-future-hint-seen':'1'},true,Date.now(),[],rows,sets,[],{},true);
    await settled();
    const doc=dom.window.document, ticket=doc.querySelector<HTMLElement>('#pending-ticket')!;
    const click=(sel:string)=>doc.querySelector<HTMLElement>(sel)!.click();
    const pending=()=>[...ticket.querySelectorAll('[data-pending]')].map(e=>e.textContent?.replaceAll('\u00a0',' '));
    const realized=()=>[...doc.querySelectorAll('#trio .kp .kv b')].map(e=>e.textContent);
    expect(ticket.hidden).toBe(true);
    click('[data-act="prev"]');
    expect(ticket.hidden).toBe(false);
    expect(pending()).toEqual(['R$ 400,00','R$ 500,00','− R$ 100,00']);
    expect(realized()).toEqual(['1.210,00','0,00','1.210,00']);
    expect(doc.querySelector(`#mchart [data-m="${month}"]`)?.getAttribute('aria-label')).toContain('receitas R$ 1.210,00, despesas R$ 0,00');
    expect(sets).toEqual([]); // leitura jamais altera histórico
    click('#history-title-toggle');click('#history-btn');
    const overdue=doc.querySelector('#result-list [data-act="edit"][data-id="scheduled"]')!;
    expect(overdue.querySelector('.record-status')?.textContent).toBe('Vencido');
    expect(overdue.querySelector('[data-act="paid"]')?.getAttribute('aria-checked')).toBe('false');
    click('#result-list [data-act="paid"][data-id="scheduled"]');
    expect(pending()).toEqual(['R$ 0,00','R$ 500,00','− R$ 500,00']);
    expect(realized()).toEqual(['1.610,00','0,00','1.610,00']);
    expect(sets.at(-1)?.data).toMatchObject({paid:true,manualConfirmation:true});
    click('#result-list [data-act="paid"][data-id="scheduled"]');
    expect(pending()).toEqual(['R$ 400,00','R$ 500,00','− R$ 100,00']);
    expect(realized()).toEqual(['1.210,00','0,00','1.210,00']);
    expect(sets.at(-1)?.data).toMatchObject({paid:false,manualConfirmation:true});
    click('#result-list [data-act="paid"][data-id="marker-missing-paid"]');
    expect(pending()).toEqual(['R$ 400,00','R$ 0,00','R$ 400,00']);
    expect(realized()).toEqual(['1.210,00','500,00','710,00']);
    click('[data-act="today"]');expect(ticket.hidden).toBe(true);
    click('[data-act="next"]');expect(pending()).toEqual(['R$ 250,00','R$ 0,00','R$ 250,00']);
    expect(realized()).toEqual(['100,00','0,00','100,00']);
    expect(doc.querySelector(`#mchart [data-m="${nextDate(1).slice(0,7)}"]`)?.getAttribute('aria-label')).toContain('receitas R$ 350,00');
    expect(errors).toEqual([]);
  });

  it('editar texto ou data de agendamento preserva confirmação manual', async () => {
    const past=nextDate(-1,10), future=nextDate(1),base={type:'receita',cat:'Vendas',desc:'Crédito',cents:10000,paid:false,manualConfirmation:true};
    const rows=[{id:'overdue',data:{...base,date:past}},{id:'future',data:{...base,date:future}},{id:'confirmed-future',data:{...base,date:future,paid:true}}],sets:Array<{id:string,data:Record<string,unknown>}>=[];
    const {dom,errors}=openAstra({'astra-onboarded':'1','astra-future-hint-seen':'1'},true,Date.now(),[],rows,sets,[],{},true);
    await settled();const doc=dom.window.document,click=(s:string)=>doc.querySelector<HTMLElement>(s)!.click();
    const save=()=>doc.querySelector<HTMLFormElement>('#form')!.dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true}));
    click('#history-title-toggle');click('#result-list [data-act="edit"][data-id="overdue"]');
    doc.querySelector<HTMLInputElement>('#f-desc')!.value='Crédito atualizado';save();await settled();
    expect(sets.at(-1)?.data).toMatchObject({paid:false,manualConfirmation:true,desc:'Crédito atualizado'});
    click('#result-list [data-act="edit"][data-id="future"]');
    doc.querySelector<HTMLInputElement>('#f-date')!.value=currentDay();save();await settled();
    expect(sets.at(-1)?.data).toMatchObject({paid:false,manualConfirmation:true,date:currentDay()});
    click('#result-list [data-act="edit"][data-id="confirmed-future"]');
    doc.querySelector<HTMLInputElement>('#f-date')!.value=past;save();await settled();
    expect(sets.at(-1)?.data).toMatchObject({paid:true,manualConfirmation:true,date:past});
    expect(errors).toEqual([]);
  });

  it('mantém marca explícita manual quando reabre entrada vencida e registra marcador em novo agendamento', async () => {
    const writes:Array<Record<string,unknown>>=[];
    const {dom}=openAstra({'astra-onboarded':'1','astra-future-hint-seen':'1'},true,Date.now(),writes);
    await settled();
    const doc=dom.window.document;
    doc.querySelector<HTMLButtonElement>('#fab')!.click();
    doc.querySelector<HTMLInputElement>('#f-cat')!.value='Vendas';
    doc.querySelector<HTMLInputElement>('#f-val')!.value='1000';
    doc.querySelector<HTMLInputElement>('#f-date')!.value=nextDate(1);
    doc.querySelector<HTMLFormElement>('#form')!.dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true}));
    await settled();
    expect(writes[0]).toMatchObject({paid:false,manualConfirmation:true});
    const past=nextDate(-1), row={...writes[0],date:past,paid:false};
    const reopened=openAstra({'astra-onboarded':'1'},true,Date.now(),[],[{id:'saved-overdue',data:row}]);
    await settled();
    reopened.dom.window.document.querySelector<HTMLElement>('[data-act="prev"]')!.click();
    const ticket=reopened.dom.window.document.querySelector<HTMLElement>('#pending-ticket')!;
    expect(ticket.hidden).toBe(false);
    expect(ticket.querySelector('[data-pending="receita"]')?.textContent).not.toBe('R$ 0,00');
    expect(reopened.errors).toEqual([]);
  });
});

describe('Relatório de todos os lançamentos', () => {
  it('inclui tudo mesmo com pesquisa e filtro de mês, separa pendências e confirmações e escapa textos', async () => {
    const base={cat:'Vendas <script>',desc:'<img src=x onerror=alert(1)>',note:'NOTA PRIVADA',createdAt:1};
    const rows=[
      {id:'dated',data:{...base,type:'receita',date:currentDay(),cents:123456,paid:true}},
      {id:'pending',data:{...base,type:'despesa',date:nextDate(1),cents:50000,paid:false,manualConfirmation:true}},
      {id:'overdue',data:{...base,type:'receita',date:nextDate(-1),cents:25000,paid:false,manualConfirmation:true}},
      {id:'undated',data:{...base,type:'despesa',date:'',cents:100}},
    ];
    const writes:Array<Record<string,unknown>>=[];
    const {dom,errors}=openAstra({'astra-onboarded':'1','astra-future-hint-seen':'1'},true,Date.now(),writes,rows);
    await settled();
    const win=dom.window,doc=win.document;
    const open=vi.spyOn(win,'open').mockReturnValue(null), print=vi.spyOn(win,'print').mockImplementation(()=>{});
    const click=(s:string)=>doc.querySelector<HTMLElement>(s)!.click();
    click('#history-title-toggle');click('#history-btn');
    const q=doc.querySelector<HTMLInputElement>('#q')!;q.value='não encontrado';q.dispatchEvent(new win.Event('input',{bubbles:true}));
    await new Promise(r=>setTimeout(r,250));
    click('#history-print');
    const report=doc.querySelector<HTMLElement>('#ledger-report-preview')!;
    expect(open).toHaveBeenCalledWith('','_blank');
    expect(report.querySelectorAll('tbody tr')).toHaveLength(4);
    expect(report.querySelector('.report-brand img')?.getAttribute('src')).toBe('data:image/png;base64,' + readFileSync(resolve(process.cwd(),'public/astrafinancas-icon-192.png')).toString('base64'));
    expect(report.querySelector('.report-summary')?.textContent).toContain('R$ 1.234,56');
    expect(report.querySelector('.report-summary-card:nth-child(1)')?.textContent).toContain('R$ 1.233,56');
    expect(report.querySelector('.report-summary-card:nth-child(2)')?.textContent).toContain('−R$ 250,00');
    expect(report.querySelectorAll('.report-pending')).toHaveLength(2);
    expect(report.textContent).toContain('Vencido');
    expect(report.textContent).toContain('Sem data');
    expect(report.textContent).toContain('<img src=x onerror=alert(1)>');
    expect(report.querySelectorAll('img')).toHaveLength(1);
    expect(report.querySelector('script')).toBeNull();
    expect(report.textContent).not.toContain('NOTA PRIVADA');
    expect(report.textContent).not.toContain('owner@example.com');
    expect(writes).toEqual([]);
    click('[data-report-print]');expect(print).toHaveBeenCalledOnce();
    click('[data-report-close]');
    expect(doc.querySelector('#ledger-report-preview')).toBeNull();
    expect(doc.documentElement.classList.contains('report-fallback')).toBe(false);
    expect(errors).toEqual([]);
  });
  it('compacta muitos lançamentos sem omitir a categoria, subcategoria ou valor', async () => {
    const rows=Array.from({length:50},(_,i)=>({id:'dense'+i,data:{type:'receita',cat:'Categoria '+i,desc:'Subcategoria '+i,cents:987654321012345,date:currentDay(),paid:true}}));
    const {dom,errors}=openAstra({'astra-onboarded':'1'},true,Date.now(),[],rows);
    await settled();
    vi.spyOn(dom.window,'open').mockReturnValue(null);
    dom.window.document.querySelector<HTMLButtonElement>('#history-print')!.click();
    const report=dom.window.document.querySelector('#ledger-report-preview .report-dense')!;
    expect(report.querySelectorAll('tbody tr')).toHaveLength(50);
    expect(report.querySelectorAll('thead th')).toHaveLength(5);
    expect(report.querySelector('thead')?.textContent).toContain('Categoria / Subcategoria');
    for(let i=0;i<50;i++){
      expect(report.textContent).toContain('Categoria '+i+' / Subcategoria '+i);
    }
    expect(report.querySelector('.report-value')?.textContent).toBe('R$ 9.876.543.210.123,45');
    expect(errors).toEqual([]);
  });
  it('mostra relatório vazio e bloqueia exportação sem uma conta pronta', async () => {
    const {dom,errors}=openAstra({'astra-onboarded':'1'},true);
    await settled();
    vi.spyOn(dom.window,'open').mockReturnValue(null);
    dom.window.document.querySelector<HTMLButtonElement>('#history-print')!.click();
    expect(dom.window.document.querySelector('#ledger-report-preview')?.textContent).toContain('Nenhum lançamento cadastrado.');
    expect(errors).toEqual([]);
    const guest=openAstra({},false);
    await settled();
    const open=vi.spyOn(guest.dom.window,'open').mockReturnValue(null);
    guest.dom.window.document.querySelector<HTMLButtonElement>('#history-print')!.click();
    expect(open).not.toHaveBeenCalled();
    expect(guest.dom.window.document.querySelector('#ledger-report-preview')).toBeNull();
  });
});


describe('Séries de lançamentos no histórico', () => {
  it('agrupa apenas a série real, mantém os três cartões mais recentes e permite confirmar parcelas separadamente', async () => {
    const rows = [
      ...['2027-02-01','2027-03-01','2027-04-01','2027-05-01'].map((date,i)=>({id:'repeat-'+i,data:{type:'despesa',cat:'Software',desc:'Assinatura',date,cents:1000+i*100,paid:false,manualConfirmation:true,series:'r1'}})),
      {id:'separate',data:{type:'despesa',cat:'Software',desc:'Assinatura',date:'2027-01-01',cents:1000}},
      {id:'different',data:{type:'despesa',cat:'Software',desc:'Assinatura',date:'2026-12-01',cents:1000,series:'r2'}},
      {id:'older',data:{type:'receita',cat:'Vendas',desc:'Venda avulsa',date:'2026-11-01',cents:500}}
    ];
    const sets: Array<{id:string,data:Record<string,unknown>}>=[],writes: Array<Record<string,unknown>>=[],deletes:string[]=[];
    const {dom,errors}=openAstra({'astra-onboarded':'1'},true,Date.now(),writes,rows,sets,deletes,{},true);
    await settled();
    const doc=dom.window.document,click=(selector:string)=>doc.querySelector<HTMLElement>(selector)!.click();
    click('#history-title-toggle');
    const headers=()=>[...doc.querySelectorAll('#result-list .history-list > *')];
    expect(headers()).toHaveLength(3);
    const group=()=>doc.querySelector<HTMLElement>('#result-list .history-series-head')!;
    expect(group().getAttribute('aria-expanded')).toBe('false');
    expect(group().textContent).toContain('4 lançamentos');
    expect(group().textContent).toContain('46,00');
    expect(doc.querySelectorAll('#result-list .history-series [data-act="edit"]')).toHaveLength(4);
    expect(doc.querySelector('#result-list .history-series .acc-i .record-ico')).toBeNull();
    click('#result-list .history-series-head');
    expect(group().getAttribute('aria-expanded')).toBe('true');
    click('#result-list [data-act="paid"][data-id="repeat-0"]');
    await settled();
    expect(sets).toHaveLength(1);
    expect(sets[0]).toMatchObject({id:'repeat-0',data:{paid:true,series:'r1'}});
    expect(group().getAttribute('aria-expanded')).toBe('true');
    click('#history-btn');
    expect(headers()).toHaveLength(4);
    expect(doc.querySelector('#history-count')?.textContent).toBe('7 lançamentos');
    const select=doc.querySelector<HTMLSelectElement>('#history-sort')!;
    select.value='low';select.dispatchEvent(new dom.window.Event('change',{bubbles:true}));
    expect(headers()[0].getAttribute('data-id')).toBe('older');
    const input=doc.querySelector<HTMLInputElement>('#q')!;
    input.value='01/02/2027';input.dispatchEvent(new dom.window.Event('input',{bubbles:true}));
    await new Promise(resolve=>setTimeout(resolve,200));
    expect(headers()).toHaveLength(1);
    expect(headers()[0].getAttribute('data-id')).toBe('repeat-0');
    expect(writes).toHaveLength(0);expect(deletes).toHaveLength(0);expect(errors).toEqual([]);
  });
  it('não mostra Ver mais quando só existe uma série e expande todas as parcelas', async () => {
    const rows=Array.from({length:6},(_,i)=>({id:'p'+i,data:{type:'receita',cat:'Vendas',desc:'Mensalidade',date:'2027-0'+(i+1)+'-01',cents:1000,series:'r1'}}));
    const {dom,errors}=openAstra({'astra-onboarded':'1'},true,Date.now(),[],rows);
    await settled(); const doc=dom.window.document;
    doc.querySelector<HTMLElement>('#history-title-toggle')!.click();
    expect(doc.querySelector<HTMLButtonElement>('#history-btn')!.hidden).toBe(true);
    doc.querySelector<HTMLElement>('#result-list .history-series-head')!.click();
    expect(doc.querySelectorAll('#result-list .history-series.open [data-act="edit"]')).toHaveLength(6);
    expect(errors).toEqual([]);
  });
});

