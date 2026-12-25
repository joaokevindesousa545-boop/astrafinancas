import { describe, expect, it } from 'vitest';
import { assertFinanceUserIdsBound, rejectOversizeServerFunctionInput, SERVER_FUNCTION_INPUT_MAX_BYTES } from '@/lib/server-input.server';

describe('Limites antes de desserialização e validação Zod', () => {
  it('rejeita listas excessivas antes de percorrer ou validar cada item', () => {
    const identifiers = new Array(501);
    Object.defineProperty(identifiers, '0', { get() { throw new Error('element was evaluated'); } });
    expect(() => assertFinanceUserIdsBound({ userIds: identifiers })).toThrow('até 500 contas');
    expect(() => assertFinanceUserIdsBound({ userIds: 'invalid' })).toThrow('até 500 contas');
    expect(() => assertFinanceUserIdsBound({ userIds: new Array(500).fill('11111111-1111-4111-8111-111111111111') })).not.toThrow();
  });
  it('aceita o maior pedido de IDs sem consumir o corpo original', async () => {
    const body = JSON.stringify({ userIds: new Array(500).fill('11111111-1111-4111-8111-111111111111'), environment: 'live' });
    const request = new Request('https://app.test/_serverFn/list', { method: 'POST', body });
    expect(await rejectOversizeServerFunctionInput(request, 'serverFn')).toBeUndefined();
    expect(await request.text()).toBe(body);
  });
  it('recusa corpo acima do limite, inclusive sem Content-Length ou com cabeçalho menor', async () => {
    let request = new Request('https://app.test/_serverFn/list', { method: 'POST', body: 'a'.repeat(SERVER_FUNCTION_INPUT_MAX_BYTES + 1) });
    expect((await rejectOversizeServerFunctionInput(request, 'serverFn'))?.status).toBe(413);
    request = new Request('https://app.test/_serverFn/list', { method: 'POST', headers: { 'Content-Length': '10' }, body: 'a'.repeat(200) });
    expect((await rejectOversizeServerFunctionInput(request, 'serverFn', 100))?.status).toBe(413);
    request = new Request('https://app.test/_serverFn/list', { method: 'POST', headers: { 'Content-Length': '1000' }, body: 'test' });
    expect((await rejectOversizeServerFunctionInput(request, 'serverFn', 100))?.status).toBe(413);
  });
  it('preserva o corpo assinado do webhook Stripe, que não é uma server function', async () => {
    const body = 'signed-payload'.repeat(100);
    const request = new Request('https://app.test/api/public/payments/webhook?env=live', { method: 'POST', body });
    expect(await rejectOversizeServerFunctionInput(request, 'router', 100)).toBeUndefined();
    expect(await request.text()).toBe(body);
  });
});
