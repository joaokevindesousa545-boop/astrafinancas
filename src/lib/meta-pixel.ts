import { canTrack, readChoice } from "@/lib/consent";

const PIXEL_ID = "2123730698280334";
const CONSENT_NOTICE = "financasmax-privacidade-2026-12-22";

type MetaFbq = ((...args: unknown[]) => void) & {
  callMethod?: (...args: unknown[]) => void;
  queue: ArrayLike<unknown>[];
  push: MetaFbq;
  loaded: boolean;
  version: string;
};

type MetaWindow = Window & {
  fbq?: MetaFbq;
  _fbq?: MetaFbq;
  __financeMetaPixelReady?: boolean;
};

export type MetaConsentEvidence = {
  allowed: boolean;
  choice: "granted" | "denied" | "not_required" | "unanswered";
  at: number | null;
  notice: string;
};

export async function getMetaConsentEvidence(): Promise<MetaConsentEvidence> {
  const allowed = await canTrack("advertising");
  const choice = readChoice("advertising");
  let at: number | null = null;
  if (choice && !(navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl) {
    try {
      const saved = JSON.parse(localStorage.getItem("cookie_consent_advertising") ?? "null") as { at?: unknown } | null;
      if (typeof saved?.at === "number") at = saved.at;
    } catch { /* The choice still applies when its timestamp cannot be read. */ }
  }
  return {
    allowed: allowed && choice === "granted",
    choice: choice ?? "unanswered",
    at,
    notice: CONSENT_NOTICE,
  };
}

export async function installMetaPixel(): Promise<boolean> {
  if (!await canTrack("advertising")) return false;
  const host = window as MetaWindow;
  if (host.__financeMetaPixelReady && host.fbq) {
    host.fbq("consent", "grant");
    return true;
  }
  const fbq = function () {
    if (fbq.callMethod) fbq.callMethod.apply(fbq, arguments as unknown as unknown[]);
    else fbq.queue.push(arguments);
  } as MetaFbq;
  fbq.push = fbq;
  fbq.loaded = true;
  fbq.version = "2.0";
  fbq.queue = [];
  host.fbq = fbq;
  host._fbq = fbq;
  host.__financeMetaPixelReady = true;
  const script = document.createElement("script");
  script.async = true;
  script.src = "https://connect.facebook.net/en_US/fbevents.js";
  script.dataset["financeMetaPixel"] = PIXEL_ID;
  const firstScript = document.getElementsByTagName("script")[0];
  if (firstScript?.parentNode) firstScript.parentNode.insertBefore(script, firstScript);
  else document.head.append(script);
  fbq("init", PIXEL_ID, {}, { agent: "lovable" });
  fbq("track", "PageView");
  return true;
}

export function revokeMetaPixel() {
  (window as MetaWindow).fbq?.("consent", "revoke");
}

export async function trackMetaPurchase(sessionId: string) {
  // A sandbox checkout must never pollute the production Meta dataset.
  if (!sessionId.startsWith("cs_live_")) return;
  const key = `finance-meta-purchase-${sessionId}`;
  let previous: string | null = null;
  try { previous = localStorage.getItem(key); } catch { /* The shared event ID still deduplicates CAPI. */ }
  if (previous) return;
  const consent = await getMetaConsentEvidence();
  if (!consent.allowed || consent.choice !== "granted" || previous === "blocked") {
    try { localStorage.setItem(key, "blocked"); } catch { /* No replay is attempted by this page again. */ }
    return;
  }
  if (!await installMetaPixel()) return;
  (window as MetaWindow).fbq?.("track", "Purchase", { value: 19.9, currency: "BRL" }, { eventID: sessionId });
  try { localStorage.setItem(key, "sent"); } catch { /* CAPI uses the same event ID. */ }
}
