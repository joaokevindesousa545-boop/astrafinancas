import { beforeEach, describe, expect, it } from 'vitest';
import { financeCheckoutMatches, deployedFinanceEnvironment } from '@/lib/access-plan';
import { canTrack, needsAnswer, saveChoices } from '@/lib/consent';
import { createRequestThrottle } from '@/lib/request-throttle.server';

describe('Controles de segurança adicionais', () => {
  beforeEach(() => localStorage.clear());
  it('só ativa medição opcional com consentimento positivo', async () => {
    expect(await needsAnswer(['analytics', 'advertising'])).toBe(true);
    expect(await canTrack('advertising')).toBe(false);
    expect(await canTrack('analytics')).toBe(false);
    saveChoices({ advertising: 'granted' });
    expect(await canTrack('advertising')).toBe(true);
    expect(await canTrack('analytics')).toBe(false);
    saveChoices({ advertising: 'denied', analytics: 'denied' });
    expect(await canTrack('advertising')).toBe(false);
    expect(await needsAnswer(['analytics', 'advertising'])).toBe(false);
  });
  it('limita repetição sem guardar tentativas indefinidamente', () => {
    const request = createRequestThrottle(3);
    expect(request('a', 2, 10, 100)).toBe(true);
    expect(request('a', 2, 10, 101)).toBe(true);
    expect(request('a', 2, 10, 102)).toBe(false);
    expect(request('b', 2, 10, 102)).toBe(true);
    expect(request('a', 2, 10, 111)).toBe(true);
  });
  it('testa ambiente real do build, preço e conta em sessões Stripe', () => {
    const user = '11111111-1111-4111-8111-111111111111';
    const session = { id: 'cs_live_testfixture', livemode: true, mode: 'payment', amount_total: 1990, currency: 'brl', metadata: { userId: user, priceId: 'astra_financas_vitalicio' } };
    expect(deployedFinanceEnvironment('pk_live_example')).toBe('live');
    expect(deployedFinanceEnvironment(undefined)).toBe('live');
    expect(deployedFinanceEnvironment('pk_test_example')).toBe('sandbox');
    expect(financeCheckoutMatches(session, 'live', user)).toBe(true);
    expect(financeCheckoutMatches(session, 'sandbox', user)).toBe(false);
    expect(financeCheckoutMatches(session, 'live', '22222222-2222-4222-8222-222222222222')).toBe(false);
    expect(financeCheckoutMatches({ ...session, amount_total: 1 }, 'live', user)).toBe(false);
    expect(financeCheckoutMatches({ ...session, currency: 'usd' }, 'live', user)).toBe(false);
    expect(financeCheckoutMatches({ ...session, mode: 'subscription' }, 'live', user)).toBe(false);
  });
});
