import type { createAstraPreferences } from '@/lib/astra-preferences';

export const INTRO_METADATA_KEY = 'astra_intro_seen_at';
type Preferences = ReturnType<typeof createAstraPreferences>;
type Identity = { id: string; user_metadata?: Record<string, unknown> };
type CapturedSession = { userId: string; token: string };
type Options = {
  userId: string;
  preferences: Preferences;
  metadata?: Record<string, unknown>;
  session: () => Promise<CapturedSession | null>;
  url?: string;
  publishableKey?: string;
  active: () => boolean;
  fetcher?: typeof fetch;
  now?: () => number;
};

const min = (...values: Array<number | null>) => {
  const valid = values.filter((value): value is number => value !== null);
  return valid.length ? Math.min(...valid) : null;
};

function bounded<T>(work: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([work, new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), ms); })])
    .finally(() => clearTimeout(timer));
}

// This is a non-sensitive, user-editable preference, not an authorization flag.
// Never infer it from the account creation date or unassigned device preferences.
export function createAstraIntro(options: Options) {
  const { preferences, userId } = options;
  const now = options.now ?? Date.now;
  const valid = (value: number) => Number.isFinite(value) && value > 0 && value <= now() ? value : null;
  const metadataAt = (metadata: Record<string, unknown> | undefined) => {
    const value = metadata?.[INTRO_METADATA_KEY];
    return typeof value === 'string' ? valid(Date.parse(value)) : null;
  };
  let remote = metadataAt(options.metadata);
  let first: number | null = null;
  let inFlight: Promise<void> | null = null;
  function reconcile() {
    const seen = preferences.get('astra-onboarded') === '1';
    const local = valid(Number(preferences.get('astra-intro-started')));
    if (!seen && remote === null && first === null) return null;
    first = min(first, local, remote) ?? now();
    if (preferences.get('astra-intro-started') !== String(first)) preferences.set('astra-intro-started', String(first));
    if (!seen) preferences.set('astra-onboarded', '1');
    return first;
  }
  reconcile();

  async function tokenForAccount() {
    if (!options.active() || !options.url || !options.publishableKey) return null;
    const session = await bounded(options.session(), 1500);
    return options.active() && session?.userId === userId && session.token ? session.token : null;
  }

  async function request(token: string, method: 'GET' | 'PUT', at?: number): Promise<Identity | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2000);
    try {
      // Use the captured bearer token, rather than a later mutable client
      // session, so a sign-out/account switch cannot write the marker to B.
      const response = await (options.fetcher ?? fetch)(options.url!.replace(/\/+$/, '') + '/auth/v1/user', {
        method, signal: controller.signal, credentials: 'omit', cache: 'no-store', redirect: 'error',
        headers: { apikey: options.publishableKey!, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        ...(method === 'PUT' && at !== undefined ? { body: JSON.stringify({ data: { [INTRO_METADATA_KEY]: new Date(at).toISOString() } }) } : {}),
      });
      if (!response.ok) return null;
      const user = await response.json() as Identity;
      return user?.id === userId ? user : null;
    } catch { return null; } // Offline or expired token: retain the scoped device marker.
    finally { clearTimeout(timer); }
  }

  function absorb(user: Identity) {
    remote = min(remote, metadataAt(user.user_metadata));
    reconcile();
  }

  async function initialize() {
    if (reconcile() !== null) return; // Local or initial account metadata is enough to open immediately.
    try {
      const token = await tokenForAccount();
      if (!token) return;
      const current = await request(token, 'GET');
      if (current && options.active()) absorb(current);
    } catch { /* Do not block access if Auth is temporarily unavailable. */ }
  }

  function sync(): Promise<void> {
    const local = reconcile();
    if (local === null || (remote !== null && remote <= local) || !options.active()) return Promise.resolve();
    if (inFlight) return inFlight;
    inFlight = (async () => {
      try {
        const token = await tokenForAccount();
        if (!token) return;
        const current = await request(token, 'GET');
        if (!current || !options.active()) return;
        absorb(current);
        const earliest = reconcile();
        if (earliest === null || (remote !== null && remote <= earliest) || !options.active()) return;
        // PUT /user merges the single metadata key and authenticates the
        // captured token. No service key, password, role or other profile data.
        const updated = await request(token, 'PUT', earliest);
        if (updated && options.active()) absorb(updated);
      } catch { /* The next opening or online event retries the local marker. */ }
    })().finally(() => { inFlight = null; });
    return inFlight;
  }

  function remember(startedAt: unknown) {
    if (!options.active()) return;
    const at = typeof startedAt === 'number' ? valid(startedAt) : null;
    first = min(first, at, valid(Number(preferences.get('astra-intro-started'))), remote) ?? now();
    reconcile();
    void sync();
  }
  return { initialize, sync, remember, reconcile };
}
