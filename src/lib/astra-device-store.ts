import { openDB, type DBSchema } from 'idb';
import { portablePreferences } from '@/lib/astra-preferences';

export type AstraData = Record<string, unknown>;
export type AstraDocument = { path: string; data: AstraData };
interface DeviceSchema extends DBSchema {
  documents: { key: string; value: AstraDocument };
  meta: { key: string; value: boolean };
  pending: { key: string; value: number };
}

export function createDeviceStore(userId: string) {
  const ledger = `data/users/${userId}/ledger`;
  const validPath = (path: string) => path === `contas/${userId}` || path === ledger || (path.startsWith(`${ledger}/items/`) && path.length > `${ledger}/items/`.length && !path.slice(`${ledger}/items/`.length).includes('/'));
  const db = openDB<DeviceSchema>(`astra-finances-device-${userId}`, 2, {
    upgrade(database, oldVersion) {
      if (oldVersion < 1) { database.createObjectStore('documents', { keyPath: 'path' }); database.createObjectStore('meta'); }
      // Changes waiting to reach the account's online safety copy.
      if (oldVersion < 2) database.createObjectStore('pending');
    },
    blocking(_current, _blocked, event) { (event.target as IDBDatabase).close(); },
  });
  const inLedger = (path: string) => path === ledger || path.startsWith(`${ledger}/items/`);
  const stamp = () => Date.now() + Math.random();
  function validate(row: AstraDocument) {
    if (!row || typeof row.path !== 'string' || !validPath(row.path) || !row.data || typeof row.data !== 'object' || Array.isArray(row.data)) throw new Error('Cópia de segurança inválida ou de outra conta.');
  }
  return {
    async migrated() { return !!await (await db).get('meta', 'cloud-copied'); },
    // A device with no entries (new install, cleared browser) fetches the online copy,
    // unless the owner deliberately erased everything here.
    async needsCloudPull() {
      const tx = (await db).transaction(['documents', 'meta', 'pending']);
      // Pending local writes/deletes take precedence, even if the last entry
      // was deleted while offline and the account still has its old copy.
      const wiped = await tx.objectStore('meta').get('wiped');
      const pending = await tx.objectStore('pending').count();
      const copied = await tx.objectStore('meta').get('cloud-copied');
      const keys = await tx.objectStore('documents').getAllKeys();
      await tx.done;
      return !wiped && !pending && (!copied || !keys.some(key => key.startsWith(`${ledger}/items/`)));
    },
    async migrate(rows: AstraDocument[]) {
      rows.forEach(validate);
      const tx = (await db).transaction(['documents', 'meta', 'pending'], 'readwrite');
      // Nothing local yet means nothing here is missing from the online copy.
      if (!(await tx.objectStore('documents').getAllKeys()).some(inLedger)) await tx.objectStore('meta').put(true, 'backup-seeded');
      for (const row of rows) {
        if (await tx.objectStore('pending').get(row.path) === undefined && !await tx.objectStore('documents').get(row.path)) await tx.objectStore('documents').put(row);
      }
      await tx.objectStore('meta').put(true, 'cloud-copied');
      await tx.done;
    },
    async get(path: string) { return (await db).get('documents', path); },
    async collection(path: string) { return (await (await db).getAll('documents')).filter(row => row.path.slice(0, row.path.lastIndexOf('/')) === path); },
    async set(path: string, data: AstraData) {
      const row = { path, data }; validate(row);
      const tx = (await db).transaction(['documents', 'pending'], 'readwrite');
      await tx.objectStore('documents').put(row);
      if (inLedger(path)) await tx.objectStore('pending').put(stamp(), path);
      await tx.done;
    },
    async delete(path: string) {
      if (!validPath(path)) throw new Error('Lançamento inválido.');
      const tx = (await db).transaction(['documents', 'pending'], 'readwrite');
      await tx.objectStore('documents').delete(path);
      if (inLedger(path)) await tx.objectStore('pending').put(stamp(), path);
      await tx.done;
    },
    async clearLedger() {
      const tx = (await db).transaction(['documents', 'meta', 'pending'], 'readwrite');
      for (const key of await tx.objectStore('documents').getAllKeys()) if (key.startsWith(`${ledger}/items/`)) await tx.objectStore('documents').delete(key);
      for (const key of await tx.objectStore('pending').getAllKeys()) if (key.startsWith(`${ledger}/items/`)) await tx.objectStore('pending').delete(key);
      // Keep the markers so older online entries are not brought back.
      await tx.objectStore('meta').put(true, 'cloud-copied');
      await tx.objectStore('meta').put(true, 'wiped');
      await tx.done;
    },
    // Changes not yet in the online copy; the first call queues everything already on the device.
    async pendingChanges() {
      const tx = (await db).transaction(['documents', 'meta', 'pending'], 'readwrite');
      if (!await tx.objectStore('meta').get('backup-seeded')) {
        for (const key of await tx.objectStore('documents').getAllKeys()) if (inLedger(key) && !await tx.objectStore('pending').get(key)) await tx.objectStore('pending').put(stamp(), key);
        await tx.objectStore('meta').put(true, 'backup-seeded');
      }
      const changes: { path: string; stamp: number; data?: AstraData }[] = [];
      for (const path of await tx.objectStore('pending').getAllKeys()) {
        const mark = await tx.objectStore('pending').get(path);
        const row = await tx.objectStore('documents').get(path);
        if (mark !== undefined) changes.push(row ? { path, stamp: mark, data: row.data } : { path, stamp: mark });
      }
      await tx.done;
      return changes;
    },
    // Forget a change only if nothing newer touched the same entry meanwhile.
    async settle(done: { path: string; stamp: number }[]) {
      const tx = (await db).transaction('pending', 'readwrite');
      for (const item of done) if (await tx.store.get(item.path) === item.stamp) await tx.store.delete(item.path);
      await tx.done;
    },
    async backup(settings: Record<string, string>) {
      return { format: 'astra-finances-device', version: 2, userId, settingsOwner: userId, createdAt: new Date().toISOString(), documents: await (await db).getAll('documents'), settings: portablePreferences(settings) };
    },
    async restore(input: unknown) {
      if (!input || typeof input !== 'object') throw new Error('Cópia de segurança inválida.');
      const backup = input as Record<string, unknown>;
      const version = backup['version'];
      if (backup['format'] !== 'astra-finances-device' || (version !== 1 && version !== 2) || backup['userId'] !== userId ||
          (version === 2 && backup['settingsOwner'] !== userId) || !Array.isArray(backup['documents'])) throw new Error('Cópia de segurança inválida ou de outra conta.');
      const rows = backup['documents'] as AstraDocument[];
      rows.forEach(row => {
        validate(row);
        if (!row.path.startsWith(`${ledger}/items/`)) return;
        const cents = row.data['cents'];
        if (!((typeof cents === 'number' || (typeof cents === 'string' && /^\d+$/.test(cents))) && Number.isSafeInteger(Number(cents)) && Number(cents) >= 0)) {
          throw new Error('Cópia de segurança contém um valor de lançamento inválido.');
        }
        const date = row.data['date'];
        if (date != null && date !== '') {
          if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Cópia de segurança contém uma data inválida.');
          const [year, month, day] = date.split('-').map(Number);
          const normalized = new Date(Date.UTC(year!, month! - 1, day!));
          if (normalized.getUTCFullYear() !== year || normalized.getUTCMonth() + 1 !== month || normalized.getUTCDate() !== day) {
            throw new Error('Cópia de segurança contém uma data inválida.');
          }
        }
      });
      const settings = portablePreferences(backup['settings']);
      // Merge intentionally: importing a backup must never erase unrelated entries.
      const tx = (await db).transaction(['documents', 'meta', 'pending'], 'readwrite');
      for (const row of rows) {
        await tx.objectStore('documents').put(row);
        if (inLedger(row.path)) await tx.objectStore('pending').put(stamp(), row.path);
      }
      await tx.objectStore('meta').put(true, 'cloud-copied');
      await tx.objectStore('meta').delete('wiped');
      await tx.done;
      // Version 1 used device-wide preferences. Its account identifier proves
      // which ledger may be restored, not who owned those old preferences.
      // The caller must ask separately before applying any of them.
      return { settings: version === 2 ? settings : {}, legacySettings: version === 1 ? settings : {} };
    },
    async close() { (await db).close(); },
  };
}