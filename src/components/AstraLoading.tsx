export function AstraLoading() {
  return <main className="astra-bg astra-loading" aria-busy="true">
    <section className="astra-loading-content" role="status" aria-label="Abrindo Astra Finanças">
      <div className="access-glass astra-loading-icon">
        <img src="/astrafinancas-icon-192.png" alt="" width="72" height="72" />
      </div>
      <h1>Astra Finanças</h1>
      <p>Seu dinheiro, mais claro.</p>
      <span className="astra-loading-spinner" aria-hidden="true" />
      <span className="sr-only">Abrindo seu app…</span>
    </section>
  </main>;
}