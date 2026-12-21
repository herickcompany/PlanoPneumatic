// Fonte unica de tipos, status, rotulos e papeis. O frontend consome estes valores por GET /api/meta.
const CASE_TYPES = Object.freeze(["Pedido de venda", "Base de troca", "Garantia"]);
const CASE_PREFIX = Object.freeze({ "Pedido de venda": "PV", "Base de troca": "TRO", Garantia: "GAR" });

// Os codigos de status sao os valores gravados no banco (estaveis, sem acento); os rotulos sao exibidos nas telas.
const STATUS_LABELS = Object.freeze({
	Criado: "Criado",
	"Em analise": "Em análise",
	"Aguardando documento": "Aguardando documento",
	Aprovado: "Aprovado",
	Improcedente: "Improcedente",
	"Em faturamento": "Em faturamento",
	Processando: "Processando",
	Concluido: "Concluído",
	Encerrado: "Encerrado",
	Cancelado: "Cancelado"
});
const STATUSES = Object.freeze(Object.keys(STATUS_LABELS));
// Rotulo por tipo: no pedido, "Em analise" aparece como "Em separação"; na garantia e na troca, "Aprovado" aparece como "Procedente" (os codigos gravados continuam os mesmos).
const STATUS_LABELS_BY_TYPE = Object.freeze({
	"Pedido de venda": Object.freeze({ "Em analise": "Em separação" }),
	Garantia: Object.freeze({ Aprovado: "Procedente" }),
	"Base de troca": Object.freeze({ Aprovado: "Procedente" })
});
const statusLabel = (code, type) => STATUS_LABELS_BY_TYPE[type]?.[code] || STATUS_LABELS[code] || code;
const FINISHED_STATUSES = Object.freeze(["Concluido", "Encerrado", "Cancelado"]);
const DONE_STATUSES = Object.freeze(["Aprovado", "Concluido", "Encerrado"]);
const PAUSING_STATUS = "Aguardando documento";

const roles = Object.freeze({
	ADMIN: "admin",
	MANAGER: "manager",
	SUPERVISOR: "supervisor",
	OPERATOR: "operator",
	TECHNICIAN: "technician",
	LOGISTICS: "logistics",
	AUDITOR: "auditor"
});
const ROLE_LABELS = Object.freeze({
	admin: "Administrador",
	manager: "Gerente",
	supervisor: "Supervisor",
	operator: "Operador",
	technician: "Técnico",
	logistics: "Logística",
	auditor: "Auditor"
});

const ATTACHMENT_KINDS = Object.freeze(["foto", "laudo", "comprovante", "documento"]);
const WARRANTY_DESTINATIONS = Object.freeze({ reposicao: "Reposição", devolucao: "Devolução", troca: "Troca", arquivo: "Arquivo" });
const LOGISTICS_STATUSES = Object.freeze(["Aguardando coleta", "Em transporte", "Recebido na fábrica", "Devolvido ao cliente"]);
const EXCHANGE_REASONS = Object.freeze(["Defeito de fabricação", "Erro de pedido", "Dano no transporte", "Divergência de entrega"]);
const ITEM_CONDITIONS = Object.freeze(["Perfeito estado", "Dano leve", "Dano moderado", "Dano grave"]);
const RISK_LEVELS = Object.freeze(["Normal", "Atenção", "Alto"]);

// Checklist de um item so, igual para todos os tipos: fica marcado sozinho quando o processo tem
// ao menos 1 anexo (PDF, foto, laudo ou comprovante) e trava a conclusao enquanto nao tiver.
const DOCUMENT_CHECK_LABEL = "Anexar documento (PDF, foto ou laudo)";

module.exports = {
	CASE_TYPES,
	CASE_PREFIX,
	STATUS_LABELS,
	STATUS_LABELS_BY_TYPE,
	statusLabel,
	STATUSES,
	FINISHED_STATUSES,
	DONE_STATUSES,
	PAUSING_STATUS,
	roles,
	ROLE_LABELS,
	ATTACHMENT_KINDS,
	WARRANTY_DESTINATIONS,
	LOGISTICS_STATUSES,
	EXCHANGE_REASONS,
	ITEM_CONDITIONS,
	RISK_LEVELS,
	DOCUMENT_CHECK_LABEL
};
