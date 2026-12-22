import { getRequest, getRequestIP } from "@tanstack/react-start/server";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

const PIXEL_ID = "2123730698280334";

type ConversionInput = {
  sessionId: string;
  userId: string;
  environment: "sandbox" | "live";
  consent: {
    allowed: boolean;
    choice: "granted" | "denied" | "not_required" | "unanswered";
    at: number | null;
    notice: string;
  };
};

export async function reportFinancePurchaseConversion(input: ConversionInput) {
  const { data: purchase, error: purchaseError } = await supabaseAdmin
    .from("finance_purchases")
    .select("session_id")
    .eq("session_id", input.sessionId)
    .eq("user_id", input.userId)
    .eq("environment", input.environment)
    .eq("paid", true)
    .maybeSingle();
  if (purchaseError || !purchase) return false;

  const request = getRequest();
  const sourceUrl = `${new URL(request.url).origin}/`;
  const userAgent = request.headers.get("user-agent")?.slice(0, 1000) ?? "";
  const consentAt = input.consent.at ? new Date(input.consent.at * 1000).toISOString() : null;
  const choice = input.consent.allowed ? input.consent.choice : input.consent.choice === "not_required" ? "unanswered" : input.consent.choice;
  const { error: insertError } = await supabaseAdmin.from("finance_ad_conversions").upsert({
    session_id: input.sessionId,
    user_id: input.userId,
    environment: input.environment,
    event_time: Math.floor(Date.now() / 1000),
    consent_choice: choice,
    consent_at: consentAt,
    notice: input.consent.notice,
    source_url: sourceUrl,
    user_agent: userAgent,
  }, { onConflict: "session_id", ignoreDuplicates: true });
  if (insertError) throw insertError;

  const { data: saved, error: savedError } = await supabaseAdmin
    .from("finance_ad_conversions")
    .select("session_id,event_time,consent_choice,claimed_at,sent_at")
    .eq("session_id", input.sessionId)
    .single();
  if (savedError) throw savedError;
  // A blocked conversion is never replayed when the visitor accepts later.
  if (saved.sent_at || saved.consent_choice === "denied" || saved.consent_choice === "unanswered") return false;
  if (!input.consent.allowed) {
    await supabaseAdmin.from("finance_ad_conversions").update({ consent_choice: choice, consent_at: consentAt }).eq("session_id", input.sessionId).is("sent_at", null);
    return false;
  }

  const { data: claimed, error: claimError } = await supabaseAdmin
    .from("finance_ad_conversions")
    .update({ claimed_at: new Date().toISOString() })
    .eq("session_id", input.sessionId)
    .is("claimed_at", null)
    .is("sent_at", null)
    .select("session_id")
    .maybeSingle();
  if (claimError) throw claimError;
  if (!claimed) return false;

  const release = () => supabaseAdmin.from("finance_ad_conversions").update({ claimed_at: null }).eq("session_id", input.sessionId).is("sent_at", null).then(() => undefined);
  const ip = getRequestIP({ xForwardedFor: true });
  const lovableKey = process.env["LOVABLE_API_KEY"];
  const connectionKey = process.env["META_ADS_API_KEY"];
  if (!ip || !userAgent || !lovableKey || !connectionKey) { await release(); return false; }

  const response = await fetch(`https://connector-gateway.lovable.dev/meta_ads/v26.0/${PIXEL_ID}/events`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${lovableKey}`,
      "X-Connection-Api-Key": connectionKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      partner_agent: "lovable",
      data: [{
        event_name: "Purchase",
        event_id: input.sessionId,
        event_time: saved.event_time,
        action_source: "website",
        event_source_url: sourceUrl,
        user_data: { client_user_agent: userAgent, client_ip_address: ip },
        custom_data: { value: 19.9, currency: "BRL" },
      }],
    }),
  });
  const responseBody = await response.text();
  if (!response.ok) {
    console.error(`Meta conversion request failed [${response.status}]: ${responseBody}`);
    await release();
    return false;
  }
  const { error: sentError } = await supabaseAdmin.from("finance_ad_conversions").update({ sent_at: new Date().toISOString() }).eq("session_id", input.sessionId);
  if (sentError) throw sentError;
  return true;
}
