import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { User } from '@supabase/supabase-js';
import { createAstraPreferences } from '@/lib/astra-preferences';

const mocks = vi.hoisted(() => ({ install: vi.fn() }));
vi.mock('@/lib/astra-runtime', () => ({ installAstraRuntime: mocks.install }));
vi.mock('@/lib/finance-access-context', () => ({ useFinanceUsage: () => ({ lifetime: true, canAdd: true, requestPurchase: vi.fn() }) }));
import { AstraDeviceApp } from '@/components/AstraDeviceApp';

const user = (id: string) => ({ id, email: id + '@example.invalid' } as User);
function runtime(id: string) {
  let active = false;
  return {
    userId: id, preferences: createAstraPreferences(id, localStorage),
    activate: vi.fn(() => { active = true; }), dispose: vi.fn(() => { active = false; }),
    isActive: () => active, notify: vi.fn(), sync: vi.fn(async () => undefined), reconcileIntro: vi.fn(),
    store: { backup: vi.fn(async (_settings: Record<string,string>) => { throw new Error('fixture'); }), restore: vi.fn(async () => ({ settings: {}, legacySettings: { 'astra-cats':'{"extra":["Categoria protegida no arquivo"]}', 'astra-transparent':'1' } })) },
  };
}
function mountFrame(frame: HTMLIFrameElement, id: string | null) {
  const doc = frame.contentDocument!;
  doc.open(); doc.write('<!doctype html><div id="prof"><div class="pf-list"><div id="pf-backup"></div></div></div>'); doc.close();
  if (id) Reflect.set(frame.contentWindow!, '__astraPreferenceScope', { version:2, userId:id });
  fireEvent.load(frame);
  return doc;
}
afterEach(() => { cleanup(); localStorage.clear(); vi.clearAllMocks(); });

describe('Entrada do Finanças Max: troca de conta e backup sem cruzar preferências', () => {
  it('remove o iframe anterior imediatamente e só mostra o novo depois da preparação e conferência do escopo', async () => {
    const a = runtime('account-a'), b = runtime('account-b');
    let finishB!: (value: typeof b) => void;
    mocks.install.mockImplementation((u: User) => u.id === 'account-a' ? Promise.resolve(a) : new Promise(resolve => { finishB = resolve; }));
    const onSignOut = vi.fn();
    const view = render(<AstraDeviceApp user={user('account-a')} onSignOut={onSignOut} />);
    await waitFor(() => expect(view.container.querySelector('iframe')).not.toBeNull());
    const old = view.container.querySelector('iframe')!;
    expect(old.style.visibility).toBe('hidden');
    mountFrame(old,'account-a');
    expect(old.style.visibility).toBe('visible');
    view.rerender(<AstraDeviceApp user={user('account-b')} onSignOut={onSignOut} />);
    expect(view.container.querySelector('iframe')).toBeNull();
    expect(a.dispose).toHaveBeenCalled();
    await act(async () => finishB(b));
    const next = view.container.querySelector('iframe')!;
    expect(next).not.toBe(old); expect(next.style.visibility).toBe('hidden');
    mountFrame(next,'account-b');
    expect(next.style.visibility).toBe('visible');
    expect(b.activate).toHaveBeenCalled();
  });

  it('não exibe HTML em cache que não confirma o escopo da nova versão', async () => {
    const a = runtime('account-a');
    mocks.install.mockResolvedValue(a);
    const view = render(<AstraDeviceApp user={user('account-a')} onSignOut={vi.fn()} />);
    await waitFor(() => expect(view.container.querySelector('iframe')).not.toBeNull());
    const frame = view.container.querySelector('iframe')!;
    mountFrame(frame,'other-account');
    expect(view.container.querySelector('iframe')).toBeNull();
    expect(a.dispose).toHaveBeenCalled();
    expect(view.getByRole('alert')).toBeVisible();
  });

  it('exporta só as preferências próprias e aplica as antigas apenas após o botão separado', async () => {
    const a = runtime('account-a');
    a.preferences.set('astra-hide-saldo','1');
    a.preferences.set('astra.bg.v1','local media');
    createAstraPreferences('account-b',localStorage).set('astra-cats','{"extra":["Privada B"]}');
    localStorage.setItem('astra-cats','{"extra":["Legado sem dono"]}');
    mocks.install.mockResolvedValue(a);
    const view = render(<AstraDeviceApp user={user('account-a')} onSignOut={vi.fn()} />);
    await waitFor(() => expect(view.container.querySelector('iframe')).not.toBeNull());
    const frame = view.container.querySelector('iframe')!;
    const doc = mountFrame(frame,'account-a');
    const buttons = [...doc.querySelectorAll<HTMLButtonElement>('#device-backup button')];
    expect(doc.querySelector('#pf-backup')?.textContent).toContain('Seus lançamentos têm backup automático na conta. A cópia manual também inclui preferências, mas não o fundo.');
    expect(doc.querySelector('#pf-backup')?.textContent).not.toContain('Configurações antigas do aparelho sem identificação');
    expect(doc.querySelector<HTMLButtonElement>('#device-backup button:last-child')?.hidden).toBe(true);
    expect(doc.querySelector<HTMLElement>('#device-backup .pf-note')?.hidden).toBe(true);

    const download = buttons.find(b=>b.textContent==='Salvar cópia de segurança')!;
    fireEvent.click(download);
    await waitFor(() => expect(a.store.backup).toHaveBeenCalledWith({'astra-hide-saldo':'1'}));
    const input = doc.querySelector<HTMLInputElement>('input[type=file]')!;
    Object.defineProperty(input,'files',{ configurable:true, value:[{size:1,text:async()=>JSON.stringify({version:1,userId:'account-a'})}] });
    fireEvent.change(input);
    const recover = buttons.find(b=>b.textContent==='Recuperar também minhas preferências antigas')!;
    await waitFor(() => expect(recover.hidden).toBe(false));
    expect(a.preferences.get('astra-cats')).toBeNull();
    expect(a.preferences.get('astra-transparent')).toBeNull();
    expect(doc.querySelector('#device-backup')?.textContent).not.toContain('Categoria protegida no arquivo');
    expect(doc.querySelector('#device-backup')?.textContent).toContain('Só recupere as preferências se tiver certeza de que são suas');
    fireEvent.click(recover);
    expect(a.preferences.get('astra-cats')).toContain('Categoria protegida no arquivo');
    expect(a.preferences.get('astra-transparent')).toBe('1');
    expect(createAstraPreferences('account-b',localStorage).get('astra-cats')).toContain('Privada B');
    expect(localStorage.getItem('astra-cats')).toContain('Legado sem dono');
    expect(recover.hidden).toBe(true);
    expect(a.store.restore).toHaveBeenCalledTimes(1);
  });
});
