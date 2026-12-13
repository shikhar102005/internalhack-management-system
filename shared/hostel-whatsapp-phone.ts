export const hostelWhatsAppPhonePattern = /^\+?[1-9]\d{7,14}$/;

export function normalizeHostelWhatsAppPhone(phone: string): string {
  const input = phone.trim();
  if (!/^\+?[\d() .-]+$/.test(input)) return input;
  const digits = input.replace(/\D/g, '');
  if (input.startsWith('+')) return '+' + digits;
  if (digits.startsWith('00')) return '+' + digits.slice(2);
  if (/^0[6-9]\d{9}$/.test(digits)) return '+91' + digits.slice(1);
  if (/^[6-9]\d{9}$/.test(digits)) return '+91' + digits;
  if (/^91[6-9]\d{9}$/.test(digits)) return '+' + digits;
  return input;
}
