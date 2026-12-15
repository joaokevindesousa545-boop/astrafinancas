import type { User } from '@supabase/supabase-js';
import { supabase } from '@/integrations/supabase/client';
import { createDeviceStore, type AstraData, type AstraDocument } from '@/lib/astra-device-store';
import { getFinanceAccess, grantFinanceLifetime, listFinanceLifetime } from '@/lib/access.functions';
import type { Json } from '@/integrations/supabase/types';

export async function installAstraRuntime(user: User, onSignOut: () => void, onPurchaseRequired: () => void = () => {}) {
  const store = createDeviceStore(user.id);
  try {
    if (!await store.migrated()) {
      const rows: AstraDocument[] = [];
      const ledger = `data/users/${user.id}/ledger`;
      for (let offset = 0; ; offset += 500) {
        const { data, error } = await supabase.from('docs').select('path,data').eq('owner', user.id).like('path', `${ledger}%`).order('path').range(offset, offset + 499);
        if (error) throw error;
        for (const row of data ?? []) rows.push({ path: row.path, data: row.data as AstraData });
        if ((data?.length ?? 0) < 500) break;
      }
      const { data: account, error } = await supabase.from('docs').select('path,data').eq('path', `contas/${user.id}`).maybeSingle();
      if (error) throw error;
      if (account) rows.push({ path: account.path, data: account.data as AstraData });
      await store.migrate(rows);
    }
  } catch (error) { await store.close(); throw error; }

  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach(run => run());
  const snapshot = (path: string, row?: AstraDocument) => ({ id: path.slice(path.lastIndexOf('/') + 1), exists: !!row, data: () => row?.data, metadata: { fromCache: false } });
  const getDoc = async (path: string) => snapshot(path, await store.get(path));
  const getCol = async (path: string) => {
    let rows: AstraDocument[];
    if (path === 'contas') {
      // Preserve the owner's registered-account screen, without syncing ledgers.
      const { data, error } = await supabase.from('docs').select('path,data').eq('parent', path);
      if (error) throw error;
      rows = (data ?? []).map(row => ({ path: row.path, data: row.data as AstraData }));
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
        // Only the small account registration stays online so the owner can find it;
        // ledger documents remain exclusively on this device.
        if (path === `contas/${user.id}`) {
          const { error } = await supabase.from('docs').upsert({ path, parent: 'contas', owner: user.id, data: data as NonNullable<Json> });
          if (error) throw error;
        }
        await store.set(path, data); notify();
      },
      delete: async () => { await store.delete(path); notify(); },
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
      await store.clearLedger(); notify();
      // Best effort: also remove older online copies so they do not return on another device.
      try { await supabase.from('docs').delete().eq('owner', user.id).like('path', `data/users/${user.id}/ledger/items/%`); } catch { /* device data is already removed */ }
    },
    grantLifetime: async (userId: string) => {
      await grantFinanceLifetime({ data: { userId } });
    },
  };
  const api = {
    use: async (key: string) => key === 'db' ? { collection: colRef, doc: docRef } : key === 'user' ? userApi : null,
    signOut: async () => { await supabase.auth.signOut(); onSignOut(); },
  };
  const host = window as Window & { claude?: typeof api };
  void navigator.storage?.persist?.().catch(() => {});
  return { store, notify, activate: () => { host.claude = api; }, dispose: () => { listeners.clear(); if (host.claude === api) delete host.claude; void store.close(); } };
}