import { lovable } from "@/integrations/lovable/index";

// Google remembers the last account and signs in with it silently, so asking
// for account selection every time lets the user pick another e-mail or add one.
export const GOOGLE_SIGN_IN_EXTRA_PARAMS = { prompt: "select_account" };

export async function signInWithGoogle() {
  return lovable.auth.signInWithOAuth("google", {
    redirect_uri: window.location.origin,
    extraParams: { ...GOOGLE_SIGN_IN_EXTRA_PARAMS },
  });
}
