// Maquina de estados por tipo de processo (F2) e regras de encerramento.
const { capabilities, can } = require("./permissions");

const common = {
	Criado: ["Em analise", "Cancelado"],
	"Em analise": ["Aguardando documento", "Aprovado", "Cancelado"],
	"Aguardando documento": ["Em analise", "Cancelado"],
	Concluido: ["Encerrado"]
};

const transitions = Object.freeze({
	// Pedido de venda sem a etapa "Aprovado": Em analise vai direto para Em faturamento.
	// "Aprovado" fica so para os pedidos que ja estavam nessa etapa poderem seguir.
	"Pedido de venda": {
		...common,
		"Em analise": ["Aguardando documento", "Em faturamento", "Cancelado"],
		Aprovado: ["Em faturamento", "Em analise", "Cancelado"],
		"Em faturamento": ["Concluido"]
	},
	// Garantia e troca: de Procedente (codigo "Aprovado") vai direto para Concluido.
	// "Processando" fica so para os processos que ja estavam nessa etapa poderem terminar.
	"Base de troca": {
		...common,
		"Em analise": ["Aguardando documento", "Aprovado", "Improcedente", "Cancelado"],
		Aprovado: ["Concluido", "Cancelado"],
		Improcedente: ["Encerrado"],
		Processando: ["Concluido", "Cancelado"]
	},
	Garantia: {
		...common,
		"Em analise": ["Aguardando documento", "Aprovado", "Improcedente", "Cancelado"],
		Aprovado: ["Concluido", "Cancelado"],
		Improcedente: ["Encerrado"],
		Processando: ["Concluido", "Cancelado"]
	}
});

const FINAL_STATUSES = ["Encerrado", "Cancelado"];
const DECISION_STATUSES = ["Aprovado", "Improcedente", "Encerrado"];
const REASON_REQUIRED = ["Cancelado", "Improcedente"];
const CLOSING_STATUSES = ["Concluido", "Encerrado"];
const REOPEN_TARGET = "Em analise";

function nextStatuses(type, status) {
	return transitions[type]?.[status] || [];
}

function isTransitionValid(type, from, to) {
	return nextStatuses(type, from).includes(to);
}

// Transicoes que o usuario pode executar, ja filtradas por papel. Reabertura aparece como destino especial.
function allowedTransitions(user, item) {
	const result = nextStatuses(item.type, item.status).filter((status) => !DECISION_STATUSES.includes(status) || can(user, capabilities.DECIDE_CASE));
	if (FINAL_STATUSES.includes(item.status) && can(user, capabilities.REOPEN_CASE)) result.push(REOPEN_TARGET);
	return can(user, capabilities.EDIT_CASE) || can(user, capabilities.DECIDE_CASE) ? result : [];
}

/**
 * Valida a regra de negocio da transicao. Retorna uma lista de mensagens (vazia quando permitida).
 * `context` traz: attachmentCount, requireDocuments, reason, destination.
 */
function validateTransition(user, item, target, context) {
	const isReopen = FINAL_STATUSES.includes(item.status) && target === REOPEN_TARGET;
	if (isReopen) {
		if (!can(user, capabilities.REOPEN_CASE)) return { code: "FORBIDDEN", message: "Somente gerente ou administrador pode reabrir processos." };
		if (!String(context.reason || "").trim()) return { code: "REASON_REQUIRED", message: "Informe a justificativa da reabertura." };
		return null;
	}
	if (!isTransitionValid(item.type, item.status, target)) {
		return { code: "INVALID_TRANSITION", message: `Transição inválida: de "${item.status}" não é possível ir para "${target}" neste tipo de processo.` };
	}
	if (DECISION_STATUSES.includes(target) && !can(user, capabilities.DECIDE_CASE)) {
		return { code: "FORBIDDEN", message: "Somente gerente, técnico ou administrador pode registrar esta decisão." };
	}
	if (REASON_REQUIRED.includes(target) && !String(context.reason || "").trim()) {
		return { code: "REASON_REQUIRED", message: `Informe o motivo para marcar como ${target}.` };
	}
	// Garantia: laudo e destino sao opcionais para decidir (procedente ou improcedente); detalhes vao na observacao.
	if (item.type === "Base de troca" && target === "Aprovado" && (!item.exchange_reason || !item.item_condition)) {
		return { code: "FIELDS_REQUIRED", message: "Informe o motivo da troca e a condição do item antes de aprovar." };
	}
	// Para concluir/encerrar basta 1 anexo de qualquer tipo (PDF, foto, laudo ou comprovante).
	if (CLOSING_STATUSES.includes(target) && context.requireDocuments && context.attachmentCount < 1 && item.status !== "Improcedente") {
		return { code: "DOCUMENT_REQUIRED", message: "Anexe um documento (PDF, foto ou laudo) antes de concluir ou encerrar o processo." };
	}
	return null;
}

module.exports = {
	transitions,
	nextStatuses,
	isTransitionValid,
	allowedTransitions,
	validateTransition,
	FINAL_STATUSES,
	DECISION_STATUSES,
	REASON_REQUIRED,
	CLOSING_STATUSES,
	REOPEN_TARGET
};
