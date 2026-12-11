# Venda do acesso ao Astra Finanças

## Concluído nesta etapa
- [x] Liberar acesso vitalício manualmente em Contas cadastradas, apenas para o proprietário e sem iniciar o teste; fluxo validado com conta temporária.
- [x] Manter o cadastro das contas on-line para o proprietário, sem sincronizar lançamentos.
- [x] Melhorar a leitura das camadas das categorias empilhadas mantendo o vidro transparente; conferido no celular.

## Apresentação e aparência
- [x] Criar apresentação simples no primeiro acesso, com opção de rever no Perfil.
- [x] Avisar após cada novo lançamento que é preciso confirmar para contabilizar.
- [x] Indicar a escolha de fundo no Perfil e adicionar o interruptor “Fundo transparente”, ativado por padrão e com modo preto opaco ao desativar.
- [x] Validar apresentação, aviso, interruptor e persistência no aparelho; fluxo completo conferido no celular e 27 testes aprovados.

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
- [ ] Receber dinheiro real — depende de concluir a ativação da conta em Pagamentos; depois disso, validar uma compra Pix real de ponta a ponta.