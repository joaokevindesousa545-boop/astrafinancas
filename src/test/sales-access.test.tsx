import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ access: vi.fn(), verify: vi.fn(), checkout: vi.fn(), revoke: vi.fn() }));
vi.mock('@tanstack/react-start', () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock('@/lib/access.functions', () => ({ getFinanceAccess: mocks.access, verifyFinancePayment: mocks.verify, createFinanceCheckout: mocks.checkout, revokeFinanceAdvertisingConsent: mocks.revoke }));
vi.mock('@/lib/stripe', () => ({ getStripe: () => null, getStripeEnvironment: () => 'sandbox' }));
vi.mock('@stripe/react-stripe-js', () => ({ EmbeddedCheckoutProvider: ({ children }: { children: React.ReactNode }) => children, EmbeddedCheckout: () => <div>Formulário Pix</div> }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { auth: { signOut: vi.fn() } } }));
import { FinanceAccessGate } from '@/components/FinanceAccessGate';

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('Compra direta e preservação de acesso', () => {
  it('uma conta nova não abre os lançamentos e segue do botão de compra ao pagamento', async () => {
    mocks.access.mockResolvedValue({ allowed: false, lifetime: false, trialStarted: false, expiresAt: 0, serverNow: 1000 });
    render(<FinanceAccessGate><div>Lançamentos da conta</div></FinanceAccessGate>);
    fireEvent.click(await screen.findByRole('button', { name: 'Pagar com Pix' }));
    expect(await screen.findByRole('dialog', { name: 'Pagamento Pix' })).toBeVisible();
    expect(screen.queryByText('Lançamentos da conta')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Testar grátis por 3 dias' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Fechar pagamento' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('um teste anterior vencido mantém os dados acessíveis', async () => {
    mocks.access.mockResolvedValue({ allowed: false, lifetime: false, trialStarted: true, expiresAt: 0, serverNow: 1000 });
    render(<FinanceAccessGate><div>Lançamentos da conta</div></FinanceAccessGate>);
    expect(await screen.findByText('Lançamentos da conta')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Pagar com Pix' })).not.toBeInTheDocument();
  });

  it('uma conta vitalícia continua abrindo sem pedir outra compra', async () => {
    mocks.access.mockResolvedValue({ allowed: true, lifetime: true, trialStarted: false, expiresAt: 0, serverNow: 1000 });
    render(<FinanceAccessGate><div>Lançamentos da conta</div></FinanceAccessGate>);
    expect(await screen.findByText('Lançamentos da conta')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Pagar com Pix' })).not.toBeInTheDocument();
  });
});
