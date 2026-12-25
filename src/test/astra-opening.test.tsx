import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Session } from '@supabase/supabase-js';

const mocks = vi.hoisted(() => ({ session: vi.fn(), subscribe: vi.fn() }));
vi.mock('@tanstack/react-router', () => ({
  createFileRoute: () => (options: unknown) => ({ options }),
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { auth: { getSession: mocks.session, onAuthStateChange: mocks.subscribe } } }));
vi.mock('@/components/FinanceAccessGate', () => ({ FinanceAccessGate: ({ children }: { children: React.ReactNode }) => children }));
vi.mock('@/components/AstraDeviceApp', () => ({ AstraDeviceApp: () => <div>App da conta</div> }));
import { Route } from '@/routes/index';

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('Abertura sem mostrar vendas durante a verificação', () => {
  it.each([true, false])('aguarda a sessão antes de escolher a tela (conta conectada: %s)', async connected => {
    let resolve!: (value: { data: { session: Session | null } }) => void;
    mocks.session.mockReturnValue(new Promise(value => { resolve = value; }));
    mocks.subscribe.mockReturnValue({ data: { subscription: { unsubscribe: vi.fn() } } });
    const Component = Route.options.component!;
    render(<Component />);
    expect(screen.getByRole('status', { name: 'Abrindo Finanças Max' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Comprar acesso vitalício' })).not.toBeInTheDocument();
    await act(async () => resolve({ data: { session: connected ? { user: { id: 'opening-test' } } as Session : null } }));
    if (connected) {
      expect(screen.getByText('App da conta')).toBeVisible();
      expect(screen.queryByRole('button', { name: 'Comprar acesso vitalício' })).not.toBeInTheDocument();
    } else {
      expect(screen.getByRole('button', { name: 'Comprar acesso vitalício' })).toBeVisible();
    }
  });

  it('mantém compra em cadastro, entrada existente e retorno à oferta, com preço e links originais', async () => {
    mocks.session.mockResolvedValue({ data: { session: null } });
    mocks.subscribe.mockReturnValue({ data: { subscription: { unsubscribe: vi.fn() } } });
    const Component = Route.options.component!;
    render(<Component />);
    const buy = await screen.findByRole('button', { name: 'Comprar acesso vitalício' });
    expect(screen.getByText('R$ 19,90 no Pix')).toBeVisible();
    expect(screen.getByText('Seu acesso vitalício')).toBeVisible();
    expect(screen.getByText('Privacidade')).toBeVisible();
    expect(screen.getByText('Suporte')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Cookies' })).toBeVisible();
    fireEvent.click(buy);
    expect(screen.getByRole('button', { name:'Ir para o pagamento' })).toBeVisible();
    expect(screen.getByText('Crie sua conta para adquirir o acesso vitalício.')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name:'Voltar para a oferta' }));
    fireEvent.click(screen.getByRole('button', { name:'Quero meu acesso por R$ 19,90' }));
    expect(screen.getByRole('button', { name:'Ir para o pagamento' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name:'Voltar para a oferta' }));
    fireEvent.click(screen.getByRole('button', { name:'Já tenho conta' }));
    expect(screen.getByRole('button', { name:/^Entrar$/ })).toBeVisible();
    expect(screen.getByRole('textbox', {name:'E-mail'})).toBeVisible();
    expect(screen.getByLabelText('Senha')).toHaveAttribute('autocomplete','current-password');
  });

});