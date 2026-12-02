// ============================================================
//  CONNECTION ENTRIES — the UI entries generated from INSTALLED
//  capability declarations (D15 revised: GitHub ships as an
//  independent .locus package; Locus has NO built-in connection and
//  NO per-service special case).
//
//  Every connection entry — the chat ("+") menu items, the mention
//  notice button and the Settings › Connections cards — is derived
//  HERE from the installed capabilities' own declarations, located by
//  capability id + server id. Nothing installed ⇒ no entries (and no
//  GitHub anywhere); uninstalling a capability drops its entries and
//  its pending-reconnect state. Servers on the SAME origin (two
//  packages pointing at one service, or two servers inside one
//  package) are separate entries with separate connections — nothing
//  collapses them into one.
//
//  Pure projection: capabilities in, entries out. NO Vue, NO store,
//  NO storage. The harness re-validates every descriptor at
//  registerPackage; nothing here is model-controlled.
// ============================================================

// The connection flavor of one entry — the credentialRejected copy as
// soon as the service refused the value (the durable marker) or the
// server carries a refusal reason; the firstConnect copy otherwise.
// Same rule as the in-task card (store.connectionFlavorFor).
function flavorFor(serverId, mcp, ctx) {
  const name = mcp && mcp.credential ? mcp.credential : null;
  if (name && ctx.isRejected && ctx.isRejected(name)) return 'credentialRejected';
  const reason = ctx.reasonOf ? ctx.reasonOf(serverId) : null;
  if (reason === 'credential-rejected' || reason === 'forbidden') return 'credentialRejected';
  return 'firstConnect';
}

// One entry per declared MCP server that has an endpoint, across ALL
// installed capabilities (enabled or not: the connection belongs to the
// capability, and the settings card explains a disabled one). Sorted by
// capability id, then server id, so the order is stable and
// declaration-driven. Legacy entries without a url render as
// unavailable under the capability row and get no entry here.
//   ctx: { reasonOf(serverId) → token|null, isRejected(name) → bool }
export function connectionEntries(capabilities, ctx) {
  const c = ctx || {};
  const caps = Array.isArray(capabilities) ? capabilities : [];
  const entries = [];
  for (const cap of caps) {
    if (!cap || typeof cap.id !== 'string') continue;
    for (const m of (Array.isArray(cap.mcps) ? cap.mcps : [])) {
      if (!m || typeof m.url !== 'string' || !m.url) continue;
      const credentialName = typeof m.credential === 'string' ? m.credential : null;
      entries.push({
        capabilityId: cap.id,
        capabilityDisplayName: cap.displayName || cap.id,
        capabilityEnabled: cap.enabled === true,
        serverId: m.id,
        serverDisplayName: m.displayName || m.id,
        url: m.url,
        credentialName,
        credential: null, // resolved by the caller against the same projection
        state: m.state,
        flavor: flavorFor(m.id, m, c),
      });
    }
  }
  entries.sort((a, b) => (a.capabilityId < b.capabilityId ? -1 : a.capabilityId > b.capabilityId ? 1
    : a.serverId < b.serverId ? -1 : a.serverId > b.serverId ? 1 : 0));
  return entries;
}

// The connectable subset: needs-connection with an endpoint — the chat
// ("+") menu and the mention notice render THESE (a connected server
// has no connect entry; manage it in Settings › Connections).
export function connectableEntries(capabilities, ctx) {
  return connectionEntries(capabilities, ctx)
    .filter((e) => e.state === 'needs-connection' && !!e.url);
}

// The credential declaration of one entry, resolved against the same
// capabilities projection (the prompt copy rides on it).
export function credentialOf(entries, serverId, capabilities) {
  const caps = Array.isArray(capabilities) ? capabilities : [];
  const entry = (Array.isArray(entries) ? entries : []).find((e) => e.serverId === serverId);
  if (!entry || !entry.credentialName) return null;
  for (const cap of caps) {
    const decl = (cap.credentials || []).find((x) => x && x.name === entry.credentialName);
    if (decl) return decl;
  }
  return null;
}
