# Recuperação segura das preferências antigas

## Problema confirmado

As preferências antigas do aparelho continuam preservadas, mas o aplicativo lê apenas as preferências separadas por conta. Sem uma cópia de segurança antiga, não existe hoje uma opção para recuperá-las. Os lançamentos não são afetados.

Os testes atuais confirmam que as configurações antigas não entram automaticamente em nenhuma conta. Essa proteção evita mostrar categorias de outra pessoa que tenha usado o mesmo aparelho. Onze testes de preferências, apresentação e troca de conta passaram nesta revisão.

## Correção proposta

1. Verificar se existe uma associação confiável entre as preferências antigas e a conta autenticada. Não usar a simples presença de lançamentos, o e-mail digitado ou a primeira conta que abrir o aparelho como prova.
2. Quando a associação for comprovada, recuperar apenas preferências ausentes, preservando escolhas atuais, categorias, valores ocultos e o horário original da apresentação. Não apagar as configurações antigas nem renovar o prazo da apresentação.
3. Quando não for possível comprovar a conta de origem, manter os dados isolados. Definir uma recuperação assistida com confirmação explícita antes de qualquer acesso aos valores antigos; se não houver evidência suficiente para proteger outras contas, informar essa limitação e manter a restauração por cópia de segurança, sem prometer recuperação automática.
4. Atualizar a aparência com o mecanismo de restauração já existente, sem redesenhar a tela, alterar lançamentos, acesso ou pagamentos. Manter imagens e vídeos de fundo fora desta correção.
5. Testar contas diferentes no mesmo aparelho, preservação das preferências atuais, recuperação autorizada, armazenamento indisponível e apresentação sem renovação do prazo. Conferir o aplicativo com contas fictícias e revisar os erros de compilação.

## Detalhes técnicos

- Concentrar a leitura e a aplicação autorizadas em `src/lib/astra-preferences.ts`, sem fallback automático para chaves antigas.
- Usar `src/components/AstraDeviceApp.tsx` apenas para o controle de recuperação, se a verificação de propriedade permitir esse fluxo.
- Reutilizar `reconcileIntro()` e `astra-settings-restored`; preservar o isolamento de `astra-runtime.ts` e as proteções da troca de conta.
- Não alterar `public/astra.html`, o banco, os dados reais, os pagamentos ou os arquivos gerados.
- Não marcar o aviso do Project monitoring como corrigido antes de verificar a solução; não publicar automaticamente.

## Limite importante

Não é seguro atribuir todas as preferências antigas à conta atualmente aberta. A recuperação depende de conseguir determinar a origem sem expor configurações de outra pessoa.
