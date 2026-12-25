// Durable per-account limit shared by every server instance. Call only after
// the caller's session has been verified; the counter stores no IP or PII.
// If the counter is unavailable the in-memory throttle remains the guard, so
// a database hiccup never blocks a legitimate payment.
export type LimitedAction = 'checkout' | 'verify';

export async function allowAccountRequest(userId: string, action: LimitedAction, limit: number, windowSeconds: number): Promise<boolean> {
  try {
    const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
    const { data, error } = await supabaseAdmin.rpc('consume_request_limit', {
      _user_id: userId, _action: action, _limit: limit, _window_seconds: windowSeconds,
    });
    if (error) throw error;
    return data !== false;
  } catch {
    console.error('Durable request limit unavailable');
    return true;
  }
}
