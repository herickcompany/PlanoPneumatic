// Carcacas proprias (aba do mesmo nome): entrada de fornecedor, banco de pecas, retiradas e relatorio.
const express = require("express");
const { z } = require("zod");
const { capabilities, can } = require("../domain/permissions");
const { requireAuth, requireCapability } = require("../middleware/auth");
const { wrap, forbidden } = require("../middleware/errors");
const ownCarcass = require("../services/ownCarcass");

const router = express.Router();
router.use(requireAuth);
// Leitura: mesma regra do controle de carcacas (quem opera processos ou audita).
router.use((request, response, next) =>
	can(request.user, capabilities.CREATE_CASE) || can(request.user, capabilities.VIEW_ALL_CASES) ? next() : next(forbidden())
);

const id = z.coerce.number().int().positive();
const day = z
	.string()
	.regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida (use AAAA-MM-DD).")
	// Recusa datas impossiveis (ex.: 2026-02-31), que o Date normalizaria para outro dia.
	.refine((value) => {
		const date = new Date(`${value}T00:00:00Z`);
		return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
	}, "Data inválida");

router.get(
	"/stock",
	wrap(async (request, response) => {
		const query = z.object({ q: z.string().trim().max(120).optional() }).parse(request.query);
		return response.json({ stock: await ownCarcass.stock({ q: query.q }) });
	})
);

router.get(
	"/moves",
	wrap(async (request, response) => {
		const query = z
			.object({
				kind: z.enum(["entry", "withdrawal"]).optional(),
				from: day.optional(),
				to: day.optional(),
				productCode: z.string().trim().max(80).optional(),
				supplier: z.string().trim().max(120).optional(),
				q: z.string().trim().max(120).optional(),
				page: z.coerce.number().int().min(1).max(100000).default(1)
			})
			.parse(request.query);
		return response.json(await ownCarcass.listMoves(query));
	})
);

router.post(
	"/entries",
	requireCapability(capabilities.MANAGE_CARCASS),
	wrap(async (request, response) => response.status(201).json(await ownCarcass.createEntry(request.user, request.body)))
);

router.post(
	"/withdrawals",
	requireCapability(capabilities.MANAGE_CARCASS),
	wrap(async (request, response) => response.status(201).json({ move: await ownCarcass.withdraw(request.user, request.body) }))
);

router.post(
	"/moves/:id/reverse",
	requireCapability(capabilities.REVERSE_CARCASS),
	wrap(async (request, response) => {
		const { reason } = z.object({ reason: z.string().trim().min(3, "Informe o motivo do estorno.").max(240) }).parse(request.body || {});
		return response.json({ move: await ownCarcass.reverseMove(request.user, id.parse(request.params.id), reason) });
	})
);

module.exports = { router };
