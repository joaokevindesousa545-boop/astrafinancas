import { beforeEach, describe, expect, it, vi } from "vitest";

const { signInWithOAuth } = vi.hoisted(() => ({
  signInWithOAuth: vi.fn(async () => ({ redirected: false })),
}));

vi.mock("@/integrations/lovable/index", () => ({
  lovable: { auth: { signInWithOAuth } },
}));

import { signInWithGoogle } from "@/lib/google-signin";

describe("Google sign-in", () => {
  beforeEach(() => signInWithOAuth.mockClear());

  it("always asks Google to show the account chooser", async () => {
    await signInWithGoogle();

    expect(signInWithOAuth).toHaveBeenCalledWith("google", {
      redirect_uri: window.location.origin,
      extraParams: { prompt: "select_account" },
    });
  });
});
