export const vtopRetryMessage = 'VTOP did not finish this request. You can retry or open VTOP to continue.';

export const vtopOfficialLoginUrl = 'https://vtop.vit.ac.in/vtop/open/page';
export const vtopInteractiveSignInCode = 'VTOP_INTERACTIVE_SIGN_IN';
export const vtopPortalContinuationCode = 'VTOP_PORTAL_CONTINUATION';
export const vtopPortalContinuationMessage = 'VTOP did not finish its security check here. Continue in the official VTOP tab.';
export const vtopPasswordRequiredMessage = 'Enter your VTOP password to start a fresh sign-in.';
export const vtopCredentialsRejectedMessage = 'VTOP rejected the username or password. Check them and start a new sign-in.';
export const vtopImageRejectedMessage = 'VTOP rejected the verification code. Start a new sign-in or open the official VTOP tab.';
export const vtopVerificationMessage = 'VTOP requires Google reCAPTCHA (captchaType=2). Open the VTOP Student Portal to finish verification.';

export function vtopUserMessage(message: string): string {
  if (/recaptcha|captcha\s*type|^VTOP (?:requires sign-in in its own tab|needs you to sign in directly)/i.test(message)) {
    return vtopVerificationMessage;
  }
  if (/\b(?:locator|page|browserContext)\.\w+:\s*(?:Timeout|Target|Error)|Playwright form autofill failed/i.test(message)) {
    return 'VTOP autofill could not finish. Try again or open the Late Hour Request form in VTOP.';
  }
  return message;
}
