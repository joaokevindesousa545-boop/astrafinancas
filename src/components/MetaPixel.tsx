import { useEffect } from "react";
import { onConsentChange, canTrack } from "@/lib/consent";
import { installMetaPixel, revokeMetaPixel } from "@/lib/meta-pixel";

export function MetaPixel() {
  useEffect(() => {
    void installMetaPixel();
    return onConsentChange(() => {
      void canTrack("advertising").then(allowed => {
        if (!allowed) revokeMetaPixel();
        else void installMetaPixel();
      });
    });
  }, []);
  return null;
}
