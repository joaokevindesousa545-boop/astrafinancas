// Device preferences are distinct from authentication and consent. Bind them
// only to the user id supplied by the authenticated runtime, not a URL or a
// value selected by the iframe. The old unscoped keys are a quarantined copy:
// no new account reads, displays, exports or deletes them automatically.
export const PORTABLE_PREFERENCE_KEYS = [
  'astra-cats', 'astra-transparent', 'astra-onboarded', 'astra-intro-started',
  'astra-hide-receita', 'astra-hide-despesa', 'astra-hide-saldo', 'astra-theme',
] as const;
// Orientação contextual vista é preferencia local da conta, não exportada no backup.
const LOCAL_KEYS = [...PORTABLE_PREFERENCE_KEYS, 'astra.bg.v1', 'astra-future-hint-seen'] as const;
type Settings = Record<string, string>;
type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

function pick(input: unknown, keys: readonly string[]): Settings {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  return Object.fromEntries(keys.flatMap(key => {
    const value = Object.getOwnPropertyDescriptor(input, key)?.value;
    return typeof value === 'string' ? [[key, value]] : [];
  }));
}
export const portablePreferences = (input: unknown): Settings => pick(input, PORTABLE_PREFERENCE_KEYS);

export function createAstraPreferences(userId: string, storage?: StorageLike) {
  if (!userId) throw new Error('Conta não identificada.');
  const segment = encodeURIComponent(userId);
  const storageKey = `astra:preferences:v2:${segment}`;
  const backgroundDatabase = `astra-bg-v2-${segment}`;
  // If storage is restricted or full, this frame can still work temporarily;
  // never fall back to the unaffiliated legacy data.
  let volatile: Settings | null = null;
  const read = (): Settings => {
    if (volatile) return { ...volatile };
    try { return pick(JSON.parse(storage?.getItem(storageKey) ?? '{}'), LOCAL_KEYS); }
    catch { return {}; }
  };
  const write = (settings: Settings): boolean => {
    try {
      if (!storage) throw new Error('Armazenamento indisponível');
      storage.setItem(storageKey, JSON.stringify(settings));
      volatile = null;
      return true;
    } catch { volatile = { ...settings }; return false; }
  };
  return Object.freeze({
    userId, backgroundDatabase, storageKey,
    get: (key: string): string | null => LOCAL_KEYS.some(k => k === key) ? read()[key] ?? null : null,
    set: (key: string, value: string): boolean =>
      LOCAL_KEYS.some(k => k === key) && typeof value === 'string'
        ? write({ ...read(), [key]: value }) : false,
    remove: (key: string): boolean => {
      if (!LOCAL_KEYS.some(k => k === key)) return false;
      const next = read(); delete next[key]; return write(next);
    },
    snapshotPortable: () => portablePreferences(read()),
    applyPortable: (input: unknown) => write({ ...read(), ...portablePreferences(input) }),
  });
}
