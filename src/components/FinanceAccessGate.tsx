import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { EmbeddedCheckout, EmbeddedCheckoutProvider } from '@stripe/react-stripe-js';
import { useServerFn } from '@tanstack/react-start';
import { CreditCard, LogOut, RefreshCw, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { createFinanceCheckout, getFinanceAccess, verifyFinancePayment, revokeFinanceAdvertisingConsent } from '@/lib/access.functions';
import { getStripe, getStripeEnvironment } from '@/lib/stripe';
import { supabase } from '@/integrations/supabase/client';
import { financeUsage } from '@/lib/access-plan';
import { FinanceUsageContext } from '@/lib/finance-access-context';
import { AstraLoading } from '@/components/AstraLoading';
import { getMetaConsentEvidence, trackMetaPurchase } from '@/lib/meta-pixel';
import { onConsentChange } from '@/lib/consent';

type Access = { allowed: boolean; lifetime: boolean; trialStarted: boolean; expiresAt: number; serverNow: number };

function PaymentTestModeBanner() {
  const token = import.meta.env['VITE_PAYMENTS_CLIENT_TOKEN'];
  if (token?.startsWith('pk_live_')) return null;
  return <div role="status" className="access-glass mb-4 px-4 py-3 text-center text-sm text-foreground">
    {token?.startsWith('pk_test_') ? 'Pagamento de teste: nenhum dinheiro real será cobrado.' : 'Pagamento indisponível. Conclua a ativação em Pagamentos no Lovable.'}
  </div>;
}

function Checkout({ onPaid }: { onPaid: () => void }) {
  const create = useServerFn(createFinanceCheckout);
  const verify = useServerFn(verifyFinancePayment);
  const sessionId = useRef('');
  const [error, setError] = useState('');
  const fetchClientSecret = useCallback(async () => {
    try {
      const consent = await getMetaConsentEvidence();
      const result = await create({ data: { environment: getStripeEnvironment(), consent } });
      if ('error' in result) throw new Error(result.error);
      sessionId.current = result.sessionId;
      return result.clientSecret;
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Não foi possível abrir o pagamento.';
      setError(message);
      throw new Error(message);
    }
  }, [create]);
  const complete = async () => {
    try {
      if (!sessionId.current) throw new Error('Pagamento sem identificação.');
      const consent = await getMetaConsentEvidence();
      const result = await verify({ data: { environment: getStripeEnvironment(), sessionId: sessionId.current, consent } });
      if ('error' in result) throw new Error(result.error);
      if (!result.paid) throw new Error('Seu Pix ainda está em processamento. Aguarde a confirmação.');
      void trackMetaPurchase(sessionId.current);
      onPaid();
    } catch (e) { setError(e instanceof Error ? e.message : 'Não foi possível confirmar o pagamento.'); }
  };
  if (error) return <p role="alert" className="px-4 py-6 text-sm text-destructive break-words">{error}</p>;
  let stripe;
  try { stripe = getStripe(); }
  catch (e) { return <p role="alert" className="p-4 text-destructive">{e instanceof Error ? e.message : 'Pagamento indisponível.'}</p>; }
  return <EmbeddedCheckoutProvider stripe={stripe} options={{ fetchClientSecret, onComplete: () => { void complete(); } }}><EmbeddedCheckout /></EmbeddedCheckoutProvider>;
}

export function FinanceAccessGate({ children }: { children: ReactNode }) {
  const getAccess = useServerFn(getFinanceAccess);
  const verifyPayment = useServerFn(verifyFinancePayment);
  const revokeConsent = useServerFn(revokeFinanceAdvertisingConsent);
  const [access, setAccess] = useState<Access | null>(null);
  const [error, setError] = useState('');
  const [checkout, setCheckout] = useState(false);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());

  const refresh = useCallback(async () => {
    setBusy(true); setError('');
    try {
      // Existing users remain accessible even before live payment activation.
      const token = import.meta.env['VITE_PAYMENTS_CLIENT_TOKEN'];
      const env = token?.startsWith('pk_live_') ? 'live' : 'sandbox';
      const sessionId = new URLSearchParams(window.location.search).get('session_id');
      if (sessionId) {
        const consent = await getMetaConsentEvidence();
        const payment = await verifyPayment({ data: { environment: env, sessionId, consent } });
        if ('error' in payment) throw new Error(payment.error);
        if (payment.paid) {
          void trackMetaPurchase(sessionId);
          window.history.replaceState({}, '', window.location.pathname);
        } else setError('Pagamento ainda em processamento. Aguarde e atualize.');
      }
      const result = await getAccess({ data: { environment: env } });
      setAccess(result); setNow(result.serverNow);
      if (result.lifetime) setCheckout(false);
    } catch (e) { setError(e instanceof Error ? e.message : 'Não foi possível consultar seu acesso.'); }
    finally { setBusy(false); }
  }, [getAccess, verifyPayment]);

  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => onConsentChange(() => {
    void getMetaConsentEvidence().then(async (consent) => {
      if (!consent.allowed) await revokeConsent({ data: consent });
    }).catch((error) => console.error('Não foi possível atualizar a escolha de publicidade', error));
  }), [revokeConsent]);
  useEffect(() => {
    if (!access || access.lifetime || !access.trialStarted) return;
    const start = Date.now();
    const id = window.setInterval(() => setNow(access.serverNow + Date.now() - start), 1000);
    const onFocus = () => { void refresh(); };
    window.addEventListener('focus', onFocus);
    return () => { window.clearInterval(id); window.removeEventListener('focus', onFocus); };
  }, [access, refresh]);
  const usage = access ? financeUsage(access, now) : null;
  const pay = useCallback(() => { setError(''); setCheckout(true); }, []);

  if (!access && !error) return <AstraLoading />;

  return <>
    {access && usage?.canOpen ? <FinanceUsageContext.Provider value={{ canAdd: usage.canAdd, lifetime: access.lifetime, daysRemaining: usage.daysRemaining, requestPurchase: pay }}>{children}</FinanceUsageContext.Provider> :
      <main className="astra-bg flex min-h-dvh items-center justify-center px-5 py-8">
        <section className="access-glass w-full max-w-sm p-7 text-center">
          <img src="/astrafinancas-icon-192.png" alt="" className="mx-auto mb-4 h-16 w-16 rounded-2xl" />
          <h1 className="text-2xl font-bold text-foreground">Finanças Max</h1>
          {!access ? <p className="mt-4 text-sm text-muted-foreground">{error || 'Consultando seu acesso…'}</p> : <>
            <p className="mt-4 text-muted-foreground">Organize o dinheiro da sua empresa em um só lugar.</p>
            <p className="mt-4 text-3xl font-bold text-foreground">R$ 19,90</p>
            <p className="mt-2 text-sm text-muted-foreground">Pagamento único · acesso vitalício</p>
            <p className="mt-3 text-sm text-muted-foreground">Sem mensalidade. Pague uma vez com Pix e libere seus lançamentos após a confirmação.</p>
            <Button onClick={pay} className="access-button access-primary mt-6 h-12 w-full"><CreditCard />Pagar com Pix</Button>
          </>}
          {error && access && <p role="alert" className="mt-3 break-words text-sm text-destructive">{error}</p>}
          <div className="mt-5 flex justify-center gap-3">
            <Button className="access-button" size="icon" title="Atualizar acesso" aria-label="Atualizar acesso" disabled={busy} onClick={() => void refresh()}><RefreshCw /></Button>
            <Button className="access-button" size="icon" title="Sair da conta" aria-label="Sair da conta" onClick={() => void supabase.auth.signOut()}><LogOut /></Button>
          </div>
        </section>
      </main>}
    {checkout && <div className="checkout-overlay fixed inset-0 z-50 flex items-center justify-center bg-background/70 backdrop-blur-xl">
      <section role="dialog" aria-modal="true" aria-label="Pagamento Pix" className="access-glass access-modal checkout-modal max-w-2xl">
        <div className="checkout-head">
          <div className="checkout-heading"><span className="checkout-icon"><CreditCard /></span><div><h2>Acesso vitalício</h2><p>R$ 19,90 · pagamento único, sem mensalidade</p></div></div>
          <Button size="icon" className="access-button" aria-label="Fechar pagamento" onClick={() => setCheckout(false)}><X /></Button>
        </div>
        <div className="checkout-body"><PaymentTestModeBanner /><Checkout onPaid={() => { void refresh(); }} /></div>
      </section>
    </div>}
  </>;
}
