import { useEffect } from "react";
import { onConsentChange, readChoice } from "@/lib/consent";
import { installMetaPixel, revokeMetaPixel } from "@/lib/meta-pixel";

export function MetaPixel() {
  useEffect(() => {
    void installMetaPixel();
    return onConsentChange(() => {
      if (readChoice("advertising") === "denied") revokeMetaPixel();
      else void installMetaPixel();
    });
  }, []);
  return null;
}
