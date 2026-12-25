import { createFileRoute } from '@tanstack/react-router';
import { verifyWebhook } from '@/lib/stripe.server';
import { financeCheckoutMatches, paymentIsConfirmed } from '@/lib/access-plan';
import type Stripe from 'stripe';

export const Route = createFileRoute('/api/public/payments/webhook')({
  server: { handlers: { POST: async ({ request }) => {
    const env = new URL(request.url).searchParams.get('env');
    if (env !== 'sandbox' && env !== 'live') return new Response('Invalid environment', { status: 400 });
    let event: Stripe.Event;
    try { event = await verifyWebhook(request, env); }
    catch { return new Response('Invalid signature', { status: 400 }); }
    if (event.livemode !== (env === 'live')) return new Response('Invalid environment', { status: 400 });
    try {
      if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
        const session = event.data.object;
        const userId = session.metadata?.['userId'];
        if (paymentIsConfirmed(session.payment_status) && userId && financeCheckoutMatches(session, env)) {
          const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
          const { error } = await supabaseAdmin.from('finance_purchases').upsert({ session_id: session.id, user_id: userId, environment: env, paid: true });
          if (error) throw error;
          // Stripe may confirm an asynchronous Pix after the buyer has closed the app.
          // The payment is already recorded; failures here trigger a Stripe retry.
          const { reportFinancePurchaseConversion } = await import('@/lib/meta-conversion.server');
          await reportFinancePurchaseConversion({ sessionId: session.id, userId, environment: env }, event.created);
        }
      }
      return Response.json({ received: true });
    } catch { return new Response('Payment processing failed', { status: 500 }); }
  } } },
});
