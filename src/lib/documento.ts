// rev.52: confere os dígitos verificadores de CPF e CNPJ (aceita com ou sem pontos e traço).
// O CNPJ também aceita o formato alfanumérico novo (12 letras/números + 2 dígitos), pela regra da Receita.

function limpar(valor: string): string {
  return String(valor ?? "")
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, "");
}

export function cpfValido(valor: string): boolean {
  const d = limpar(valor);
  if (!/^\d{11}$/.test(d) || /^(\d)\1{10}$/.test(d)) return false;
  const digito = (n: number) => {
    let soma = 0;
    for (let i = 0; i < n; i++) soma += Number(d[i]) * (n + 1 - i);
    const resto = (soma * 10) % 11;
    return resto === 10 ? 0 : resto;
  };
  return digito(9) === Number(d[9]) && digito(10) === Number(d[10]);
}

export function cnpjValido(valor: string): boolean {
  const c = limpar(valor);
  if (!/^[0-9A-Z]{12}\d{2}$/.test(c) || /^(\d)\1{13}$/.test(c)) return false;
  const digito = (n: number) => {
    const pesos = n === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    let soma = 0;
    for (let i = 0; i < n; i++) soma += (c.charCodeAt(i) - 48) * pesos[i];
    const resto = soma % 11;
    return resto < 2 ? 0 : 11 - resto;
  };
  return digito(12) === Number(c[12]) && digito(13) === Number(c[13]);
}

/** CPF (11 dígitos) ou CNPJ (14). Vazio conta como válido: o campo é opcional onde o sistema permite. */
export function documentoValido(valor: string): boolean {
  const c = limpar(valor);
  if (!c) return true;
  if (c.length === 11) return cpfValido(c);
  if (c.length === 14) return cnpjValido(c);
  return false;
}

/** Mensagem para mostrar abaixo do campo, ou "" quando está tudo certo ou ainda incompleto. */
export function avisoDocumento(valor: string): string {
  const c = limpar(valor);
  if (c.length === 11) return cpfValido(c) ? "" : "CPF inválido. Confira os números.";
  if (c.length === 14) return cnpjValido(c) ? "" : "CNPJ inválido. Confira os números.";
  return "";
}
