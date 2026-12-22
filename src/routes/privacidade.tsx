import { createFileRoute, Link } from "@tanstack/react-router";

export const Route = createFileRoute("/privacidade")({
  head: () => ({
    meta: [
      { title: "Política de privacidade — Finanças Max" },
      { name: "description", content: "Entenda quais dados o Finanças Max usa, como protege seus lançamentos e como controlar cookies e publicidade." },
      { property: "og:title", content: "Política de privacidade — Finanças Max" },
      { property: "og:description", content: "Dados, cookies, pagamentos, suporte e suas escolhas no Finanças Max." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: PrivacyPage,
});

function PrivacyPage() {
  return <main className="astra-bg legal-page min-h-dvh px-5 py-6 sm:py-10">
    <article className="access-glass mx-auto w-full max-w-3xl p-6 sm:p-10">
      <nav className="mb-8 flex flex-wrap items-center justify-between gap-3 text-sm">
        <Link to="/" className="font-bold text-foreground">Finanças Max</Link>
        <div className="flex gap-4"><Link to="/suporte" className="text-primary">Suporte</Link><Link to="/" className="text-primary">Voltar ao início</Link></div>
      </nav>
      <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Política de privacidade</h1>
      <p className="mt-2 text-sm text-muted-foreground">Atualizada em 22 de dezembro de 2026.</p>
      <p className="mt-5 leading-relaxed text-muted-foreground">Esta política explica como a Astra Max, responsável pelo Finanças Max, trata dados no site e no aplicativo. Para dúvidas ou pedidos sobre seus dados, fale conosco pelo <Link to="/suporte" className="text-primary underline">suporte</Link>.</p>

      <section><h2>1. Conta e lançamentos</h2>
        <p>Ao criar uma conta, você informa e-mail e senha. Se escolher entrar com o Google, recebemos os dados básicos da conta que o Google disponibiliza, como nome, e-mail e foto. O acesso e os dados da conta são armazenados na Lovable Cloud.</p>
        <p>Seus lançamentos ficam no aparelho e uma cópia automática é guardada na sua conta para recuperação ao reinstalar o app ou trocar de aparelho. A imagem de fundo não entra nessa cópia. Não enviamos seus lançamentos, categorias, receitas, despesas ou saldo à Meta ou ao Stripe.</p>
      </section>
      <section><h2>2. Pagamento</h2>
        <p>O pagamento do acesso é processado pelo Stripe. Para emitir e confirmar o Pix, o Stripe pode receber nome, e-mail, endereço de cobrança e informações da transação. O Finanças Max guarda a confirmação da compra, a conta associada, o ambiente do pagamento e o identificador da sessão; não guardamos sua senha do banco.</p>
      </section>
      <section><h2>3. Estatísticas de visitas da Lovable</h2>
        <p>A Lovable coleta estes dados para nós. A <a href="https://lovable.dev/privacy" target="_blank" rel="noreferrer" className="text-primary underline">política de privacidade da Lovable</a> explica como ela os trata.</p>
        <p>As estatísticas não usam cookies, não guardam nada no seu aparelho, não mantêm endereços IP e não identificam você. Registram páginas visitadas, origem da visita, país, navegador, sistema operacional, tipo de aparelho, tempo de permanência, velocidade das páginas, erros e cliques. Dados detalhados ficam guardados por 90 dias e resumos diários por um ano.</p>
        <p>Onde pedimos permissão antes, registramos cliques somente depois que você aceita. Nos demais lugares, registramos até você recusar. Se o navegador enviar um sinal Global Privacy Control, nunca registramos cliques.</p>
        <p>Contamos estatísticas básicas de toda visita, qualquer que seja sua escolha no aviso de cookies: páginas visitadas, tempo na página, velocidade e erros. Isso não usa cookies e não identifica você. Sua escolha fica salva no navegador por 6 meses depois de rejeitar e 12 meses depois de aceitar.</p>
      </section>
      <section><h2>4. Publicidade e Meta Pixel</h2>
        <p>Usamos o Meta Pixel para medir visitas e compras do acesso vitalício, avaliar nossos anúncios e permitir que a Meta otimize sua veiculação. Quando a medição é permitida, a Meta pode receber o endereço da página, dados técnicos do navegador, cookies de publicidade e o evento de compra com valor de R$ 19,90 e moeda BRL. Também podemos enviar a confirmação permitida pelo servidor, com o mesmo identificador do evento para evitar duplicação.</p>
        <p>Nas regiões que exigem autorização, o Pixel e o envio pelo servidor ficam bloqueados até você permitir publicidade. Onde a autorização prévia não é exigida, funcionam até uma recusa. O sinal Global Privacy Control bloqueia essa medição em qualquer região. Não enviamos e-mail para correspondência de clientes nem qualquer lançamento financeiro.</p>
        <p>Você pode permitir, recusar ou retirar a permissão em <button type="button" className="text-primary underline" onClick={() => window.dispatchEvent(new Event("open-cookie-settings"))}>Configurações de cookies</button>. A retirada vale para novos envios e não desfaz dados já tratados. Consulte também os <a href="https://www.facebook.com/legal/technology_terms" target="_blank" rel="noreferrer" className="text-primary underline">Termos das Ferramentas para Empresas da Meta</a>.</p>
      </section>
      <section><h2>5. Suporte</h2>
        <p>Ao enviar uma mensagem, guardamos nome, e-mail, conteúdo e data na Lovable Cloud. O dono do projeto recebe um aviso por e-mail enviado pela Lovable para o endereço que usa ao entrar na plataforma. Usamos esses dados somente para atender o pedido e manter o histórico necessário.</p>
      </section>
      <section><h2>6. Cookies e suas escolhas</h2>
        <p>Nosso provedor de hospedagem define um cookie estritamente necessário. Ele garante que cada página carregada venha da mesma versão do site. Não contém informações sobre você e expira em até 7 dias.</p>
        <p>As preferências de análise e publicidade ficam no seu navegador. Cookies de publicidade só são usados quando a medição correspondente é permitida. Você pode alterar a escolha a qualquer momento pelas Configurações de cookies.</p>
      </section>
      <section><h2>7. Seus pedidos e a exclusão</h2>
        <p>Pelo suporte, você pode pedir acesso, correção ou exclusão dos dados da conta e das mensagens. No Perfil do aplicativo, a opção “Excluir todos os dados” remove os lançamentos após a confirmação solicitada na tela. Excluir lançamentos não cancela automaticamente a conta nem apaga o registro necessário de uma compra.</p>
      </section>
      <section><h2>8. Atualizações</h2>
        <p>Se esta política mudar, publicaremos a nova versão nesta página com a data atualizada. A continuação do uso depois de uma mudança não substitui permissões que precisem ser solicitadas novamente.</p>
      </section>
    </article>
  </main>;
}
