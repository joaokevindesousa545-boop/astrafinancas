import { useEffect, useEffectEvent, useLayoutEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { User } from '@supabase/supabase-js';
import { ChevronRight, CreditCard, RefreshCw, Timer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { installAstraRuntime } from '@/lib/astra-runtime';
import { useFinanceUsage } from '@/lib/finance-access-context';
import { AstraLoading } from '@/components/AstraLoading';

type Runtime = Awaited<ReturnType<typeof installAstraRuntime>>;

function addBackupControls(frame: HTMLIFrameElement, runtime: Runtime) {
  const doc = frame.contentDocument;
  const list = doc?.querySelector('#pf-backup') ?? doc?.querySelector('#prof .pf-list');
  if (!doc || !list || doc.getElementById('device-backup')) return;
  const note = doc.createElement('p');
  note.className = 'pf-note';
  note.textContent = 'Seus lançamentos ficam neste aparelho e têm uma cópia automática na sua conta. Ao reinstalar o app ou trocar de celular, eles voltam quando você entrar. As configurações da sua conta entram no arquivo de backup; imagem ou vídeo de fundo não entram.';
  const controls = doc.createElement('div');
  controls.className = 'pf-list';
  controls.id = 'device-backup';
  const status = doc.createElement('p');
  status.className = 'pf-note';
  status.setAttribute('role', 'status');
  const refreshPreferences = () => {
    runtime.reconcileIntro();
    frame.contentWindow?.dispatchEvent(new Event('astra-settings-restored'));
  };
  const legacyNote = doc.createElement('p');
  legacyNote.className = 'pf-note';
  legacyNote.textContent = 'Configurações antigas do aparelho sem identificação de conta ficam preservadas, mas não são exibidas nem transferidas automaticamente. Se tiver uma cópia de segurança antiga da sua conta, você poderá escolher se deseja recuperar também suas preferências.';
  let pendingLegacy: Record<string, string> | null = null;
  const makeButton = (name: string, path: string) => {
    const button = doc.createElement('button');
    button.type = 'button'; button.className = 'pf-row';
    button.innerHTML = `<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`;
    const icon = doc.createElement('span'); icon.className = 'pf-ic'; icon.append(...Array.from(button.childNodes));
    const label = doc.createElement('span'); label.className = 'pf-t'; label.textContent = name;
    button.append(icon, label);
    controls.append(button);
    return button;
  };
  const download = makeButton('Salvar cópia de segurança', 'M12 3v12m-5-5 5 5 5-5M5 16v5h14v-5');
  download.onclick = async () => {
    download.disabled = true;
    try {
      const backup = await runtime.store.backup(runtime.preferences.snapshotPortable());
      if (!runtime.isActive()) return;
      const url = URL.createObjectURL(new Blob([JSON.stringify(backup)], { type: 'application/json' }));
      const link = doc.createElement('a'); link.href = url; link.download = `astra-financas-backup-${new Date().toISOString().slice(0, 10)}.json`; link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 60000);
      status.textContent = 'Cópia de segurança preparada. Guarde o arquivo em um lugar seguro.';
    } catch { status.textContent = 'Não foi possível salvar a cópia. Tente novamente.'; }
    finally { download.disabled = false; }
  };
  const upload = makeButton('Restaurar cópia de segurança', 'M12 16V4m-5 5 5-5 5 5M5 16v5h14v-5');
  const legacyWarning = doc.createElement('p');
  legacyWarning.className = 'pf-note';
  legacyWarning.hidden = true;
  legacyWarning.textContent = 'Esta cópia antiga pode conter configurações usadas por outras contas deste aparelho. Os lançamentos da sua conta foram restaurados normalmente. Só recupere as preferências se tiver certeza de que são suas.';
  controls.append(legacyWarning);
  const recoverLegacy = makeButton('Recuperar também minhas preferências antigas', 'M12 6v6h6M4.9 4.9A10 10 0 1 1 3 12');
  recoverLegacy.hidden = true;
  const clearLegacy = () => {
    pendingLegacy = null; legacyWarning.hidden = true; recoverLegacy.hidden = true;
  };
  recoverLegacy.onclick = () => {
    if (!runtime.isActive() || !pendingLegacy) return;
    const saved = runtime.preferences.applyPortable(pendingLegacy);
    clearLegacy(); refreshPreferences();
    status.textContent = saved ? 'Suas preferências antigas foram recuperadas.' : 'Preferências recuperadas nesta abertura, mas não foi possível salvá-las no navegador.';
  };
  const input = doc.createElement('input'); input.type = 'file'; input.accept = '.json,application/json'; input.hidden = true; input.setAttribute('aria-label', 'Arquivo de cópia de segurança');
  upload.onclick = () => input.click();
  input.onchange = async () => {
    const file = input.files?.[0]; if (!file) return;
    upload.disabled = true; clearLegacy();
    try {
      if (file.size > 25 * 1024 * 1024) throw new Error('Arquivo muito grande.');
      let data: unknown;
      try { data = JSON.parse(await file.text()); }
      catch { throw new Error('Arquivo de cópia de segurança inválido.'); }
      if (!runtime.isActive()) return;
      const restored = await runtime.store.restore(data);
      if (!runtime.isActive()) return;
      const hasSettings = Object.keys(restored.settings).length > 0;
      const saved = !hasSettings || runtime.preferences.applyPortable(restored.settings);
      if (hasSettings) refreshPreferences();
      if (Object.keys(restored.legacySettings).length) {
        pendingLegacy = restored.legacySettings;
        legacyWarning.hidden = false; recoverLegacy.hidden = false;
      }
      runtime.notify(); void runtime.sync();
      status.textContent = saved ? 'Cópia restaurada. Seus outros lançamentos foram preservados.'
        : 'Lançamentos restaurados. Não foi possível salvar as preferências no navegador.';
    } catch (error) { status.textContent = error instanceof Error ? error.message : 'Não foi possível restaurar a cópia.'; }
    finally { upload.disabled = false; input.value = ''; }
  };
  list.append(controls, input, status, note, legacyNote);
}

export function AstraDeviceApp(props: { user: User; onSignOut: () => void }) {
  // A changed account unmounts the old iframe immediately, before any effects
  // or asynchronous Cloud preparation can show its data or appearance.
  return <ScopedAstraDeviceApp key={props.user.id} {...props} />;
}

function ScopedAstraDeviceApp({ user, onSignOut }: { user: User; onSignOut: () => void }) {
  const usage = useFinanceUsage();
  const [profileSlot, setProfileSlot] = useState<HTMLElement | null>(null);
  const [runtime, setRuntime] = useState<Runtime | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [frameReady, setFrameReady] = useState(false);
  const prepare = useEffectEvent(() => installAstraRuntime(user, onSignOut, usage.requestPurchase));
  const blockNewEntry = useEffectEvent((event: Event) => {
    const target = event.target;
    if (!target || typeof target !== 'object' || !('closest' in target)) return;
    const element = target as Element;
    if (usage.canAdd || !element.closest('[data-act="new"]')) return;
    event.preventDefault(); event.stopImmediatePropagation();
    usage.requestPurchase();
  });
  useEffect(() => {
    const doc = profileSlot?.ownerDocument;
    if (!doc) return;
    doc.addEventListener('click', blockNewEntry, true);
    return () => doc.removeEventListener('click', blockNewEntry, true);
  }, [profileSlot]);
  useLayoutEffect(() => {
    let alive = true;
    let installed: Runtime | null = null;
    setError(false); setRuntime(null); setProfileSlot(null); setFrameReady(false);
    void prepare().then(value => {
      if (!alive) { value.dispose(); return; }
      value.activate(); installed = value; setRuntime(value);
    }, () => { if (alive) setError(true); });
    return () => { alive = false; installed?.dispose(); };
  }, [user.id, attempt]);
  if (!runtime && !error) return <AstraLoading />;
  if (!runtime) return <main className="astra-bg flex min-h-dvh items-center justify-center px-5"><section className="access-glass max-w-sm p-7 text-center">
    <p role={error ? 'alert' : 'status'} className="text-foreground">{error ? 'Não foi possível preparar os dados neste aparelho. Seus dados antigos não foram apagados. Confira a conexão e permita o armazenamento no navegador.' : 'Preparando seus lançamentos neste aparelho…'}</p>
    {error && <Button className="access-button mt-4" size="icon" title="Tentar novamente" aria-label="Tentar novamente" onClick={() => setAttempt(value => value + 1)}><RefreshCw /></Button>}
  </section></main>;
  return <><iframe src="/astra.html?preferences=2" title="Finanças Max" className="fixed inset-0 h-full w-full border-0" style={{ visibility: frameReady ? 'visible' : 'hidden' }} onLoad={event => {
    const frame = event.currentTarget;
    if (!runtime.isActive()) return;
    // A cached older HTML must never be allowed to display unscoped preferences.
    let scope: { version?: number; userId?: string } | undefined;
    try {
      if (frame.contentWindow?.location.href === 'about:blank') return;
      if (frame.contentWindow) scope = Reflect.get(frame.contentWindow, '__astraPreferenceScope') as typeof scope;
    } catch { /* An unexpected document must remain hidden. */ }
    if (scope?.version !== 2 || scope.userId !== runtime.userId) {
      runtime.dispose(); setFrameReady(false); setProfileSlot(null); setRuntime(null); setError(true);
      return;
    }
    addBackupControls(frame, runtime);
    setFrameReady(true);
    const doc = frame.contentDocument;
    const list = doc?.querySelector('#prof .pf-list');
    if (!doc || !list) return;
    let slot = doc.getElementById('finance-access-profile');
    if (!slot) { slot = doc.createElement('div'); slot.id = 'finance-access-profile'; list.prepend(slot); }
    setProfileSlot(slot);
  }} />{!frameReady && <AstraLoading />}{profileSlot && !usage.lifetime && createPortal(
    <Button className="pf-row" onClick={() => {
      const profile = profileSlot.ownerDocument.querySelector<HTMLDialogElement>('#prof');
      profile?.close(); usage.requestPurchase();
    }}>
      <span className="pf-ic">{usage.canAdd ? <Timer className="i" /> : <CreditCard className="i" />}</span>
      <span className="pf-t">{usage.canAdd ? `Teste grátis · ${usage.daysRemaining} ${usage.daysRemaining === 1 ? 'dia restante' : 'dias restantes'}` : 'Teste encerrado · Liberar lançamentos'}<br /><span className="adm-sub">Acesso vitalício · R$ 19,90</span></span>
      <ChevronRight className="i chev" />
    </Button>, profileSlot
  )}</>;
}