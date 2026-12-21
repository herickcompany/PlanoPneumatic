// Carcacas proprias: pecas usadas que a empresa recebe de fornecedores e guarda num banco de pecas.
// Livro de movimentos (own_carcass_moves) -> saldo por (codigo da peca, condicao).
// Regras:
//  - entrada de fornecedor: um lote (batch_id) com um ou mais produtos;
//  - retirada: tira do banco registrando quem retirou; nunca deixa o saldo negativo;
//  - estorno anula um movimento (nada e apagado); estornar uma entrada ja retirada e recusado
//    se o saldo ficaria negativo.
// Concorrencia: retirada e estorno serializam por (codigo, condicao) com advisory lock da transacao,
// assim duas retiradas simultaneas nao enxergam o mesmo saldo.
const crypto = require("node:crypto");
const { z } = require("zod");
const { database, withTransaction } = require("../db");
const { AppError } = require("../middleware/errors");
const { audit, AUDIT_ACTIONS } = require("./audit");
const { likeTerm } = require("./caseFilters");
const { isValidDocument, onlyDigits } = require("../validators/document");

const CONDITIONS = ["aproveitavel", "refugada"];

const optionalText = (max) =>
	z
		.string()
		.trim()
		.max(max)
		.optional()
		.nullable()
		.transform((value) => value || undefined);
const productCode = z
	.string({ error: "Informe o codigo da peca." })
	.trim()
	.min(1, "Informe o codigo da peca.")
	.max(80)
	.transform((value) => value.toUpperCase());
const condition = z.enum(CONDITIONS, { error: "Informe a condicao (aproveitavel ou refugada)." });
const quantity = z.coerce.number().int("Use quantidade inteira.").min(1, "A quantidade deve ser maior que zero.").max(100000);

const entrySchema = z
	.object({
		supplierId: z.preprocess((value) => (value === "" ? null : value), z.coerce.number().int().positive().nullish()),
		supplierName: optionalText(180),
		supplierDocument: optionalText(20),
		document: optionalText(120),
		notes: optionalText(1000),
		items: z
			.array(z.object({ productCode, productDescription: optionalText(180), condition, quantity }))
			.min(1, "Inclua ao menos uma peca.")
			.max(200)
	})
	.superRefine((data, context) => {
		if (data.supplierId) return;
		if (!data.supplierName) context.addIssue({ code: "custom", message: "Informe o fornecedor.", path: ["supplierName"] });
		if (data.supplierDocument && !isValidDocument(data.supplierDocument))
			context.addIssue({ code: "custom", message: "CPF/CNPJ invalido.", path: ["supplierDocument"] });
	});

const withdrawalSchema = z.object({
	productCode,
	condition,
	quantity,
	withdrawnBy: z.string({ error: "Informe quem retirou." }).trim().min(1, "Informe quem retirou.").max(120),
	notes: optionalText(1000)
});

const MOVE_FIELDS = `m.id, m.kind, m.batch_id::text AS "batchId", m.supplier_id AS "supplierId", m.supplier_name AS "supplierName",
	m.supplier_document AS "supplierDocument", m.document, m.product_code AS "productCode", m.product_description AS "productDescription",
	m.condition, m.quantity, m.withdrawn_by AS "withdrawnBy", m.notes, u.name AS "createdByName", m.created_at AS "createdAt",
	m.reversed_at AS "reversedAt", m.reversal_reason AS "reversalReason"`;
const MOVE_FROM = "own_carcass_moves m LEFT JOIN users u ON u.id = m.created_by";

async function getMoves(ids, executor = database) {
	const { rows } = await executor.query(`SELECT ${MOVE_FIELDS} FROM ${MOVE_FROM} WHERE m.id = ANY($1::int[]) ORDER BY m.id`, [ids]);
	return rows;
}

// Serializa retiradas/estornos da mesma linha do saldo ate o fim da transacao.
const lockLine = (client, code, cond) => client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`own-carcass:${code}:${cond}`]);

async function lineBalance(client, code, cond) {
	const { rows } = await client.query(
		`SELECT COALESCE(SUM(CASE WHEN kind = 'entry' THEN quantity ELSE -quantity END), 0)::int AS balance
		 FROM own_carcass_moves WHERE upper(product_code) = $1 AND condition = $2 AND reversed_at IS NULL`,
		[code, cond]
	);
	return rows[0].balance;
}

const insufficient = (available) =>
	new AppError(409, `Saldo insuficiente: ha ${available} peca(s) disponivel(is) nessa condicao.`, "INSUFFICIENT_STOCK", { available });

async function createEntry(user, body) {
	const data = entrySchema.parse(body);
	let supplier = { id: null, name: data.supplierName, document: data.supplierDocument ? onlyDigits(data.supplierDocument) : null };
	if (data.supplierId) {
		const { rows } = await database.query("SELECT id, name, document FROM customers WHERE id = $1", [data.supplierId]);
		if (!rows[0]) throw new AppError(400, "Fornecedor nao encontrado.", "VALIDATION_ERROR");
		supplier = { id: rows[0].id, name: rows[0].name, document: rows[0].document ? onlyDigits(rows[0].document) : null };
	}
	const codes = [...new Set(data.items.map((item) => item.productCode))];
	const { rows: products } = await database.query("SELECT upper(code) AS code, description FROM products WHERE upper(code) = ANY($1::text[])", [codes]);
	const descriptions = new Map(products.map((row) => [row.code, row.description]));
	const batchId = crypto.randomUUID();
	const ids = await withTransaction(async (client) => {
		const created = [];
		for (const item of data.items) {
			const { rows } = await client.query(
				`INSERT INTO own_carcass_moves (kind, batch_id, supplier_id, supplier_name, supplier_document, document, product_code, product_description, condition, quantity, notes, created_by)
				 VALUES ('entry', $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
				[
					batchId,
					supplier.id,
					supplier.name,
					supplier.document,
					data.document || null,
					item.productCode,
					item.productDescription || descriptions.get(item.productCode) || null,
					item.condition,
					item.quantity,
					data.notes || null,
					user.id
				]
			);
			created.push(rows[0].id);
		}
		await audit(AUDIT_ACTIONS.OWN_CARCASS_ENTRY, {
			actorId: user.id,
			entityType: "own_carcass",
			entityId: batchId,
			details: {
				supplier: supplier.name,
				document: data.document || null,
				items: data.items.map((item) => ({ productCode: item.productCode, condition: item.condition, quantity: item.quantity }))
			},
			executor: client
		});
		return created;
	});
	return { batchId, moves: await getMoves(ids) };
}

async function withdraw(user, body) {
	const data = withdrawalSchema.parse(body);
	const id = await withTransaction(async (client) => {
		await lockLine(client, data.productCode, data.condition);
		const available = await lineBalance(client, data.productCode, data.condition);
		if (available < data.quantity) throw insufficient(available);
		const { rows: last } = await client.query(
			`SELECT product_description FROM own_carcass_moves WHERE upper(product_code) = $1 AND product_description IS NOT NULL ORDER BY id DESC LIMIT 1`,
			[data.productCode]
		);
		const { rows } = await client.query(
			`INSERT INTO own_carcass_moves (kind, product_code, product_description, condition, quantity, withdrawn_by, notes, created_by)
			 VALUES ('withdrawal', $1, $2, $3, $4, $5, $6, $7) RETURNING id`,
			[data.productCode, last[0]?.product_description || null, data.condition, data.quantity, data.withdrawnBy, data.notes || null, user.id]
		);
		await audit(AUDIT_ACTIONS.OWN_CARCASS_WITHDRAWAL, {
			actorId: user.id,
			entityType: "own_carcass",
			entityId: rows[0].id,
			details: { productCode: data.productCode, condition: data.condition, quantity: data.quantity, withdrawnBy: data.withdrawnBy },
			executor: client
		});
		return rows[0].id;
	});
	return (await getMoves([id]))[0];
}

async function reverseMove(user, id, reason) {
	const text = String(reason || "").trim();
	if (text.length < 3) throw new AppError(400, "Informe o motivo do estorno.", "VALIDATION_ERROR");
	const moveId = Number(id);
	if (!Number.isInteger(moveId) || moveId <= 0) throw new AppError(404, "Movimento nao encontrado ou ja estornado.", "NOT_FOUND");
	await withTransaction(async (client) => {
		const { rows: found } = await client.query("SELECT product_code, condition FROM own_carcass_moves WHERE id = $1", [moveId]);
		if (!found[0]) throw new AppError(404, "Movimento nao encontrado ou ja estornado.", "NOT_FOUND");
		const code = found[0].product_code.toUpperCase();
		await lockLine(client, code, found[0].condition);
		const { rows } = await client.query("SELECT kind, quantity, reversed_at FROM own_carcass_moves WHERE id = $1 FOR UPDATE", [moveId]);
		const move = rows[0];
		if (!move || move.reversed_at) throw new AppError(404, "Movimento nao encontrado ou ja estornado.", "NOT_FOUND");
		if (move.kind === "entry") {
			const available = await lineBalance(client, code, found[0].condition);
			if (available < move.quantity) throw insufficient(available);
		}
		await client.query("UPDATE own_carcass_moves SET reversed_at = NOW(), reversed_by = $2, reversal_reason = $3 WHERE id = $1", [
			moveId,
			user.id,
			text.slice(0, 240)
		]);
		await audit(AUDIT_ACTIONS.OWN_CARCASS_REVERSED, {
			actorId: user.id,
			entityType: "own_carcass",
			entityId: moveId,
			details: { kind: move.kind, productCode: code, condition: found[0].condition, quantity: move.quantity, reason: text },
			executor: client
		});
	});
	return (await getMoves([moveId]))[0];
}

/** Banco de pecas: saldo por (codigo, condicao), so linhas com saldo > 0. Filtro q: codigo ou descricao. */
async function stock({ q } = {}) {
	const values = [];
	let having = "";
	if (q && String(q).trim()) {
		values.push(likeTerm(q));
		having = "AND (upper(product_code) ILIKE $1 OR bool_or(product_description ILIKE $1))";
	}
	const { rows } = await database.query(
		`SELECT upper(product_code) AS "productCode",
			(ARRAY_AGG(product_description ORDER BY id DESC) FILTER (WHERE product_description IS NOT NULL))[1] AS "productDescription",
			condition, SUM(CASE WHEN kind = 'entry' THEN quantity ELSE -quantity END)::int AS quantity
		 FROM own_carcass_moves WHERE reversed_at IS NULL
		 GROUP BY upper(product_code), condition
		 HAVING SUM(CASE WHEN kind = 'entry' THEN quantity ELSE -quantity END) > 0 ${having}
		 ORDER BY upper(product_code), condition`,
		values
	);
	return rows;
}

/** Relatorio de movimentacao. Datas (from/to, YYYY-MM-DD) no fuso de Sao Paulo. */
async function listMoves({ kind, from, to, productCode, supplier, q, page = 1, pageSize = 50 } = {}) {
	const values = [];
	const clauses = ["TRUE"];
	const add = (sql, value) => {
		values.push(value);
		clauses.push(sql.replaceAll("$V", `$${values.length}`));
	};
	const localDate = "(m.created_at AT TIME ZONE 'America/Sao_Paulo')::date";
	if (kind) add("m.kind = $V", kind);
	if (from) add(`${localDate} >= $V::date`, from);
	if (to) add(`${localDate} <= $V::date`, to);
	if (productCode) add("upper(m.product_code) = $V", String(productCode).trim().toUpperCase());
	if (supplier) {
		// Nome do fornecedor ou parte do CPF/CNPJ (com ou sem pontuacao).
		const digits = onlyDigits(supplier);
		values.push(likeTerm(supplier), digits.length >= 3 ? `%${digits}%` : null);
		clauses.push(`(m.supplier_name ILIKE $${values.length - 1} OR ($${values.length}::text IS NOT NULL AND m.supplier_document LIKE $${values.length}))`);
	}
	if (q)
		add(
			"(m.product_code ILIKE $V OR m.product_description ILIKE $V OR m.supplier_name ILIKE $V OR m.document ILIKE $V OR m.withdrawn_by ILIKE $V)",
			likeTerm(q)
		);
	const where = clauses.join(" AND ");
	const size = Math.min(Math.max(Number(pageSize) || 50, 1), 500);
	const offset = (Math.max(Number(page) || 1, 1) - 1) * size;
	const [{ rows: total }, { rows }] = await Promise.all([
		database.query(`SELECT COUNT(*)::int AS total FROM own_carcass_moves m WHERE ${where}`, values),
		database.query(`SELECT ${MOVE_FIELDS} FROM ${MOVE_FROM} WHERE ${where} ORDER BY m.created_at DESC, m.id DESC LIMIT ${size} OFFSET ${offset}`, values)
	]);
	return { moves: rows, total: total[0].total };
}

module.exports = { createEntry, withdraw, reverseMove, stock, listMoves, CONDITIONS };
