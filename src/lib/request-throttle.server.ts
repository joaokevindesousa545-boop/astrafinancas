// Defense in depth for noisy requests handled by this server instance. A
// persistent edge/database limit is still needed across instances.
export function createRequestThrottle(maxKeys = 10_000) {
  const entries = new Map<string, { count: number; expires: number }>();
  let sweepAt = 0;
  return (key: string, limit: number, duration: number, now = Date.now()) => {
    if (now >= sweepAt) {
      for (const [entry, value] of entries) if (value.expires <= now) entries.delete(entry);
      sweepAt = now + 60_000;
    }
    let item = entries.get(key);
    if (!item || item.expires <= now) {
      if (!item && entries.size >= maxKeys) return false;
      item = { count: 0, expires: now + duration };
      entries.set(key, item);
    }
    if (item.count >= limit) return false;
    item.count += 1;
    return true;
  };
}
