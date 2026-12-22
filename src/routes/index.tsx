import { CookieSettingsLink } from "@/components/CookieConsent";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { ArrowRight, ChartNoAxesCombined, Layers, Wallet } from "lucide-react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { signInWithGoogle } from "@/lib/google-signin";
import { AstraDeviceApp } from "@/components/AstraDeviceApp";
import { AstraLoading } from "@/components/AstraLoading";
import { FinanceAccessGate } from "@/components/FinanceAccessGate";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Finanças Max — acesso vitalício por R$ 19,90" },
      { name: "description", content: "Organize receitas, despesas e saldo da sua empresa. Acesso vitalício por R$ 19,90 no Pix, sem mensalidade." },
      { property: "og:title", content: "Finanças Max" },
      { property: "og:description", content: "Organize receitas, despesas e saldo da sua empresa. Acesso vitalício por R$ 19,90 no Pix, sem mensalidade." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Index,
});

function Index() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [entry, setEntry] = useState<"in" | "up" | null>(null);
  const onSignOut = useCallback(() => setSession(null), []);

  useEffect(() => {
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    return () => sub.subscription.unsubscribe();
  }, []);

  if (session === undefined) return <AstraLoading />;
  if (!session) return entry ? <Login initialMode={entry} onBack={() => setEntry(null)} /> : <SalesEntry onBuy={() => setEntry("up")} onLogin={() => setEntry("in")} />;
  return <FinanceAccessGate key={session.user.id}><AstraDeviceApp user={session.user} onSignOut={onSignOut} /></FinanceAccessGate>;
}

function SalesEntry({ onBuy, onLogin }: { onBuy: () => void; onLogin: () => void }) {
  return <main className="astra-bg sales-page min-h-dvh px-5 py-6 sm:py-10">
    <div className="mx-auto w-full max-w-5xl">
      <header className="mb-10 flex items-center justify-between gap-4">
        <span className="text-lg font-bold tracking-tight">Finanças Max</span>
        <Button className="access-button px-5" onClick={onLogin}>Já tenho conta</Button>
      </header>
      <div className="sales-grid">
        <section className="min-w-0">
          <p className="mb-4 text-sm font-semibold text-primary">PARA QUEM CUIDA DO PRÓPRIO NEGÓCIO</p>
          <h1 className="text-4xl font-bold leading-tight tracking-tight sm:text-6xl">O dinheiro da sua empresa, <span className="text-primary">mais claro.</span></h1>
          <p className="mt-5 max-w-lg text-lg leading-relaxed text-muted-foreground">Veja o que entrou, o que saiu e o saldo. Organize suas finanças sem se perder em planilhas.</p>
          <Button className="access-button access-primary mt-6 min-h-12 px-6" onClick={onBuy}>Comprar acesso vitalício <ArrowRight aria-hidden="true" /></Button>
          <p className="mt-2 text-sm font-semibold text-primary">R$ 19,90 no Pix · sem mensalidade</p>
          <ul className="my-7 space-y-5">
            <li className="sales-benefit"><ChartNoAxesCombined aria-hidden="true" /><div><strong>Entenda seu mês</strong><p>Receitas, despesas e saldo em um gráfico simples.</p></div></li>
            <li className="sales-benefit"><Layers aria-hidden="true" /><div><strong>Saiba de onde vem cada valor</strong><p>Separe lançamentos por categorias e subcategorias.</p></div></li>
            <li className="sales-benefit"><Wallet aria-hidden="true" /><div><strong>Planeje os próximos meses</strong><p>Registre lançamentos futuros e acompanhe sua previsão.</p></div></li>
          </ul>
        </section>
        <section className="access-glass sales-offer p-7 sm:p-9" aria-label="Oferta de acesso vitalício">
          <p className="text-sm font-semibold text-primary">UM PAGAMENTO. SEM MENSALIDADE.</p>
          <h2 className="mt-4 text-2xl font-bold">Seu acesso vitalício</h2>
          <p className="my-5 text-5xl font-bold tracking-tight">R$ 19,90</p>
          <p className="text-muted-foreground">Organize suas finanças no celular ou no computador, direto pelo navegador.</p>
          <Button className="access-button access-primary mt-7 h-auto min-h-14 w-full whitespace-normal px-4 py-3" onClick={onBuy}>Quero meu acesso por R$ 19,90 <ArrowRight aria-hidden="true" /></Button>
          <p className="mt-4 text-center text-sm leading-relaxed text-muted-foreground">Crie sua conta e pague com Pix.<br />Acesso liberado após a confirmação do pagamento.</p>
        </section>
      </div>
      <footer className="mt-9 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-center text-sm text-muted-foreground"><span>Finanças Max · Finanças da sua empresa</span><Link to="/privacidade" className="text-primary">Privacidade</Link><Link to="/suporte" className="text-primary">Suporte</Link><CookieSettingsLink className="text-primary" /></footer>
    </div>
  </main>;
}

function Login({ initialMode, onBack }: { initialMode: "in" | "up"; onBack: () => void }) {
  const [mode, setMode] = useState<"in" | "up">(initialMode);
  const [email, setEmail] = useState("");
  const [pass, setPass] = useState("");
  const [msg, setMsg] = useState<{ t: string; err?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setMsg(null);
    if (mode === "in") {
      const { error } = await supabase.auth.signInWithPassword({ email, password: pass });
      if (error) setMsg({ t: "E-mail ou senha incorretos.", err: true });
    } else {
      const { data, error } = await supabase.auth.signUp({ email, password: pass, options: { emailRedirectTo: window.location.origin } });
      if (error) setMsg({ t: error.message.includes("Password") ? "A senha precisa ter pelo menos 6 caracteres." : "Não foi possível criar a conta.", err: true });
      else if (!data.session) setMsg({ t: "Enviamos um link de confirmação para o seu e-mail." });
    }
    setBusy(false);
  }
  async function google() {
    const r = await signInWithGoogle();
    if (r.error) setMsg({ t: "Não foi possível entrar com o Google.", err: true });
  }

  return (
    <main className="astra-bg flex min-h-screen items-center justify-center px-5 py-8">
      <div className="access-glass w-full max-w-sm p-8">
        <img src="/astrafinancas-icon-192.png" alt="" className="mx-auto mb-5 h-14 w-14 rounded-2xl shadow-[0_8px_18px_-8px_rgba(14,40,90,.45)]" />
        <h1 className="text-center text-2xl font-bold tracking-tight text-foreground">Finanças Max</h1>
        <p className="mt-1 text-center text-sm text-muted-foreground">{mode === "in" ? "Entre para organizar as finanças da sua empresa." : "Crie sua conta para adquirir o acesso vitalício."}</p>
        <p className="mt-3 text-center text-sm font-semibold text-primary">R$ 19,90 · pagamento único · sem mensalidade</p>
        <form onSubmit={submit} className="mt-6 space-y-3">
          <input type="email" autoComplete="email" aria-label="E-mail" required placeholder="E-mail" value={email} onChange={(e) => setEmail(e.target.value)} className="h-12 w-full rounded-2xl border border-border bg-background/80 px-4 text-[15px] text-foreground outline-none focus:ring-2 focus:ring-primary" />
          <input type="password" aria-label="Senha" autoComplete={mode === "in" ? "current-password" : "new-password"} required minLength={6} placeholder="Senha" value={pass} onChange={(e) => setPass(e.target.value)} className="h-12 w-full rounded-2xl border border-border bg-background/80 px-4 text-[15px] text-foreground outline-none focus:ring-2 focus:ring-primary" />
          {msg && <p className={"text-sm " + (msg.err ? "text-destructive" : "text-primary")}>{msg.t}</p>}
          <button disabled={busy} className="access-button access-primary h-12 w-full transition active:scale-[.98] disabled:opacity-60">{mode === "in" ? "Entrar" : "Ir para o pagamento"}</button>
        </form>
        <button type="button" onClick={google} className="mt-3 flex h-12 w-full items-center justify-center gap-[10px] rounded-2xl border border-[#747775] bg-[#FFFFFF] px-3 text-sm font-medium text-[#1F1F1F]">
          <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24"><path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"/><path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"/><path fill="#FBBC05" d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z"/><path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"/></svg>
          Continuar com o Google
        </button>
        <button type="button" onClick={() => { setMode(mode === "in" ? "up" : "in"); setMsg(null); }} className="mt-5 w-full text-center text-sm font-medium text-primary">
          {mode === "in" ? "Não tem conta? Criar conta" : "Já tem conta? Entrar"}
        </button>
        <button type="button" onClick={onBack} className="mt-4 w-full text-center text-sm text-muted-foreground">Voltar para a oferta</button>
        <div className="mt-3 flex justify-center gap-4 text-xs text-muted-foreground"><Link to="/privacidade">Privacidade</Link><Link to="/suporte">Suporte</Link><CookieSettingsLink /></div>
      </div>
    </main>
  );
}
