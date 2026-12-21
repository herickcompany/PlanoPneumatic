# "Em separação" e Carcaças próprias — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Renomear "Em análise" para "Em separação" no pedido de venda e trocar a aba "Registrar troca" por
"Carcaças próprias" (entrada de fornecedor, banco de peças, retiradas e relatório de movimentação).

**Architecture:** Livro de movimentos novo (`own_carcass_moves`) com serviço e rota próprios, no mesmo molde do
controle de carcaças (`services/carcass.js`, `routes/carcass.js`). Fornecedor vem de `customers` marcado com
`is_supplier` pela sincronização do Omie. Tela nova renderizada por `admin-page.js` (`data-admin-page="own-carcass"`).

**Tech Stack:** Node 22, Express, PostgreSQL (`pg`), zod, `node:test`; frontend em JS puro.

**Spec:** `docs/superpowers/specs/2026-12-21-carcacas-proprias-design.md`

## Global Constraints

- Código de status gravado continua `Em analise`; só o rótulo muda, só no tipo `Pedido de venda`.
- Fornecedor do Omie: só nome e CPF/CNPJ (nada de endereço, IE, contato).
- Condições: `aproveitavel` | `refugada` (rótulos "Aproveitável" / "Refugada").
- Movimentos nunca são apagados; correção = estorno (`reversed_at`, `reversed_by`, `reversal_reason`).
- Permissões: lançar = `carcass.manage`; estornar = `carcass.reverse`; ler = mesma regra de `/api/carcass`.
- Toda rota nova documentada em `docs/openapi.yaml` (`npm run docs:api`), senão `docs.test.js` falha.
- Textos de tela em português com acento; comentários de código sem acento (padrão do projeto).

## Review Focus

- Retirada maior que o saldo (inclusive duas retiradas simultâneas) → recusada com 409, saldo nunca negativo.
- Estorno de uma entrada cujas peças já foram retiradas → recusado se deixaria o saldo negativo.
- Mesmo produto com código digitado em caixa/espaço diferente (`cp-10 ` vs `CP-10`) → mesma linha do saldo.
- Fornecedor digitado à mão com CPF/CNPJ inválido → 400 com mensagem no campo.
- Sincronização do Omie de um cadastro que deixou de ser fornecedor → `is_supplier` volta a `false`.

---

### Task 1: "Em separação" no pedido de venda

**Files:**
- Modify: `backend/domain/constants.js` (`STATUS_LABELS_BY_TYPE`)
- Modify: `frontend/js/guia.js:74` (texto do fluxo do pedido)
- Test: `backend/test/domain.test.js`

**Interfaces:**
- Produces: `statusLabel("Em analise", "Pedido de venda") === "Em separação"`; `/api/meta` já expõe o mapa.

- [ ] **Step 1: Teste** `statusLabel` → `"Em separação"` para Pedido de venda; `"Em análise"` para Garantia e Base de troca.
- [ ] **Step 2:** `npm test` neste arquivo → FAIL.
- [ ] **Step 3:** adicionar `"Pedido de venda": { "Em analise": "Em separação" }` em `STATUS_LABELS_BY_TYPE`; no guia, "Criado → Em separação → Em faturamento → Concluído".
- [ ] **Step 4:** teste → PASS.
- [ ] **Step 5:** commit "Pedido de venda: Em análise aparece como Em separação".

### Task 2: Marca de fornecedor vinda do Omie

**Files:**
- Create: `backend/migrations/018_own_carcass.sql` (parte 1: `ALTER TABLE customers ADD COLUMN IF NOT EXISTS is_supplier BOOLEAN NOT NULL DEFAULT FALSE`)
- Modify: `backend/services/omie.js` (`mapCustomer`, `upsertCustomer`)
- Test: `backend/test/omie.test.js`

**Interfaces:**
- Produces: `customers.is_supplier`; `mapCustomer(record).supplier: boolean` = `record.tags` contém `{ tag: "Fornecedor" }` (comparação sem diferenciar maiúsculas).

- [ ] **Step 1: Teste** "customer sync marks suppliers from Omie tags": sincroniza `client(1, ..., { tags: [{ tag: "Fornecedor" }] })` e `client(2, ...)` → `is_supplier` true/false; segunda sincronização com o 1 sem a tag → false.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** gravar `is_supplier` nos três caminhos de `upsertCustomer` (sempre o valor do Omie, sem COALESCE).
- [ ] **Step 4:** PASS (e os testes antigos do Omie continuam passando).
- [ ] **Step 5:** commit.

### Task 3: Livro de movimentos e serviço

**Files:**
- Modify: `backend/migrations/018_own_carcass.sql` (parte 2)
- Create: `backend/services/ownCarcass.js`
- Test: `backend/test/own-carcass.test.js`

Tabela `own_carcass_moves`: `id SERIAL`, `kind VARCHAR(10) CHECK (kind IN ('entry','withdrawal'))`, `batch_id UUID` (agrupa os
produtos de uma mesma entrada), `supplier_id INTEGER REFERENCES customers(id) ON DELETE SET NULL`, `supplier_name VARCHAR(180)`,
`supplier_document VARCHAR(20)`, `document VARCHAR(120)`, `product_code VARCHAR(80) NOT NULL`, `product_description VARCHAR(180)`,
`condition VARCHAR(12) NOT NULL CHECK (condition IN ('aproveitavel','refugada'))`, `quantity INTEGER NOT NULL CHECK (quantity > 0)`,
`withdrawn_by VARCHAR(120)`, `notes TEXT`, `created_by`, `created_at`, `reversed_at`, `reversed_by`, `reversal_reason VARCHAR(240)`,
`CHECK (kind <> 'entry' OR supplier_name IS NOT NULL)`, `CHECK (kind <> 'withdrawal' OR withdrawn_by IS NOT NULL)`.
Índice em `(upper(product_code), condition) WHERE reversed_at IS NULL` e em `created_at DESC`.

**Interfaces:**
- Produces (`module.exports`):
  - `createEntry(user, { supplierId?, supplierName, supplierDocument?, document?, items: [{ productCode, productDescription?, condition, quantity }], notes? }) -> { batchId, moves: Move[] }`
  - `withdraw(user, { productCode, condition, quantity, withdrawnBy, notes? }) -> Move`
  - `reverseMove(user, id, reason) -> Move`
  - `stock({ q? }) -> [{ productCode, productDescription, condition, quantity }]` (só saldo > 0)
  - `listMoves({ kind?, from?, to?, productCode?, supplier?, q?, page = 1, pageSize = 50 }) -> { moves: Move[], total }`
  - `Move = { id, kind, batchId, supplierId, supplierName, supplierDocument, document, productCode, productDescription, condition, quantity, withdrawnBy, notes, createdByName, createdAt, reversedAt, reversalReason }`

Regras: `productCode` normalizado com `trim().toUpperCase()`; `supplierId` preenche nome/documento a partir de `customers`
(o que vier no corpo é ignorado); sem `supplierId`, `supplierDocument` opcional mas, se vier, validado com
`validators/document.js`; `withdraw` e `reverseMove` rodam em transação com `SELECT ... FOR UPDATE` das linhas
do mesmo `(product_code, condition)` e recusam com `AppError` 409 `INSUFFICIENT_STOCK` se o saldo ficaria negativo;
auditoria `OWN_CARCASS_ENTRY`, `OWN_CARCASS_WITHDRAWAL`, `OWN_CARCASS_REVERSED` (adicionar em `AUDIT_ACTIONS`).

- [ ] **Step 1: Testes** (um `test()` cada):
  - entrada com 2 itens gera 2 movimentos com o mesmo `batchId`; `stock()` mostra `CP-10/aproveitavel = 5`, `CP-10/refugada = 1`.
  - `withdraw` de 3 → saldo 2; `withdraw` de 3 de novo → 409 `INSUFFICIENT_STOCK`; `withdrawnBy` vazio → 400.
  - código `" cp-10 "` cai na mesma linha de `CP-10`.
  - duas retiradas de 2 em paralelo (`Promise.allSettled`) sobre saldo 3 → uma 409, saldo final 1.
  - estorno da entrada com peças retiradas que deixaria saldo negativo → 409; estorno de retirada → saldo volta.
  - `supplierId` de um fornecedor preenche nome e CPF/CNPJ do cadastro; `supplierDocument: "123"` → 400.
  - `listMoves({ kind: "withdrawal" })` só retiradas, mais recentes primeiro, com `createdByName`.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** implementar o serviço e a migração.
- [ ] **Step 4:** PASS; `npm test` inteiro verde (o teste de migrações aplica a 018).
- [ ] **Step 5:** commit.

### Task 4: Rotas `/api/own-carcass`

**Files:**
- Create: `backend/routes/ownCarcass.js`; Modify: `backend/app.js` (montar antes do `registry`)
- Modify: `backend/routes/registry.js` (`GET /customers?supplier=true` filtra `is_supplier`)
- Modify: `docs/openapi.yaml` via `npm run docs:api`
- Test: `backend/test/own-carcass.test.js` (testes HTTP)

**Interfaces:**
- `GET /api/own-carcass/stock?q=` → `{ stock }`
- `GET /api/own-carcass/moves?kind&from&to&productCode&supplier&q&page` → `{ moves, total }`
- `POST /api/own-carcass/entries` (`carcass.manage`) → 201 `{ batchId, moves }`
- `POST /api/own-carcass/withdrawals` (`carcass.manage`) → 201 `{ move }`
- `POST /api/own-carcass/moves/:id/reverse` (`carcass.reverse`) → `{ move }`
- Leitura: mesma guarda de `routes/carcass.js` (`CREATE_CASE` ou `VIEW_ALL_CASES`).

- [ ] **Step 1: Testes HTTP**: operador lança entrada e retira (201); perfil sem `carcass.manage` → 403; operador estorna → 403, gerente → 200; `GET /api/customers?supplier=true` só traz fornecedores.
- [ ] **Step 2:** FAIL. **Step 3:** implementar rotas (validação zod no padrão de `routes/carcass.js`). **Step 4:** `npm run docs:api` e `npm test` → PASS.
- [ ] **Step 5:** commit.

### Task 5: Tela "Carcaças próprias" (substitui "Registrar troca")

**Files:**
- Create: `frontend/html/carcacas-proprias.html` (cópia do esqueleto de `carcacas.html`, `data-admin-page="own-carcass"`, título "Carcaças próprias")
- Modify: `frontend/html/carcacas.html` (aba "Registrar troca" → "Carcaças próprias" em `/carcacas-proprias.html`)
- Modify: `frontend/html/base-troca.html` → página mínima que redireciona para `/carcacas-proprias.html` (links antigos e atalhos instalados continuam funcionando)
- Modify: `frontend/js/admin-page.js` (`ownCarcassPage`, registrada em `pages`)
- Modify: `frontend/js/shared-shell.js`, `frontend/js/shell-tools.js`, `frontend/js/guia.js` (caminho e textos), `frontend/sw.js` se listar a página
- Modify: `docs/manual-usuario.md` (seção Base de troca)

**Interfaces:**
- Consumes: rotas da Task 4; `GET /api/customers?supplier=true&q=`; `GET /api/products?q=` (busca por semelhança).
- Reusa: `dataTools(title, columns, rows)` para Excel/CSV/PDF; `PP.dialog`, `PP.toast`, `PP.can`, `PP.formatDocument`.

Layout: formulário em três seções numeradas como o resto do app (`triage-section` + `eyebrow` "01 · Fornecedor",
"02 · Produtos", "03 · Observações"). Passo 1: busca com lista de sugestões (nome — CPF/CNPJ), botão "Digitar
manualmente" libera nome e CPF/CNPJ; campo Documento. Passo 2: linhas código (com sugestões) / descrição
(preenchida) / condição (select) / quantidade, botão "+ Produto". Abaixo, abas: **Banco de peças** (saldo +
botão Retirar → `PP.dialog` com quantidade, Retirado por*, observações), **Peças retiradas**, **Movimentação**
(filtros período, produto, fornecedor, tipo; botão Estornar para quem tem `carcass.reverse`). Cada tabela com `dataTools`.
Sem `carcass.manage`, o formulário e o botão Retirar não aparecem.

- [ ] **Step 1:** implementar a página e os links.
- [ ] **Step 2:** `npm run lint` e `npm run format` sem erros.
- [ ] **Step 3:** abrir no navegador (preview): lançar entrada com 2 produtos, retirar parte, conferir as três abas e o export Excel; conferir `/base-troca.html` redirecionando; conferir largura de celular (375 px).
- [ ] **Step 4:** commit.

### Task 6: Verificação final

- [ ] `npm test`, `npm run lint`, `npm run format` verdes; e2e de fluxos (`npm run e2e`) se algum teste apontar para `base-troca.html`, ajustar.
- [ ] Commit, push da branch `carcacas-proprias` para o fork e PR para `herickcompany/PlanoPneumatic` `main`.
