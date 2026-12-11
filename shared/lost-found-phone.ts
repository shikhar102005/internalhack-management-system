export const lostFoundPhoneError = 'Enter a phone number with 7 to 15 digits. You can include a country code.';

export function normalizeLostFoundPhone(input: string) {
  const value = input.trim();
  if (!/^\+?[\d ()-]+$/.test(value)) return undefined;
  const dialable = value.replace(/[ ()-]/g, '');
  return /^\+?\d{7,15}$/.test(dialable) && /[1-9]/.test(dialable) ? dialable : undefined;
}
