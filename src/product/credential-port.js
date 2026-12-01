// ============================================================
//  PRODUCT CREDENTIAL PORT (C3, docs/C3-CREDENTIALS-MCP.md §4.2)
//
//  The narrow port the runtime's NetworkRuntime consumes through the
//  tool-execution context (injected beside `authorization`):
//
//    bindings()  → [{ name, origin, pathPrefix, header, scheme, state, version }]
//                  metadata only, ONLY for capabilities whose enable
//                  RESOLVED (state 'ready' — an enable-failed capability
//                  is enabled:true with state 'error' and exposes
//                  nothing); the header keeps the declaration's spelling
//                  (the runtime compares lowercased); scheme is 'Bearer'
//                  or null; `version` is the credential service's
//                  connection counter — the runtime reports it back on a
//                  401 so a refusal of a request sent with a since-
//                  replaced value is recognized as stale.
//    value(name) → the in-memory key value; a missing value throws
//                  (the runtime maps it to network_credential_unavailable).
//
//  Pure adapter: NO Vue, NO DOM, NO store.js, no storage. The manager is
//  the page CapabilityManager; the service is the src/credentials.js
//  instance holding the values. Both methods may return Promises.
// ============================================================

//  `includeNeedsConnection` (the connection VERIFICATION only): a server
//  is verified before its state flips to connected — its capability still
//  reads needs-connection — so the verifier's port resolves the credential
//  of every ENABLED capability regardless of the MCP connection state
//  (enable-failed 'error' capabilities still expose nothing).
export function createProductCredentialPort({ manager, service, includeNeedsConnection } = {}) {
  if (!manager) {
    throw new Error('createProductCredentialPort requires a CapabilityManager');
  }
  if (!service || typeof service.valueOf !== 'function') {
    throw new Error('createProductCredentialPort requires a credential service');
  }
  const verificationPort = includeNeedsConnection === true;
  return {
    async bindings() {
      const out = [];
      for (const cap of manager.listCapabilities()) {
        // A capability whose enable FAILED is enabled:true with state
        // 'error' — it contributes nothing to task environments, so its
        // credentials must not resolve here either.
        if (!cap.enabled || cap.state === 'error') continue;
        if (!verificationPort && cap.state !== 'ready') continue;
        for (const c of (cap.credentials || [])) {
          const binding = {
            name: c.name,
            origin: c.origin,
            pathPrefix: c.pathPrefix,
            header: c.header,
            scheme: c.scheme === undefined ? null : c.scheme,
            state: c.state,
          };
          // The connection counter (a harness generation without the
          // service method reports no version — the runtime then treats
          // every refusal as current).
          if (typeof service.versionOf === 'function') binding.version = service.versionOf(c.name);
          out.push(binding);
        }
      }
      return out;
    },
    async value(name) {
      const v = service.valueOf(name);
      if (typeof v !== 'string' || !v.length) {
        // Name-only message: the VALUE never appears in any error.
        throw new Error('credential ' + String(name) + ' is not available');
      }
      return v;
    },
  };
}
