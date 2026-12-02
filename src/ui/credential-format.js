// The send rule, stated the same way in the settings rows and the
// Connect dialogs. Scheme null means the header value IS the key — no
// "Bearer …" shown. Shared by SettingsPanel and the global
// CapabilityImportDialog (the D12 connect step renders the same line).
export function credentialSendLine(decl) {
  if (!decl) return '';
  return 'Only sent to ' + decl.origin + decl.pathPrefix + ' as ' + decl.header
    + (decl.scheme ? ': ' + decl.scheme + ' …' : '');
}

// ============================================================
//  Credential prompt copy (credentials[].prompt, C3 follow-up).
//
//  A package may ship plain-text copy for the two connection moments;
//  the Product renders it as the SERVICE PROVIDER's explanation, beside
//  the Locus-controlled facts (destination, scope, save option, the
//  confirm button). Every missing item falls back to the existing
//  label / description and a generic line — never to an empty label.
//  Pure function: strings in, strings out; nothing here is markup.
// ============================================================

export const CREDENTIAL_PROMPT_FLAVORS = Object.freeze(['firstConnect', 'credentialRejected']);

const GENERIC = Object.freeze({
  firstConnect: Object.freeze({
    title: 'Connect a credential',
    description: '',
    inputLabel: 'Token',
    helpText: 'Paste the value the service issued to you. Locus sends it only to the address shown above.',
  }),
  credentialRejected: Object.freeze({
    title: 'The service rejected the saved credential',
    description: 'The value is expired, revoked or no longer allowed. Create a new one with the service and paste it here.',
    inputLabel: 'New token',
    helpText: 'The old value was removed and will not be sent again.',
  }),
});

function text(v) {
  return typeof v === 'string' && v.trim() ? v : null;
}

// → { flavor, title, description, inputLabel, helpText, fromPackage: {title, description, inputLabel, helpText} }
//   fromPackage marks which lines came from the package (so the UI can
//   attribute them to the service provider) and which are Locus's.
export function credentialPromptCopy(decl, flavor, extra) {
  const kind = CREDENTIAL_PROMPT_FLAVORS.includes(flavor) ? flavor : 'firstConnect';
  const prompt = decl && decl.prompt && typeof decl.prompt === 'object' ? decl.prompt : null;
  const scene = prompt && prompt[kind] && typeof prompt[kind] === 'object' ? prompt[kind] : null;
  const pkg = {
    title: text(scene && scene.title),
    description: text(scene && scene.description),
    inputLabel: text(scene && scene.inputLabel),
    helpText: text(scene && scene.helpText),
  };
  const declared = text(decl && decl.description);
  const x = extra || {};
  const fallbackInputLabel = decl && decl.scheme === null ? 'Key' : GENERIC[kind].inputLabel;
  return {
    flavor: kind,
    title: pkg.title || x.title || GENERIC[kind].title,
    // firstConnect falls back to the credential's own declared
    // description (the provider's one-line explanation, as before);
    // credentialRejected falls back to Locus's generic explanation.
    description: pkg.description
      || (kind === 'firstConnect' ? (declared || '') : GENERIC[kind].description),
    inputLabel: pkg.inputLabel || fallbackInputLabel,
    helpText: pkg.helpText || GENERIC[kind].helpText,
    fromPackage: {
      title: !!pkg.title,
      description: !!pkg.description,
      inputLabel: !!pkg.inputLabel,
      helpText: !!pkg.helpText,
    },
  };
}

// ============================================================
//  Connection reason text — the stable tokens the runtime reports and
//  the connection service notes, as one user-facing line. Unknown
//  tokens get the generic "not verified yet" wording.
// ============================================================

export function connectionReasonText(reasonToken, ctx) {
  const t = String(reasonToken || '');
  const c = ctx || {};
  const http = (n) => (t === 'http-' + n ? ' (http-' + n + ')' : '');
  if (t === 'credential-rejected') return 'The service rejected the saved token' + (c.tool ? ' for ' + c.tool : '') + '. Reconnect with a new one.';
  if (t === 'forbidden' || t === 'http-403') return 'The service accepted the token but does not allow this connection for it (http-403). A token with more access may work.';
  if (t === 'timeout') return 'The service did not answer in time. Locus will try again when a task first uses it.';
  if (t === 'cors') return 'The service answered, but did not let this browser read the answer (CORS).';
  if (t === 'network' || t === 'handshake' || t === 'stream-closed-early') return 'The service could not be reached. Locus will try again when a task first uses it.';
  if (/^http-(429|5\d\d)$/.test(t)) return 'The service is temporarily unavailable' + ' (' + t + '). Locus will try again when a task first uses it.';
  if (t === 'no-endpoint') return 'This package does not declare a server address; it cannot be connected.';
  if (t === 'unsupported-protocol') return 'The service speaks an MCP protocol version this Locus does not support.';
  if (/^http-4\d\d$/.test(t)) return 'The service refused the connection' + ' (' + t + ').';
  return '';
}
