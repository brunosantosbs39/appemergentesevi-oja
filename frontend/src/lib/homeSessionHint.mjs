// This is a loading hint, not proof of login. Never read, decode, or store a token.
// Protected routes and their requests always use Clerk's actual session.
export const homeSessionHintKey = "chamaae-signed-in-hint";

export function hasHomeSessionHint(cookies, remembered) {
  return remembered === "1" || /(?:^|;\s*)__session(?:_[\w-]+)?=/.test(cookies || "");
}

export function readHomeSessionHint() {
  let cookies = "", remembered = null;
  try { cookies = document.cookie; } catch { /* Storage may be blocked. */ }
  try { remembered = window.localStorage.getItem(homeSessionHintKey); } catch { /* Optional hint only. */ }
  return hasHomeSessionHint(cookies, remembered);
}

export function rememberHomeSession(signedIn) {
  try {
    if (signedIn) window.localStorage.setItem(homeSessionHintKey, "1");
    else window.localStorage.removeItem(homeSessionHintKey);
  } catch { /* Clerk works even when this optional hint cannot be stored. */ }
}
