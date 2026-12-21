-- Carcacas proprias: fornecedor marcado pela sincronizacao do Omie (tag "Fornecedor").
ALTER TABLE customers ADD COLUMN IF NOT EXISTS is_supplier BOOLEAN NOT NULL DEFAULT FALSE;
