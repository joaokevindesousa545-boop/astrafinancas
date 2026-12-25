import { getRequest, getRequestIP } from "@tanstack/react-start/server";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

const PIXEL_ID = "2123730698280334";
const CLAIM_TIMEOUT_MS = 5 * 60 * 1000;

type ConversionKey = { sessionId: string; userId: string; environment: "sandbox" | "live" };
export type ConsentEvidence = {
  allowed: boolean;
  choice: "granted" | "denied" | "not_required" | "unanswered";
  at: number | null;
  notice: string;
};
type ClientContext = { userAgent: string; ip: string };

function live(key: ConversionKey) {
  return key.environment === "live" && key.sessionId.startsWith("cs_live_");
}

function consentChoice(consent: ConsentEvidence, request: Request) {
  if (request.headers.get("sec-gpc") === "1" || consent.choice === "denied") return "denied";
  return consent.allowed && (consent.choice === "granted" || consent.choice === "not_required") ? consent.choice : "unanswered";
}

function consentDate(at: number | null) {
  // Browser cookie timestamps are milliseconds since Unix epoch.
  return at && at <= Date.now() ? new Date(at).toISOString() : null;
}

/** Save consent and the original customer's technical context before they leave for Pix.
 * event_time=0 means pending, never a conversion. The existing service-role-only
 * user_agent field stores the technical context envelope (no email or ledger data).
 * No schema change or new payment record is required.
 */
export async function prepareFinancePurchaseConversion(key: ConversionKey, consent: ConsentEvidence) {
  if (!live(key)) return;
  const request = getRequest();
  const choice = consentChoice(consent, request);
  const allowed = choice === "granted" || choice === "not_required";
  const context: ClientContext = {
    userAgent: request.headers.get("user-agent")?.slice(0, 1000) ?? "",
    ip: getRequestIP({ xForwardedFor: true }) ?? "",
  };
  const { error } = await supabaseAdmin.from("finance_ad_conversions").upsert({
    session_id: key.sessionId,
    user_id: key.userId,
    environment: key.environment,
    event_time: 0,
    consent_choice: choice,
    consent_at: consentDate(consent.at),
    notice: consent.notice,
    source_url: `${new URL(request.url).origin}/`,
    user_agent: allowed ? JSON.stringify(context) : "",
  }, { onConflict: "session_id", ignoreDuplicates: true });
  if (error) throw error;
  // Once refused, never replay this checkout if the choice changes later.
  if (!allowed) {
    const { error: updateError } = await supabaseAdmin.from("finance_ad_conversions")
      .update({ consent_choice: choice, consent_at: consentDate(consent.at), user_agent: "" })
      .eq("session_id", key.sessionId).eq("user_id", key.userId).eq("environment", "live").is("sent_at", null);
    if (updateError) throw updateError;
  }
}

/** Withdrawal stops unsent events, including a pending Pix from a closed checkout. */
export async function revokePendingFinanceConversions(userId: string, consent: ConsentEvidence) {
  const choice = consentChoice(consent, getRequest());
  if (choice === "granted" || choice === "not_required") return;
  const { error } = await supabaseAdmin.from("finance_ad_conversions")
    .update({ consent_choice: choice, consent_at: consentDate(consent.at), user_agent: "" })
    .eq("user_id", userId).eq("environment", "live").is("sent_at", null);
  if (error) throw error;
}

export async function reportFinancePurchaseConversion(key: ConversionKey, confirmedAt = Math.floor(Date.now() / 1000)) {
  if (!live(key)) return false;
  const { data: purchase, error: purchaseError } = await supabaseAdmin.from("finance_purchases")
    .select("session_id").eq("session_id", key.sessionId).eq("user_id", key.userId)
    .eq("environment", "live").eq("paid", true).maybeSingle();
  if (purchaseError) throw purchaseError;
  if (!purchase) return false;

  // Only Stripe-confirmed payments get an event timestamp, not checkout creation.
  const { error: timeError } = await supabaseAdmin.from("finance_ad_conversions")
    .update({ event_time: confirmedAt }).eq("session_id", key.sessionId).eq("user_id", key.userId)
    .eq("environment", "live").eq("event_time", 0);
  if (timeError) throw timeError;
  const { data: saved, error: savedError } = await supabaseAdmin.from("finance_ad_conversions")
    .select("session_id,event_time,consent_choice,source_url,user_agent,claimed_at,sent_at")
    .eq("session_id", key.sessionId).eq("user_id", key.userId).eq("environment", "live").maybeSingle();
  if (savedError) throw savedError;
  if (!saved || saved.sent_at || !["granted", "not_required"].includes(saved.consent_choice)) return false;

  let context: ClientContext;
  try { context = JSON.parse(saved.user_agent) as ClientContext; } catch { return false; }
  // Never send Stripe's own webhook IP or user agent in place of the customer's.
  if (!context?.ip || !context.userAgent) return false;

  const { data: claimed, error: claimError } = await supabaseAdmin.from("finance_ad_conversions")
    .update({ claimed_at: new Date().toISOString() })
    .eq("session_id", key.sessionId).eq("user_id", key.userId).eq("environment", "live")
    .in("consent_choice", ["granted", "not_required"]).is("sent_at", null)
    .or(`claimed_at.is.null,claimed_at.lt.${new Date(Date.now() - CLAIM_TIMEOUT_MS).toISOString()}`)
    .select("session_id").maybeSingle();
  if (claimError) throw claimError;
  if (!claimed) {
    // The browser and Stripe may arrive simultaneously. A second webhook must
    // retry if the first sender has not finished, rather than acknowledge a lost event.
    const { data: latest, error: latestError } = await supabaseAdmin.from("finance_ad_conversions")
      .select("consent_choice,sent_at").eq("session_id", key.sessionId).eq("user_id", key.userId).maybeSingle();
    if (latestError) throw latestError;
    if (latest && !latest.sent_at && ["granted", "not_required"].includes(latest.consent_choice)) {
      throw new Error("Purchase conversion still being delivered");
    }
    return false;
  }

  const release = async () => {
    await supabaseAdmin.from("finance_ad_conversions").update({ claimed_at: null })
      .eq("session_id", key.sessionId).eq("user_id", key.userId).is("sent_at", null);
  };
  try {
    const lovableKey = process.env["LOVABLE_API_KEY"];
    const connectionKey = process.env["META_ADS_API_KEY"];
    if (!lovableKey || !connectionKey) throw new Error("Meta conversion connector is unavailable");
    const response = await fetch(`https://connector-gateway.lovable.dev/meta_ads/v26.0/${PIXEL_ID}/events`, {
      method: "POST",
      signal: AbortSignal.timeout(10_000),
      headers: { Authorization: `Bearer ${lovableKey}`, "X-Connection-Api-Key": connectionKey, "Content-Type": "application/json" },
      body: JSON.stringify({ partner_agent: "lovable", data: [{
        event_name: "Purchase", event_id: key.sessionId, event_time: saved.event_time,
        action_source: "website", event_source_url: saved.source_url,
        user_data: { client_user_agent: context.userAgent, client_ip_address: context.ip },
        custom_data: { value: 19.9, currency: "BRL" },
      }] }),
    });
    if (!response.ok) throw new Error(`Meta conversion request failed (${response.status})`);
    const result = await response.json() as { events_received?: number };
    if (!result.events_received) throw new Error("Meta did not acknowledge the purchase event");
    const { error: sentError } = await supabaseAdmin.from("finance_ad_conversions")
      .update({ sent_at: new Date().toISOString(), user_agent: "" }).eq("session_id", key.sessionId).eq("user_id", key.userId);
    if (sentError) throw sentError;
    return true;
  } catch (error) {
    await release();
    throw error; // The Stripe webhook can retry; the purchase remains recorded.
  }
}
