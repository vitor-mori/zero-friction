/**
 * Checkout e-mail rule. Owned by the payments team: the invoice is sent to this address,
 * so the rules follow the tax authority's requirements.
 */
export function validateCheckoutEmail(value: string): string | null {
  const email = value.trim().toLowerCase();
  if (!email) {
    return 'O e-mail é obrigatório.';
  }
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    return 'E-mail inválido.';
  }
  if (email.length > 120) {
    return 'E-mail muito longo.';
  }
  return null;
}
