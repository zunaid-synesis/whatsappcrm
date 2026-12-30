/** Whether this browser can use passkeys at all. */
export function passkeysSupported(): boolean {
  return typeof window !== "undefined" && typeof window.PublicKeyCredential === "function" && !!navigator.credentials;
}

/**
 * A readable message for a passkey failure, or null when it's worth
 * trying the next passkey (this device simply doesn't hold that one).
 */
export function passkeyErrorMessage(err: { name?: string; message?: string; code?: string } | null, t: (k: string) => string): string | null {
  if (!err) return null;
  const text = `${err.name ?? ""} ${err.code ?? ""} ${err.message ?? ""}`.toLowerCase();
  if (/notallowed|abort|cancel/.test(text)) return t("passkeyCancelled");
  if (/disabled|not enabled|webauthn.*(off|unavailable)/.test(text)) return t("passkeyOff");
  if (/invalidstate|already registered|excludecredentials/.test(text)) return t("passkeyExists");
  return null;
}
