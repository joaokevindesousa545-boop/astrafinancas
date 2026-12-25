import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { getRequestIP } from "@tanstack/react-start/server";
import { createRequestThrottle } from "@/lib/request-throttle.server";

const allowSupport = createRequestThrottle();
const SUPPORT_WINDOW_MS = 10 * 60_000;
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const supportInput = z.object({
  name: z.string().trim().min(2, "Informe seu nome.").max(100),
  email: z.string().trim().email("Informe um e-mail válido.").max(200),
  message: z.string().trim().min(5, "Conte um pouco mais para podermos ajudar.").max(5000),
  trap: z.string().max(200).default(""),
});

export const submitSupportMessage = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => supportInput.parse(input))
  .handler(async ({ data }) => {
    const id = crypto.randomUUID();
    // Do not persist a bot submission, or send it to the owner.
    if (data.trap) return { ok: true as const, id };
    const ip = getRequestIP({ xForwardedFor: true });
    if ((ip && !allowSupport(`ip:${ip}`, 25, SUPPORT_WINDOW_MS)) ||
        !allowSupport(`email:${data.email.toLowerCase()}`, 6, SUPPORT_WINDOW_MS)) {
      return { ok: false as const, error: "Muitas mensagens em pouco tempo. Aguarde alguns minutos." };
    }
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.from("support_messages").insert({
      id,
      name: data.name,
      email: data.email,
      message: data.message,
    });
    if (error) {
      console.error("Support message insert failed");
      return { ok: false as const, error: "Não foi possível enviar agora. Tente novamente." };
    }
    try {
      const { notifyOwner } = await import("@lovable.dev/email-js");
      await notifyOwner(
        {
          subject: "Novo pedido de suporte — Finanças Max",
          text: `Nome: ${data.name}\nE-mail: ${data.email}\n\n${data.message}`,
          replyTo: data.email,
        },
        { apiKey: process.env["LOVABLE_API_KEY"], idempotencyKey: `support-${id}` },
      );
    } catch {
      // Already recorded; preserve the request and avoid duplicate retries.
      console.error("Support notification failed");
    }
    return { ok: true as const, id };
  });

export const listSupportMessages = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data: isAdmin, error: roleError } = await context.supabase.rpc("has_role", { _user_id: context.userId, _role: "admin" });
    if (roleError) throw roleError;
    if (!isAdmin) return { messages: [] };
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await supabaseAdmin
      .from("support_messages")
      .select("id,name,email,message,created_at")
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) throw error;
    return { messages: data ?? [] };
  });
