# Alterações pedidas pela Plano (etapa 1): "Em separação" e Carcaças próprias

Origem: documento "WORD PARA MODIFICAÇÕES" enviado pela Plano (21/12/2026).

## Por que

Fechar a primeira etapa do projeto com o que o cliente espera: o pedido de venda usa o vocabulário do
armazém, e a aba de troca passa a controlar as carcaças que a própria empresa recebe de fornecedores, com
banco de peças, retiradas identificadas e relatório de movimentação.

## Decidido com o Herick

- "Carcaças próprias" **substitui** a aba "Registrar troca" (o formulário de processo de troca de cliente).
- O fornecedor vem do Omie: **só nome e CPF/CNPJ** por enquanto (sem endereço, IE etc.).
- Tudo que o Omie puder fornecer deve vir dele (fornecedor e produto); o resto é digitado.

## 1. Pedido de venda: "Em análise" → "Em separação"

- Só o rótulo, só no tipo Pedido de venda (mesmo mecanismo de `STATUS_LABELS_BY_TYPE` que mostra
  "Procedente" na garantia). O código gravado continua `Em analise`: relatórios, filtros e histórico seguem.
- Telas que montam o rótulo por conta própria (caso.js, guia, cartões do dashboard) passam a usar o rótulo
  por tipo.

## 2. Carcaças próprias

### Tela (aba da Base de troca, no lugar de "Registrar troca")

Três passos, no layout de etapas que o app já usa:

1. **Fornecedor**: busca por nome ou CPF/CNPJ nos fornecedores vindos do Omie; ao escolher, nome e
   CPF/CNPJ são preenchidos. Se não estiver no Omie, digita nome e CPF/CNPJ à mão. Campo **Documento**
   (nota/romaneio que acompanha a carcaça), digitado.
2. **Produto**: código com a busca de produtos (mesma ordenação por semelhança), descrição preenchida pelo
   cadastro; **Condição** e **Quantidade**. Pode incluir mais de um produto na mesma entrada.
3. **Observações**.

Abaixo do formulário, duas listas:

- **Banco de peças**: saldo disponível por produto e condição. Botão **Retirar** pede quantidade (até o
  saldo), **Retirado por** (obrigatório) e observações.
- **Peças retiradas**: cada retirada com data, produto, condição, quantidade, quem retirou, observações e
  quem lançou no sistema.

### Relatório de movimentação

Entradas e retiradas num só extrato, com filtro por período, produto, fornecedor e tipo (entrada/retirada),
e exportação no mesmo padrão das outras tabelas (Excel/CSV).

### Dados

- Livro de movimentos `own_carcass_moves` (entrada ou retirada; nunca se apaga, correção = estorno como no
  controle de carcaças), com fornecedor (id e nome/CPF-CNPJ gravados no momento), documento, produto,
  condição, quantidade, retirado por, observações, usuário e data.
- Saldo do banco de peças = entradas − retiradas por produto e condição; a retirada é recusada se passar
  do saldo.
- Fornecedores: o `ListarClientes` do Omie já traz clientes e fornecedores no mesmo cadastro. A
  sincronização passa a gravar a marca "Fornecedor" (tag do Omie) em `customers.is_supplier`, para a busca
  do passo 1 listar só fornecedores.

## Fora do escopo

- O tipo de processo "Base de troca" continua existindo (triagem, importação do Omie, CSV) e os processos
  antigos seguem abertos normalmente; só a aba "Registrar troca" sai.
- O "Controle de carcaças" de clientes (saldo devido por cliente/representante) não muda.
- Dados extras do fornecedor no Omie (endereço, IE, contato).

## Decisões minhas (para conferir)

- Condições: **Aproveitável** e **Refugada**, as mesmas do controle de carcaças. Refugada entra no banco
  e pode ser retirada (ex.: descarte), mas fica separada no saldo.
- Retirada parcial é permitida (retira 3 de 10).
- "Retirado por" é texto livre (a pessoa pode não ser usuária do sistema); quem lançou fica gravado à parte.
- Permissões: lançar entrada/retirada = quem hoje pode registrar base de troca; estornar = gerente/admin.
