/**
 * Newsletter e-mail rule. Owned by marketing: any address that can receive mail is welcome,
 * personal providers included.
 */
export function validateNewsletterEmail(value: string): string | null {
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
