import { CookieSettingsLink } from "@/components/CookieConsent";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useMutation } from "@tanstack/react-query";
import type { Session } from "@supabase/supabase-js";
import { Send } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { listSupportMessages, submitSupportMessage } from "@/lib/support.functions";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/suporte")({
  head: () => ({
    meta: [
      { title: "Suporte — Finanças Max" },
      { name: "description", content: "Envie sua dúvida ou pedido sobre conta, pagamento e dados ao suporte do Finanças Max." },
      { property: "og:title", content: "Suporte — Finanças Max" },
      { property: "og:description", content: "Fale com o suporte do Finanças Max." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: SupportPage,
});

function SupportPage() {
  const submit = useServerFn(submitSupportMessage);
  const list = useServerFn(listSupportMessages);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");
  const [trap, setTrap] = useState("");
  const [session, setSession] = useState<Session | null>(null);
  const [messages, setMessages] = useState<{ id: string; name: string; email: string; message: string; created_at: string }[]>([]);
  const mutation = useMutation({
    mutationFn: submit,
    onSuccess: (result) => {
      if (result.ok) { setName(""); setEmail(""); setMessage(""); }
    },
  });

  useEffect(() => {
    void supabase.auth.getSession().then(({ data }) => setSession(data.session));
  }, []);
  useEffect(() => {
    if (!session) return;
    void list().then((result) => setMessages(result.messages)).catch(() => setMessages([]));
  }, [session, list]);

  const result = mutation.data;
  return <main className="astra-bg legal-page min-h-dvh px-5 py-6 sm:py-10">
    <div className="mx-auto w-full max-w-2xl">
      <section className="access-glass p-6 sm:p-9">
        <nav className="mb-8 flex items-center justify-between gap-4 text-sm"><Link to="/" className="font-bold">Finanças Max</Link><span className="flex gap-4"><Link to="/privacidade" className="text-primary">Privacidade</Link><CookieSettingsLink className="text-primary" /></span></nav>
        <h1 className="text-3xl font-bold tracking-tight">Como podemos ajudar?</h1>
        <p className="mt-3 leading-relaxed text-muted-foreground">Envie sua dúvida sobre conta, pagamento ou dados. Não informe senha nem dados bancários.</p>
        <form className="mt-6 space-y-4" onSubmit={(event) => {
          event.preventDefault();
          mutation.mutate({ data: { name, email, message, trap } });
        }}>
          <label className="support-field"><span>Seu nome</span><input required minLength={2} maxLength={100} autoComplete="name" value={name} onChange={(event) => setName(event.target.value)} /></label>
          <label className="support-field"><span>Seu e-mail</span><input required type="email" maxLength={200} autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} /></label>
          <label className="support-field"><span>Mensagem</span><textarea required minLength={5} maxLength={5000} rows={6} value={message} onChange={(event) => setMessage(event.target.value)} placeholder="Conte o que aconteceu e, se for sobre uma compra, informe a data aproximada." /></label>
          <label className="hidden" aria-hidden="true">Não preencha<input tabIndex={-1} autoComplete="off" value={trap} onChange={(event) => setTrap(event.target.value)} /></label>
          <Button disabled={mutation.isPending} className="access-button access-primary min-h-12 w-full px-5">{mutation.isPending ? "Enviando…" : "Enviar mensagem"}<Send aria-hidden="true" /></Button>
        </form>
        <div aria-live="polite">
          {result?.ok && <p className="mt-4 text-sm font-medium text-primary">Mensagem recebida. O retorno será feito pelo e-mail informado.</p>}
          {result && !result.ok && <p role="alert" className="mt-4 text-sm text-destructive">{result.error}</p>}
          {mutation.isError && <p role="alert" className="mt-4 text-sm text-destructive">Não foi possível enviar. Revise os campos e tente novamente.</p>}
        </div>
      </section>
      {messages.length > 0 && <section className="access-glass mt-6 p-6 sm:p-9" aria-label="Mensagens recebidas">
        <h2 className="text-2xl font-bold">Mensagens recebidas</h2>
        <div className="mt-5 space-y-4">{messages.map((item) => <article key={item.id} className="rounded-2xl border border-border bg-background/50 p-4">
          <div className="flex flex-wrap justify-between gap-2 text-sm"><strong>{item.name}</strong><time className="text-muted-foreground">{new Date(item.created_at).toLocaleString("pt-BR")}</time></div>
          <p className="mt-1 break-words text-sm text-primary">{item.email}</p><p className="mt-3 whitespace-pre-wrap break-words text-sm leading-relaxed">{item.message}</p>
        </article>)}</div>
      </section>}
    </div>
  </main>;
}
