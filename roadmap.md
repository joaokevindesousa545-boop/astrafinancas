# Venda do acesso ao Finanças Max

## Preparação obrigatória para os anúncios
- [x] Instalar pixel e compra confirmada com navegador e servidor sem duplicação.
- [x] Adicionar escolha de cookies e bloqueio por privacidade do navegador.
- [x] Publicar política de privacidade e suporte com mensagens entregues ao dono.
- [x] Testar eventos, formulário, páginas e registrar o que ainda depende da Meta.
- [x] Confirmar visitas reais (PageView) na Meta; eventos conferidos em 23/12.
- [x] Registrar Purchase pelo webhook do Stripe após Pix confirmado, mesmo sem retorno ao checkout; separar testes do Pixel de produção, respeitar consentimento e deduplicar pelo ID da sessão. Validado com testes locais simulados, sem transação real.
- [ ] Confirmar compra real (Purchase) na Meta — aguarda a primeira compra real, sem simular venda.

- [x] Montar a campanha da Meta pausada (Vendas, R$ 20/dia, Brasil, Facebook e Instagram, vídeo e texto aprovados); conferida por leitura.
- [x] Ligar a campanha em 23/12 com R$ 20/dia e término em 27/12 às 10h (Brasília); ativação e término conferidos na Meta, anúncio ainda em processamento.
- [ ] Conferir na Meta a primeira compra real (Purchase) assim que ela acontecer.

## Concluído nesta etapa
- [x] Criar apresentação só no primeiro acesso, com opção de rever no Perfil, aviso para confirmar lançamentos e orientação para adicionar fundo; validado no celular.
- [x] Adicionar Fundo transparente ativado por padrão e modo preto totalmente opaco ao desativar, incluindo a faixa do teste grátis; escolha incluída nas cópias de segurança.
- [x] Fortalecer texto e cores dos botões principais, sem alterar a aparência dos botões realmente desativados.
- [x] Corrigir o corte do checkout no celular com tela cheia, cabeçalho fixo, rolagem própria e visual mais limpo; largura conferida em 394 px sem estouro lateral.
- [x] Validar 26 testes e o fluxo completo em conta temporária, sem erros no navegador.
- [x] Liberar acesso vitalício manualmente em Contas cadastradas, apenas para o proprietário e sem iniciar o teste; fluxo validado com conta temporária.
- [x] Manter o cadastro das contas on-line para o proprietário, sem sincronizar lançamentos.
- [x] Melhorar a leitura das camadas das categorias empilhadas mantendo o vidro transparente; conferido no celular.

## Lançamentos no aparelho
- [x] Tornar o teste de 3 dias uma escolha explícita, preservar acessos existentes e validar o início sem renovação (17 testes e fluxo com conta nova na tela).
- [x] Salvar lançamentos localmente e copiar os dados existentes sem apagá-los da nuvem.
- [x] Disponibilizar cópia de segurança e restauração no Perfil, mantendo login e acesso.
- [x] Testar persistência, isolamento entre contas e o fluxo na conta real (78 lançamentos preservados, salvamento pela tela, reabertura e restauração sem escritas de lançamentos na nuvem).

- [x] Cadastrar no Stripe de teste o acesso vitalício por R$ 19,90, pagamento único em BRL.
- [x] Registrar o preço no projeto e testar as regras confirmadas.
- [x] Implementar e testar os 3 dias grátis, expiração sem reinício e preservação das contas e dados existentes.
- [x] Implementar checkout e liberação por compra verificada, com separação entre teste e produção e rejeição de assinatura falsa.
- [x] Concluir Pix sem cálculo automático de impostos e validar o formulário de pagamento de ponta a ponta na conta de teste (tela de bloqueio → modal → opção Pix sem erro).
- [ ] Validar uma compra Pix real de ponta a ponta — aguarda compra real autorizada; não efetuada nesta etapa.
## Aviso no Perfil e fim do teste
- [x] Mover o aviso e a compra para o Perfil, sem faixa fixa no topo; conferido em 414 × 765.
- [x] Manter o app acessível após o teste e bloquear somente novos lançamentos até acesso vitalício confirmado; preservar leitura dos dados antigos e cadastro da empresa.
- [x] Validar dias restantes, expiração, abertura do Pix, consultas, edição, confirmação e remoção do aviso com acesso vitalício; 34 testes passaram. Liberação vitalícia testada na conta temporária sem cobrança real, e dados de teste removidos.

## Visual do gráfico e botão de adicionar
- [x] Remover as duas linhas na parte inferior do gráfico (a linha da base no nível 0 e a linha acima do rodapé).
- [x] Melhorar o gráfico: barras mais largas e arredondadas com brilho suave, linhas de grade mais discretas e destaque mais suave no mês selecionado.
- [x] Deixar o botão de adicionar azul Facebook, mais firme e satisfatório ao tocar.
- [x] Conferir no celular em 394 px: sem linhas na base, botão azul com ícone branco, 38 testes passaram.

## Perfil e exclusão de dados
- [x] Excluir todos os dados no Perfil, confirmando ao digitar "excluir"; testado na tela.
- [x] Perfil organizado em seções, com todos os botões do mesmo tamanho.
- [x] Subcategorias sem a observação do lançamento.
- [x] Arquivo de exemplos refeito sem descrição e com repetição até maio.

## Venda direta e entrada do anúncio
- [x] Manter a mesma espera discreta ao verificar conta, acesso e aparelho, sem mostrar a página de vendas antes de resolver a sessão.
- [x] Retirar novos testes no app e na conta, preservando prazos e dados existentes.
- [x] Mostrar benefícios e oferta antes do cadastro, sem quiz, com caminho para o Pix.
- [x] Conferir a entrada em 360, 414 e 1280 px, cadastro e login, conta existente e 55 testes de acesso/interface.

## Teclado no iPhone
- [x] Conferir a reativação pelo toque direto em Subcategoria e nos demais campos, sem apagar texto ou seleção; testes e toques repetidos na tela interna passaram.
- [ ] Confirmar a abertura do teclado no iPhone físico pelo ícone da tela inicial — aguarda o proprietário testar após publicar; ele já reiniciou o app várias vezes.
