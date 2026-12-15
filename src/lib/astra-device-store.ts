import { openDB, type DBSchema } from 'idb';

export type AstraData = Record<string, unknown>;
export type AstraDocument = { path: string; data: AstraData };
interface DeviceSchema extends DBSchema {
  documents: { key: string; value: AstraDocument };
  meta: { key: string; value: boolean };
}

export function createDeviceStore(userId: string) {
  const ledger = `data/users/${userId}/ledger`;
  const validPath = (path: string) => path === `contas/${userId}` || path === ledger || (path.startsWith(`${ledger}/items/`) && !path.slice(`${ledger}/items/`.length).includes('/'));
  const db = openDB<DeviceSchema>(`astra-finances-device-${userId}`, 1, {
    upgrade(database) { database.createObjectStore('documents', { keyPath: 'path' }); database.createObjectStore('meta'); },
  });
  function validate(row: AstraDocument) {
    if (!row || typeof row.path !== 'string' || !validPath(row.path) || !row.data || typeof row.data !== 'object' || Array.isArray(row.data)) throw new Error('Cópia de segurança inválida ou de outra conta.');
  }
  return {
    async migrated() { return !!await (await db).get('meta', 'cloud-copied'); },
    async migrate(rows: AstraDocument[]) {
      rows.forEach(validate);
      const tx = (await db).transaction(['documents', 'meta'], 'readwrite');
      for (const row of rows) {
        if (!await tx.objectStore('documents').get(row.path)) await tx.objectStore('documents').put(row);
      }
      await tx.objectStore('meta').put(true, 'cloud-copied');
      await tx.done;
    },
    async get(path: string) { return (await db).get('documents', path); },
    async collection(path: string) { return (await (await db).getAll('documents')).filter(row => row.path.slice(0, row.path.lastIndexOf('/')) === path); },
    async set(path: string, data: AstraData) { const row = { path, data }; validate(row); await (await db).put('documents', row); },
    async delete(path: string) { if (!validPath(path)) throw new Error('Lançamento inválido.'); await (await db).delete('documents', path); },
    async clearLedger() {
      const tx = (await db).transaction(['documents', 'meta'], 'readwrite');
      for (const key of await tx.objectStore('documents').getAllKeys()) if (key.startsWith(`${ledger}/items/`)) await tx.objectStore('documents').delete(key);
      // Keep the copy marker so older online entries are not brought back.
      await tx.objectStore('meta').put(true, 'cloud-copied');
      await tx.done;
    },
    async backup(settings: Record<string, string>) {
      return { format: 'astra-finances-device', version: 1, userId, createdAt: new Date().toISOString(), documents: await (await db).getAll('documents'), settings };
    },
    async restore(input: unknown) {
      if (!input || typeof input !== 'object') throw new Error('Cópia de segurança inválida.');
      const backup = input as Record<string, unknown>;
      if (backup['format'] !== 'astra-finances-device' || backup['version'] !== 1 || backup['userId'] !== userId || !Array.isArray(backup['documents'])) throw new Error('Cópia de segurança inválida ou de outra conta.');
      const rows = backup['documents'] as AstraDocument[];
      rows.forEach(validate);
      const settings: Record<string, string> = {};
      if (backup['settings'] && typeof backup['settings'] === 'object') {
        for (const [key, value] of Object.entries(backup['settings'])) {
          if ((key === 'astra-cats' || key === 'astra-transparent' || key === 'astra-onboarded' || key === 'astra-intro-started' || key.startsWith('astra-hide-')) && typeof value === 'string') settings[key] = value;
        }
      }
      // Merge intentionally: importing a backup must never erase unrelated entries.
      const tx = (await db).transaction(['documents', 'meta'], 'readwrite');
      for (const row of rows) await tx.objectStore('documents').put(row);
      await tx.objectStore('meta').put(true, 'cloud-copied');
      await tx.done;
      return settings;
    },
    async close() { (await db).close(); },
  };
}