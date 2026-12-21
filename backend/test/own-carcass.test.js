// Carcacas proprias: entrada de fornecedor, banco de pecas (saldo por codigo + condicao), retiradas e estornos.
const assert = require("node:assert/strict");
const { before, after, beforeEach, test } = require("node:test");
const { ZodError } = require("zod");
const h = require("./helpers");
const own = require("../services/ownCarcass");

before(h.setup);
after(h.teardown);
beforeEach(async () => {
	await h.resetDatabase();
	await h.database.query("TRUNCATE own_carcass_moves RESTART IDENTITY CASCADE");
});

const isBadRequest = (error) => error instanceof ZodError || error.status === 400;
const isInsufficient = (error) => error.status === 409 && error.code === "INSUFFICIENT_STOCK";
const balance = async (productCode, condition) =>
	(await own.stock()).find((row) => row.productCode === productCode && row.condition === condition)?.quantity || 0;

async function seedEntry(user, items = [{ productCode: "CP-10", condition: "aproveitavel", quantity: 5 }]) {
	return own.createEntry(user, { supplierName: "Fornecedor Manual", items });
}

test("entrada com 2 itens gera 2 movimentos no mesmo lote e aparece no saldo", async () => {
	const user = await h.createUser("manager");
	const result = await seedEntry(user, [
		{ productCode: "CP-10", productDescription: "Compressor 10", condition: "aproveitavel", quantity: 5 },
		{ productCode: "CP-10", condition: "refugada", quantity: 1 }
	]);
	assert.ok(result.batchId);
	assert.equal(result.moves.length, 2);
	assert.ok(result.moves.every((move) => move.batchId === result.batchId && move.kind === "entry"));
	const stock = await own.stock();
	assert.equal(stock.find((row) => row.productCode === "CP-10" && row.condition === "aproveitavel").quantity, 5);
	assert.equal(stock.find((row) => row.productCode === "CP-10" && row.condition === "refugada").quantity, 1);
	const { rows } = await h.database.query("SELECT action FROM audit_log WHERE action = 'Entrada de carcaças próprias'");
	assert.equal(rows.length, 1);
});

test("retirada abate o saldo; retirada maior que o saldo e recusada; quem retirou e obrigatorio", async () => {
	const user = await h.createUser("manager");
	await seedEntry(user);
	const move = await own.withdraw(user, { productCode: "CP-10", condition: "aproveitavel", quantity: 3, withdrawnBy: "Joao" });
	assert.equal(move.kind, "withdrawal");
	assert.equal(move.withdrawnBy, "Joao");
	assert.equal(await balance("CP-10", "aproveitavel"), 2);
	await assert.rejects(own.withdraw(user, { productCode: "CP-10", condition: "aproveitavel", quantity: 3, withdrawnBy: "Joao" }), isInsufficient);
	await assert.rejects(own.withdraw(user, { productCode: "CP-10", condition: "aproveitavel", quantity: 1, withdrawnBy: "  " }), isBadRequest);
	assert.equal(await balance("CP-10", "aproveitavel"), 2);
});

test("codigo com caixa e espacos diferentes cai na mesma linha do saldo", async () => {
	const user = await h.createUser("manager");
	await seedEntry(user, [{ productCode: " cp-10 ", condition: "aproveitavel", quantity: 2 }]);
	await seedEntry(user, [{ productCode: "CP-10", condition: "aproveitavel", quantity: 3 }]);
	const rows = (await own.stock()).filter((row) => row.condition === "aproveitavel");
	assert.equal(rows.length, 1);
	assert.equal(rows[0].productCode, "CP-10");
	assert.equal(rows[0].quantity, 5);
	await own.withdraw(user, { productCode: "cp-10", condition: "aproveitavel", quantity: 1, withdrawnBy: "Ana" });
	assert.equal(await balance("CP-10", "aproveitavel"), 4);
});

test("duas retiradas simultaneas nao deixam o saldo negativo", async () => {
	const user = await h.createUser("manager");
	await seedEntry(user, [{ productCode: "CP-10", condition: "aproveitavel", quantity: 3 }]);
	const results = await Promise.allSettled([
		own.withdraw(user, { productCode: "CP-10", condition: "aproveitavel", quantity: 2, withdrawnBy: "A" }),
		own.withdraw(user, { productCode: "CP-10", condition: "aproveitavel", quantity: 2, withdrawnBy: "B" })
	]);
	assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
	const rejected = results.filter((result) => result.status === "rejected");
	assert.equal(rejected.length, 1);
	assert.ok(isInsufficient(rejected[0].reason));
	assert.equal(await balance("CP-10", "aproveitavel"), 1);
});

test("estorno: entrada ja retirada e recusada; estorno de retirada devolve o saldo", async () => {
	const user = await h.createUser("manager");
	const { moves } = await seedEntry(user, [{ productCode: "CP-10", condition: "aproveitavel", quantity: 5 }]);
	const withdrawal = await own.withdraw(user, { productCode: "CP-10", condition: "aproveitavel", quantity: 3, withdrawnBy: "Joao" });
	await assert.rejects(own.reverseMove(user, moves[0].id, "Lancado errado"), isInsufficient);
	await assert.rejects(own.reverseMove(user, withdrawal.id, ""), isBadRequest);
	const reversed = await own.reverseMove(user, withdrawal.id, "Retirada errada");
	assert.ok(reversed.reversedAt);
	assert.equal(reversed.reversalReason, "Retirada errada");
	assert.equal(await balance("CP-10", "aproveitavel"), 5);
	await assert.rejects(own.reverseMove(user, withdrawal.id, "De novo"), (error) => error.status === 404);
	await own.reverseMove(user, moves[0].id, "Agora pode");
	assert.equal(await balance("CP-10", "aproveitavel"), 0);
	assert.equal((await own.stock()).length, 0, "so saldo > 0");
});

test("fornecedor do cadastro preenche nome e CPF/CNPJ; documento invalido digitado e recusado", async () => {
	const user = await h.createUser("manager");
	const { rows } = await h.database.query(
		"INSERT INTO customers (name, document, is_supplier) VALUES ('Sucatas Gama Ltda', '11222333000181', TRUE) RETURNING id"
	);
	const { moves } = await own.createEntry(user, {
		supplierId: rows[0].id,
		supplierName: "Ignorado",
		supplierDocument: "52998224725",
		items: [{ productCode: "CP-20", condition: "aproveitavel", quantity: 1 }]
	});
	assert.equal(moves[0].supplierId, rows[0].id);
	assert.equal(moves[0].supplierName, "Sucatas Gama Ltda");
	assert.equal(moves[0].supplierDocument, "11222333000181");

	await assert.rejects(
		own.createEntry(user, { supplierName: "Manual", supplierDocument: "123", items: [{ productCode: "CP-20", condition: "aproveitavel", quantity: 1 }] }),
		(error) => error instanceof ZodError && error.issues.some((issue) => issue.path[0] === "supplierDocument")
	);
	// supplierId "" (formulario sem fornecedor do cadastro) vale como ausente.
	const blank = await own.createEntry(user, {
		supplierId: "",
		supplierName: "Manual",
		items: [{ productCode: "CP-20", condition: "aproveitavel", quantity: 1 }]
	});
	assert.equal(blank.moves[0].supplierId, null);
	const manual = await own.createEntry(user, {
		supplierName: "Manual",
		supplierDocument: "529.982.247-25",
		items: [{ productCode: "CP-20", condition: "aproveitavel", quantity: 1 }]
	});
	assert.equal(manual.moves[0].supplierDocument, "52998224725");
	await assert.rejects(own.createEntry(user, { supplierId: 99999, items: [{ productCode: "CP-20", condition: "aproveitavel", quantity: 1 }] }), isBadRequest);
});

test("listMoves filtra por tipo, mais recentes primeiro, com quem lancou", async () => {
	const user = await h.createUser("manager", { name: "Gerente Lima" });
	await seedEntry(user, [{ productCode: "CP-10", condition: "aproveitavel", quantity: 5 }]);
	const first = await own.withdraw(user, { productCode: "CP-10", condition: "aproveitavel", quantity: 1, withdrawnBy: "Primeiro" });
	const second = await own.withdraw(user, { productCode: "CP-10", condition: "aproveitavel", quantity: 1, withdrawnBy: "Segundo" });
	const { moves, total } = await own.listMoves({ kind: "withdrawal" });
	assert.equal(total, 2);
	assert.deepEqual(
		moves.map((move) => move.id),
		[second.id, first.id]
	);
	assert.ok(moves.every((move) => move.kind === "withdrawal" && move.createdByName === "Gerente Lima"));
	assert.equal((await own.listMoves({})).total, 3);
	assert.equal((await own.listMoves({ q: "Segundo" })).total, 1);
});

test("stock com q filtra por codigo ou descricao em qualquer movimento", async () => {
	const user = await h.createUser("manager");
	await seedEntry(user, [{ productCode: "CP-10", productDescription: "Compressor azul", condition: "aproveitavel", quantity: 2 }]);
	await seedEntry(user, [{ productCode: "XY-1", condition: "aproveitavel", quantity: 1 }]);
	assert.deepEqual(
		(await own.stock({ q: "azul" })).map((row) => row.productCode),
		["CP-10"]
	);
	assert.deepEqual(
		(await own.stock({ q: "xy-" })).map((row) => row.productCode),
		["XY-1"]
	);
});

// --- HTTP ---
const item = { productCode: "CP-10", condition: "aproveitavel", quantity: 5 };

test("HTTP: operador lanca entrada e retira (201); leitura de saldo e movimentos", async () => {
	const operator = await h.createUser("operator");
	const created = await h.api("POST", "/api/own-carcass/entries", { token: operator.token, body: { supplierName: "Forn", items: [item] } });
	assert.equal(created.status, 201);
	assert.ok(created.body.batchId);
	assert.equal(created.body.moves.length, 1);
	const withdrawn = await h.api("POST", "/api/own-carcass/withdrawals", {
		token: operator.token,
		body: { productCode: "cp-10", condition: "aproveitavel", quantity: 2, withdrawnBy: "Joao" }
	});
	assert.equal(withdrawn.status, 201);
	assert.equal(withdrawn.body.move.kind, "withdrawal");
	const tooMany = await h.api("POST", "/api/own-carcass/withdrawals", {
		token: operator.token,
		body: { productCode: "CP-10", condition: "aproveitavel", quantity: 9, withdrawnBy: "Joao" }
	});
	assert.equal(tooMany.status, 409);
	const stock = await h.api("GET", "/api/own-carcass/stock?q=cp", { token: operator.token });
	assert.equal(stock.status, 200);
	assert.equal(stock.body.stock[0].quantity, 3);
	const moves = await h.api("GET", "/api/own-carcass/moves?kind=withdrawal&page=1", { token: operator.token });
	assert.equal(moves.status, 200);
	assert.equal(moves.body.total, 1);
});

test("HTTP: validacao de entrada, filtros e estorno (motivo)", async () => {
	const manager = await h.createUser("manager");
	const bad = await h.api("POST", "/api/own-carcass/entries", {
		token: manager.token,
		body: { supplierName: "Forn", supplierDocument: "123", items: [item] }
	});
	assert.equal(bad.status, 400);
	assert.ok(bad.body.errors.some((error) => JSON.stringify(error).includes("supplierDocument")));
	for (const query of ["from=21/12/2026", "to=ontem", "page=0", "kind=other"])
		assert.equal((await h.api("GET", `/api/own-carcass/moves?${query}`, { token: manager.token })).status, 400, query);
	const impossible = await h.api("GET", "/api/own-carcass/moves?from=2026-02-31", { token: manager.token });
	assert.equal(impossible.status, 400, "data impossivel e recusada (nao vira 500)");
	assert.ok(JSON.stringify(impossible.body).includes("Data inválida"));
	assert.equal((await h.api("GET", "/api/own-carcass/moves?from=2026-01-01&to=2026-12-31", { token: manager.token })).status, 200);
	const created = await h.api("POST", "/api/own-carcass/entries", { token: manager.token, body: { supplierName: "Forn", items: [item] } });
	const id = created.body.moves[0].id;
	assert.equal((await h.api("POST", `/api/own-carcass/moves/${id}/reverse`, { token: manager.token, body: { reason: "x" } })).status, 400);
});

test("HTTP: perfil sem carcass.manage -> 403; estorno so gerente (operador 403, gerente 200)", async () => {
	const auditor = await h.createUser("auditor");
	const operator = await h.createUser("operator");
	const manager = await h.createUser("manager");
	assert.equal((await h.api("GET", "/api/own-carcass/stock", { token: auditor.token })).status, 200);
	assert.equal((await h.api("POST", "/api/own-carcass/entries", { token: auditor.token, body: { supplierName: "F", items: [item] } })).status, 403);
	assert.equal((await h.api("POST", "/api/own-carcass/withdrawals", { token: auditor.token, body: { ...item, withdrawnBy: "A" } })).status, 403);
	const created = await h.api("POST", "/api/own-carcass/entries", { token: operator.token, body: { supplierName: "F", items: [item] } });
	const id = created.body.moves[0].id;
	assert.equal((await h.api("POST", `/api/own-carcass/moves/${id}/reverse`, { token: operator.token, body: { reason: "Lancado errado" } })).status, 403);
	const reversed = await h.api("POST", `/api/own-carcass/moves/${id}/reverse`, { token: manager.token, body: { reason: "Lancado errado" } });
	assert.equal(reversed.status, 200);
	assert.ok(reversed.body.move.reversedAt);
});

test("HTTP: GET /api/customers?supplier=true so traz fornecedores", async () => {
	const operator = await h.createUser("operator");
	await h.database.query(
		"INSERT INTO customers (name, document, is_supplier) VALUES ('Fornecedor Gama', '11222333000181', TRUE), ('Cliente Comum', '52998224725', FALSE)"
	);
	const only = await h.api("GET", "/api/customers?supplier=true", { token: operator.token });
	assert.deepEqual(
		only.body.customers.map((customer) => customer.name),
		["Fornecedor Gama"]
	);
	const rest = await h.api("GET", "/api/customers?supplier=false", { token: operator.token });
	assert.deepEqual(
		rest.body.customers.map((customer) => customer.name),
		["Cliente Comum"]
	);
	assert.equal((await h.api("GET", "/api/customers", { token: operator.token })).body.customers.length, 2);
});
