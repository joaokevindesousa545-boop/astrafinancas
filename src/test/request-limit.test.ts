import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('@/integrations/supabase/client.server', () => ({ supabaseAdmin: { rpc: mocks.rpc } }));
import { allowAccountRequest } from '@/lib/request-limit.server';

const userId = '77777777-7777-4777-8777-777777777777';
beforeEach(() => { mocks.rpc.mockReset(); vi.spyOn(console, 'error').mockImplementation(() => {}); });

describe('Limite durável por conta', () => {
  it('envia só conta, ação, limite e janela ao contador do servidor', async () => {
    mocks.rpc.mockResolvedValue({ data: true, error: null });
    expect(await allowAccountRequest(userId, 'checkout', 10, 300)).toBe(true);
    expect(mocks.rpc).toHaveBeenCalledWith('consume_request_limit', { _user_id: userId, _action: 'checkout', _limit: 10, _window_seconds: 300 });
  });
  it('bloqueia quando o contador informa que o limite foi atingido', async () => {
    mocks.rpc.mockResolvedValue({ data: false, error: null });
    expect(await allowAccountRequest(userId, 'verify', 30, 60)).toBe(false);
  });
  it('não impede um pagamento legítimo se o contador estiver indisponível', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: 'down' } });
    expect(await allowAccountRequest(userId, 'verify', 30, 60)).toBe(true);
    mocks.rpc.mockRejectedValue(new Error('down'));
    expect(await allowAccountRequest(userId, 'checkout', 10, 300)).toBe(true);
  });
});
