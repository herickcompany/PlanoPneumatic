-- Carcacas proprias: fornecedor marcado pela sincronizacao do Omie (tag "Fornecedor").
ALTER TABLE customers ADD COLUMN IF NOT EXISTS is_supplier BOOLEAN NOT NULL DEFAULT FALSE;

-- Livro de movimentos das carcacas proprias (pecas usadas recebidas de fornecedores).
-- Nunca se apaga: correcao = estorno. Saldo por (codigo, condicao) = entradas - retiradas nao estornadas.
--  entry       entrada de fornecedor (batch_id agrupa os produtos de uma mesma entrada);
--  withdrawal  retirada do banco de pecas (withdrawn_by = quem retirou).
CREATE TABLE IF NOT EXISTS own_carcass_moves (
  id SERIAL PRIMARY KEY,
  kind VARCHAR(10) NOT NULL CHECK (kind IN ('entry', 'withdrawal')),
  batch_id UUID,
  supplier_id INTEGER REFERENCES customers(id) ON DELETE SET NULL,
  supplier_name VARCHAR(180),
  supplier_document VARCHAR(20),
  document VARCHAR(120),
  product_code VARCHAR(80) NOT NULL,
  product_description VARCHAR(180),
  condition VARCHAR(12) NOT NULL CHECK (condition IN ('aproveitavel', 'refugada')),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  withdrawn_by VARCHAR(120),
  notes TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reversed_at TIMESTAMPTZ,
  reversed_by INTEGER REFERENCES users(id),
  reversal_reason VARCHAR(240),
  CHECK (kind <> 'entry' OR supplier_name IS NOT NULL),
  CHECK (kind <> 'withdrawal' OR withdrawn_by IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS own_carcass_moves_stock_idx ON own_carcass_moves(upper(product_code), condition) WHERE reversed_at IS NULL;
CREATE INDEX IF NOT EXISTS own_carcass_moves_created_idx ON own_carcass_moves(created_at DESC);
