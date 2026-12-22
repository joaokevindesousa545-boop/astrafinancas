import { useEffect, useRef, useState } from "react";
import { Link, useRouterState } from "@tanstack/react-router";
import { needsAnswer, onConsentChange, readChoice, saveChoices, type Choice, type Purpose } from "@/lib/consent";

const PURPOSES: Purpose[] = ["analytics", "advertising"];

function globalPrivacyControl() {
  return (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl === true;
}

export function CookieConsent() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const plain = pathname === "/privacidade";
  const panel = useRef<HTMLElement>(null);
  const [show, setShow] = useState(false);
  const [settings, setSettings] = useState(false);
  const [analytics, setAnalytics] = useState<Choice>("denied");
  const [advertising, setAdvertising] = useState<Choice>("denied");
  const [gpc, setGpc] = useState(false);

  useEffect(() => {
    let alive = true;
    void needsAnswer(PURPOSES).then((needed) => { if (alive && needed) setShow(true); });
    const open = () => {
      setAnalytics(readChoice("analytics") === "granted" ? "granted" : "denied");
      setAdvertising(readChoice("advertising") === "granted" ? "granted" : "denied");
      setGpc(globalPrivacyControl());
      setSettings(true);
      setShow(true);
    };
    window.addEventListener("open-cookie-settings", open);
    return () => { alive = false; window.removeEventListener("open-cookie-settings", open); };
  }, []);

  useEffect(() => onConsentChange(() => {
    if (globalPrivacyControl()) setGpc(true);
  }), []);

  useEffect(() => {
    if (!show || plain) return;
    const content = document.getElementById("site-content");
    content?.setAttribute("inert", "");
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    panel.current?.querySelector<HTMLButtonElement>("button")?.focus();
    const trap = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); return; }
      if (event.key !== "Tab" || !panel.current) return;
      const items = Array.from(panel.current.querySelectorAll<HTMLElement>("button:not([disabled]), a[href], input:not([disabled])"));
      const first = items[0];
      const last = items[items.length - 1];
      if (!first || !last) return;
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", trap);
    return () => {
      content?.removeAttribute("inert");
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", trap);
    };
  }, [show, plain, settings]);

  useEffect(() => {
    if (!show || !plain || !panel.current) return;
    const element = panel.current;
    const resize = () => { document.body.style.paddingBottom = `${element.offsetHeight}px`; };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    return () => { observer.disconnect(); document.body.style.paddingBottom = ""; };
  }, [show, plain, settings]);

  const save = (choices: Partial<Record<Purpose, Choice>>) => {
    saveChoices(choices);
    setShow(false);
    setSettings(false);
  };
  const settingsButton = <button type="button" className="cookie-settings-link" onClick={() => {
    setAnalytics(readChoice("analytics") === "granted" ? "granted" : "denied");
    setAdvertising(readChoice("advertising") === "granted" ? "granted" : "denied");
    setGpc(globalPrivacyControl());
    setSettings(true);
    setShow(true);
  }}>Configurações de cookies</button>;

  if (!show) return settingsButton;
  return <>
    {!plain && <div className="fixed inset-0 z-[90] bg-background/60 backdrop-blur-sm" aria-hidden="true" />}
    <section ref={panel} role={plain ? "region" : "dialog"} aria-modal={plain ? undefined : true} aria-label="Preferências de privacidade" className={plain ? "cookie-panel access-glass" : "cookie-panel cookie-modal access-glass"}>
      {!settings ? <>
        <h2 className="text-xl font-bold">Sua privacidade</h2>
        <p className="mt-3 text-sm leading-relaxed text-muted-foreground">Contamos visitas sem identificar você. Se aceitar, também medimos cliques. Com sua permissão para publicidade, cookies e dados de navegação ajudam a medir nossos anúncios.</p>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">Isso nos ajuda a melhorar o site e medir nossa publicidade. Leia a <Link to="/privacidade" className="font-medium text-primary underline">política de privacidade</Link>.</p>
        <div className="mt-5 grid grid-cols-2 gap-3">
          <button type="button" className="access-button min-h-11 px-3" onClick={() => save({ analytics: "denied", advertising: "denied" })}>Rejeitar tudo</button>
          <button type="button" className="access-button min-h-11 px-3" onClick={() => save({ analytics: "granted", advertising: "granted" })}>Aceitar tudo</button>
        </div>
        <button type="button" className="mt-4 w-full text-sm font-medium text-primary" onClick={() => {
          setAnalytics(readChoice("analytics") === "granted" ? "granted" : "denied");
          setAdvertising(readChoice("advertising") === "granted" ? "granted" : "denied");
          setGpc(globalPrivacyControl());
          setSettings(true);
        }}>Configurações de cookies</button>
      </> : <>
        <h2 className="text-xl font-bold">Configurações de cookies</h2>
        {gpc && <p className="mt-3 text-sm text-muted-foreground">O sinal de privacidade do seu navegador está ativo. As medições opcionais permanecem desativadas.</p>}
        <div className="mt-5 space-y-3">
          <div className="cookie-choice"><div><strong>Necessários</strong><p>Hospedagem, segurança e funcionamento do site.</p></div><span>Sempre ativos</span></div>
          <CookieChoice title="Análise, fornecida pela Lovable" description="Contamos visitas sem identificar você. Ao permitir, também medimos cliques." checked={analytics === "granted" && !gpc} disabled={gpc} onChange={(checked) => setAnalytics(checked ? "granted" : "denied")} />
          <CookieChoice title="Publicidade, fornecida pela Meta" description="Medição de anúncios e compras do acesso ao Finanças Max." checked={advertising === "granted" && !gpc} disabled={gpc} onChange={(checked) => setAdvertising(checked ? "granted" : "denied")} />
        </div>
        <button type="button" className="access-button access-primary mt-5 min-h-11 w-full" onClick={() => save({ analytics: gpc ? "denied" : analytics, advertising: gpc ? "denied" : advertising })}>Salvar preferências</button>
      </>}
    </section>
  </>;
}

function CookieChoice({ title, description, checked, disabled, onChange }: { title: string; description: string; checked: boolean; disabled: boolean; onChange: (checked: boolean) => void }) {
  return <div className="cookie-choice"><div><strong>{title}</strong><p>{description}</p></div><button type="button" role="switch" aria-label={title} aria-checked={checked} disabled={disabled} className="cookie-switch" data-checked={checked} onClick={() => onChange(!checked)}><span /></button></div>;
}
