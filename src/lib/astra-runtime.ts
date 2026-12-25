import type { User } from '@supabase/supabase-js';
import { supabase } from '@/integrations/supabase/client';
import { createDeviceStore, type AstraData, type AstraDocument } from '@/lib/astra-device-store';
import { createAstraPreferences } from '@/lib/astra-preferences';
import { createAstraIntro } from '@/lib/astra-intro';
import { getFinanceAccess, grantFinanceLifetime, listFinanceLifetime } from '@/lib/access.functions';
import type { Json } from '@/integrations/supabase/types';

export async function installAstraRuntime(user: User, onSignOut: () => void, onPurchaseRequired: () => void = () => {}) {
  const store = createDeviceStore(user.id);
  let preferenceStorage: Storage | undefined;
  try { preferenceStorage = window.localStorage; } catch { /* Storage may be unavailable. */ }
  const preferences = createAstraPreferences(user.id, preferenceStorage);
  let disposed = false;
  const intro = createAstraIntro({
    userId: user.id, preferences, metadata: user.user_metadata,
    session: async () => {
      const { data, error } = await supabase.auth.getSession();
      return !error && data.session ? { userId: data.session.user.id, token: data.session.access_token } : null;
    },
    url: import.meta.env['VITE_SUPABASE_URL'],
    publishableKey: import.meta.env['VITE_SUPABASE_PUBLISHABLE_KEY'],
    active: () => !disposed,
  });
  // When no local marker is known, read the current authenticated metadata
  // before mounting the iframe. The Auth lookup is bounded and failure is safe.
  const introReady = intro.initialize();
  try {
    if (await store.needsCloudPull()) {
      const rows: AstraDocument[] = [];
      const ledger = `data/users/${user.id}/ledger`;
      for (let offset = 0; ; offset += 500) {
        const { data, error } = await supabase.from('docs').select('path,data').eq('owner', user.id).like('path', `${ledger}%`).order('path').range(offset, offset + 499);
        if (error) throw error;
        for (const row of data ?? []) rows.push({ path: row.path, data: row.data as AstraData });
        if ((data?.length ?? 0) < 500) break;
      }
      const { data: account, error } = await supabase.from('docs').select('path,data').eq('path', `contas/${user.id}`).eq('owner', user.id).maybeSingle();
      if (error) throw error;
      if (account) rows.push({ path: account.path, data: account.data as AstraData });
      await store.migrate(rows);
    }
  } catch (error) { disposed = true; await store.close(); throw error; }
  await introReady;

  // Safety copy: every change made on this device is also sent to the account, so a
  // reinstall or a new phone gets the entries back. The device stays the source of truth.
  let again = false, wiping = false;
  let activeSync: Promise<void> | null = null;
  function sync(): Promise<void> {
    if (disposed || wiping) return Promise.resolve();
    if (activeSync) { again = true; return activeSync; }
    const work = async () => {
    try {
      do {
        again = false;
        const changes = await store.pendingChanges();
        const sets = changes.filter(change => change.data);
        const gone = changes.filter(change => !change.data);
        for (let i = 0; i < sets.length; i += 100) {
          const part = sets.slice(i, i + 100);
          const { error } = await supabase.from('docs').upsert(part.map(change => ({ path: change.path, parent: change.path.slice(0, change.path.lastIndexOf('/')), owner: user.id, data: change.data as NonNullable<Json> })));
          if (error) {
            // Expired access is intentionally read/edit-only. RLS rejects
            // INSERT/UPSERT after expiry, even for a conflict with an existing
            // record. A direct UPDATE can only modify rows already owned by
            // this account; missing rows are kept queued, never inserted.
            if (error.code !== '42501') break;
            for (const change of part) {
              const existing = await supabase.from('docs').update({ data: change.data as NonNullable<Json> }).eq('owner', user.id).eq('path', change.path).select('path');
              if (!existing.error && existing.data?.some(row => row.path === change.path)) await store.settle([change]);
            }
          } else {
            await store.settle(part);
          }
        }
        for (let i = 0; i < gone.length; i += 40) {
          const part = gone.slice(i, i + 40);
          const { error } = await supabase.from('docs').delete().eq('owner', user.id).in('path', part.map(change => change.path));
          if (error) break;
          // RLS can silently delete zero rows. Verify the absence before
          // forgetting the queued deletion, so a reinstall cannot restore it.
          const remaining = await supabase.from('docs').select('path', { count: 'exact', head: true }).eq('owner', user.id).in('path', part.map(change => change.path));
          if (remaining.error || remaining.count !== 0) break;
          await store.settle(part);
        }
      } while (again && !disposed && !wiping);
    } catch { /* stays queued on the device and is retried on the next change or opening */ }
    finally { activeSync = null; }
    };
    activeSync = work();
    return activeSync;
  }
  const retry = () => { void sync(); void intro.sync(); };
  window.addEventListener('online', retry);
  void sync();

  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach(run => run());
  const snapshot = (path: string, row?: AstraDocument) => ({ id: path.slice(path.lastIndexOf('/') + 1), exists: !!row, data: () => row?.data, metadata: { fromCache: false } });
  const getDoc = async (path: string) => snapshot(path, await store.get(path));
  const getCol = async (path: string) => {
    let rows: AstraDocument[];
    if (path === 'contas') {
      // Preserve the owner's registered-account screen, without syncing ledgers.
      const { data, error } = await supabase.from('docs').select('path,data,owner').eq('parent', path);
      if (error) throw error;
      rows = (data ?? []).filter(row => row.path === `contas/${row.owner}`).map(row => ({ path: row.path, data: row.data as AstraData }));
    } else rows = await store.collection(path);
    return { docs: rows.map(row => snapshot(row.path, row)), metadata: { fromCache: false } };
  };
  function listen<T>(get: () => Promise<T>, callback: (snapshot: T) => void, error?: (error: { code: string }) => void) {
    let alive = true;
    const run = () => { void get().then(value => { if (alive) callback(value); }, () => { if (alive) error?.({ code: 'unavailable' }); }); };
    listeners.add(run); run();
    return () => { alive = false; listeners.delete(run); };
  }
  function docRef(path: string) {
    return {
      id: path.slice(path.lastIndexOf('/') + 1),
      get: () => getDoc(path),
      onSnapshot: (callback: (value: Awaited<ReturnType<typeof getDoc>>) => void, error?: (value: { code: string }) => void) => listen(() => getDoc(path), callback, error),
      set: async (data: AstraData) => {
        if (path.startsWith(`data/users/${user.id}/ledger/items/`) && !await store.get(path)) {
          const token = import.meta.env['VITE_PAYMENTS_CLIENT_TOKEN'];
          const environment = token?.startsWith('pk_live_') ? 'live' : 'sandbox';
          const access = await getFinanceAccess({ data: { environment } });
          if (!access.allowed) {
            onPurchaseRequired();
            throw new Error('Seu teste terminou. Libere o acesso vitalício para adicionar lançamentos.');
          }
        }
        // The account registration is saved online right away so the owner can find it.
        if (path === `contas/${user.id}`) {
          const { error } = await supabase.from('docs').upsert({ path, parent: 'contas', owner: user.id, data: data as NonNullable<Json> });
          if (error) throw error;
        }
        await store.set(path, data); notify(); void sync();
      },
      delete: async () => { await store.delete(path); notify(); void sync(); },
      collection: (name: string) => colRef(`${path}/${name}`),
    };
  }
  function colRef(path: string) {
    return {
      get: () => getCol(path),
      onSnapshot: (callback: (value: Awaited<ReturnType<typeof getCol>>) => void, error?: (value: { code: string }) => void) => listen(() => getCol(path), callback, error),
      doc: (id: string) => docRef(`${path}/${id}`),
      add: async (data: AstraData) => { const ref = docRef(`${path}/${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`); await ref.set(data); return ref; },
    };
  }
  const userApi = {
    isOwner: async () => {
      const { data } = await supabase.from('user_roles').select('role').eq('user_id', user.id).eq('role', 'admin');
      return !!data?.length;
    },
    me: async () => {
      const m = user.user_metadata as Record<string, string>;
      return { id: user.id, name: m['full_name'] || m['name'] || (user.email || '').split('@')[0], email: user.email || '', avatarUrl: m['avatar_url'] || m['picture'] || '' };
    },
    can: async () => true,
    profiles: async (ids: string[]) => {
      const { data } = await supabase.from('profiles').select('id,name,email,avatar_url').in('id', ids);
      return Object.fromEntries((data ?? []).map(p => [p.id, { name: p.name || '', email: p.email || '', avatarUrl: p.avatar_url || '' }]));
    },
    financeLifetime: async (ids: string[]) => {
      const token = import.meta.env['VITE_PAYMENTS_CLIENT_TOKEN'];
      const environment = token?.startsWith('pk_live_') ? 'live' : 'sandbox';
      const result = await listFinanceLifetime({ data: { userIds: ids, environment } });
      return result.lifetimeIds;
    },
    wipeData: async () => {
      // Do not falsely confirm deletion, and do not erase the local ledger
      // if the account copy could not be cleared. A pending sync must finish
      // before deleting, otherwise it could write the old entries back.
      if (wiping) throw new Error('Exclusão em andamento.');
      wiping = true;
      try {
        await activeSync;
        const prefix = `data/users/${user.id}/ledger/items/%`;
        const removed = await supabase.from('docs').delete().eq('owner', user.id).like('path', prefix);
        if (removed.error) throw new Error('Não foi possível apagar a cópia da conta.');
        const remaining = await supabase.from('docs').select('path', { count: 'exact', head: true }).eq('owner', user.id).like('path', prefix);
        if (remaining.error || remaining.count !== 0) throw new Error('Não foi possível confirmar a exclusão da cópia da conta.');
        await store.clearLedger(); notify();
      } finally { wiping = false; }

    },
    grantLifetime: async (userId: string) => {
      await grantFinanceLifetime({ data: { userId } });
    },
  };
  const api = {
    preferences,
    rememberIntroSeen: (at: unknown) => intro.remember(at),
    use: async (key: string) => key === 'db' ? { collection: colRef, doc: docRef } : key === 'user' ? userApi : null,
    signOut: async () => { await supabase.auth.signOut(); onSignOut(); },
  };
  const host = window as Window & { claude?: typeof api };
  void navigator.storage?.persist?.().catch(() => {});
  return {
    userId: user.id, preferences, store, notify, sync,
    reconcileIntro: () => { intro.reconcile(); void intro.sync(); },
    isActive: () => !disposed && host.claude === api,
    activate: () => {
      if (disposed) return;
      host.claude = api;
      document.documentElement.classList.toggle('astra-solid', preferences.get('astra-transparent') !== '1');
      void intro.sync();
    },
    dispose: () => {
      if (disposed) return;
      disposed = true; window.removeEventListener('online', retry); listeners.clear();
      if (host.claude === api) {
        delete host.claude;
        document.documentElement.classList.remove('astra-solid');
      }
      void store.close();
    },
  };
}