// Pagina antiga (base-troca.html) -> Carcacas proprias. Script externo porque a CSP bloqueia script inline;
// replace() evita que o "voltar" do navegador caia de novo no redirecionamento.
window.location.replace(`/carcacas-proprias.html${window.location.hash}`);
