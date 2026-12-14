// ============================================================
//  PRESENTATION STORE (Vue) — Product composition layer
//
//  The store is the presentation consumer of the AgentSession event
//  stream. It owns UI state ONLY: conversations/timelines (a pure
//  projection via LocusProjector), settings surface, workspace display
//  state, panels and busy flags.
//
//  It does NOT own: the agent loop, provider history, provider
//  serialization, tool execution semantics, cancellation correctness,
//  session generation or workspace authority — all of that stays in
//  the injected runtime (AgentSession and friends). The timeline is
//  never serialized back into provider history.
//
//  M1a (repository split): the TASK lifecycle (admission, task
//  controller, prepare→run→settle ordering, pre-run cancellation,
//  storage-mutation quiesce) lives in the Harness (task-runner port);
//  protocol-replay session preparation and the durable persistence
//  context live in the Harness (provider-session port). This store
//  provides the PRODUCT side: conversation identity, UI projection,
//  persistence storage access, VFS/Python preparation, model
//  configuration and test/demo hooks — wired through the two ports.
//
//  M3c (three-repo switch): every core symbol enters through the TWO
//  PUBLIC TRANSFER LAYERS — src/product/runtime-api.js (Agent A) and
//  src/product/harness-api.js (Agent B) — and every Product-owned
//  module arrives as an explicit ESM import. No classic global read is
//  left in this file: no Model singleton, no __LOCUS_*_CORE__ table,
//  no script load order, no hidden lexical chain. The model
//  configuration is Product state below (the deleted legacy Model
//  singleton's replacement); the transport seam is an explicit Product
//  port (setProductModelTransport).
// ============================================================

import { reactive, computed } from 'vue';
import { modelErrorMessage } from './timeline-presentation.js';
import { loadOfficialCapabilityCatalog, downloadOfficialCapability } from '../official-capabilities.js';
import { CONTINUE_PAUSED_TASK, TOOL_RENEWAL_DEFAULTS, toolRenewalSettings } from './task-budget.js';
// M3c: the RUNTIME core — only through the public transfer layer (A).
// The worker-asset namespace is aliased: the store's e2e seam accessor
// `runtimeWorkerAssets()` (below) keeps its established name.
// C3 phase-2: disposeMcpTaskClient is the runtime's public task-end MCP
// cleanup entry (§6.7) — onTaskEnd calls it with the SAME port object the
// task received as context.mcp; the task's real runtime client is
// disposed (one best-effort DELETE per issued session).
import {
  createRuntime, createWorkspace,
  LocalDirectoryWorkspace, OPFSWorkspace, ensureWorkspacePermission,
  runtimeWorkerAssets as runtimeWorkerAssetBundle,
  disposeMcpTaskClient,
  createMcpTaskClient,
} from '../product/runtime-api.js';
// M3c: the HARNESS core — only through the public transfer layer (B).
import {
  createAgentSession, createApprovalController, createModelClient, historyBudgetBytes,
  createModelCapabilityRegistry, createImageInputGate, runImageInputProbe,
  classifyImageProviderError, imageInputUnavailableNotice,
  harnessCapabilities,
  createTaskRunner, isPersistenceFailure,
  createProviderSessions,
  getProviderAdapter, createProviderIdentity, createCredentialIdentity, projectNormalizedHistory,
  CapabilityManager, SkillSourceStore, CAPABILITY_CATALOG, PLUGIN_CATALOG, SKILL_CATALOG, MCP_CATALOG,
} from '../product/harness-api.js';
// M3c: Product-owned modules as explicit ESM imports (A converted
// tools/mutation-policy; B converted the rest — top-level symbol names
// preserved by the conversion contract).
import { executeTool, AGENT_TOOL_DEFINITIONS } from '../tools.js';
import { LocusMutationPolicy } from '../mutation-policy.js';
import { AttachmentStore, imageContentPart, textContentPart } from '../attachments.js';
import { PersistenceServiceInstance, LOCUS_HOME_SKELETON } from '../persistence.js';
import { createCapabilityPackages } from '../capability-packages.js';
import { createImportReports } from '../capability-import-reports.js';
import { createCredentialService } from '../credentials.js';
import { createMcpConnectionService } from '../mcp-connections.js';
import { createProductCredentialPort } from '../product/credential-port.js';
import { createProductMcpPort } from '../product/mcp-port.js';
import { verifyMcpServer } from '../product/mcp-verify.js';
import { credentialPromptCopy, connectionReasonText } from './credential-format.js';
import { connectionEntries, connectableEntries } from './connection-entries.js';
import { SkillInstanceStorage, SkillInstanceWorkspace, productTaskVfsMounts } from '../extensions.js';
import { ConversationHistoryWorkspace, historyToolOutputPath } from '../conversation-history-workspace.js';
// M2b (repository split): the Product prompt inputs — behavior notes and
// the descriptionPort adapter over the runtime's PUBLIC describeCommands().
import { locusEnvironmentNotes, productDescriptionPort } from './product-prompt.js';
import { parseMentions } from './mentions.js';
// M3c: the presentation projector — the store imports it explicitly
// (the classic global read is gone with the classic script tag).
import { LocusProjector } from './projector.js';
import { createStreamController } from './stream-controller.js';
// M2c (repository split): the PUBLIC capability declarations + the Product
// compatibility check. The Product owns the decision (contract §5); the
// cores only declare.
import {
  checkCoreCompatibility, CompatibilityError, PRODUCT_CORE_REQUIREMENTS,
} from '../product/core-compatibility.js';
import { createLocusToolPort } from '../product/tool-adapter.js';

// The runtime worker assets this build carries (the REAL runtime
// worker-assets public entry, through the transfer layer). Read once:
// the product execution chain passes the sources through
// createRuntime({ workerAssets }); the e2e seam accessor below
// re-exposes the same values.
const PY_WORKER_SOURCE = runtimeWorkerAssetBundle.PY_WORKER_SOURCE;
const GREP_WORKER_SOURCE = runtimeWorkerAssetBundle.GREP_WORKER_SOURCE;

// ONE persistent VFS for the whole page lifetime. All static mounts
// (home/tmp/upload/download/bin/usrbin) are wired inside the factory;
// /mnt/workspace is added/replaced by mountFolder(). M3c: built through
// the runtime's PUBLIC createWorkspace — its default command list IS the
// runtime's own shell registry (the equivalent of the old
// VirtualWorkspace + SHELL_COMMANDS global pair; runtime
// EXTRACTION-PLAN §1b). The durable home skeleton is PRODUCT input
// passed explicitly (M2a).
const vfs = createWorkspace({
  homeSkeleton: Array.isArray(LOCUS_HOME_SKELETON) ? LOCUS_HOME_SKELETON.slice() : undefined,
});
export { vfs };

// Capability Composition v1: page-session CapabilityManager over the
// (empty) PRODUCTION catalogs, an EMPTY default source store and the
// durable skill-instance storage backed by the CURRENT /home/locus mount
// (memory before boot, OPFS after — resolved dynamically, never captured).
// No capability persistence — a reload resets enabled-state; the
// materialized instances stay durable and a re-enable reuses them.
// Tests/e2e inject synthetic catalogs through injectCapabilityCatalogs();
// production code never does. M3c: the manager class and the catalogs
// come from the harness transfer layer; the durable skill-instance
// storage is the Product adapter (src/extensions.js) — plain imports.
const capabilityManager = new CapabilityManager({
  catalogs: {
    capabilities: CAPABILITY_CATALOG,
    plugins: PLUGIN_CATALOG,
    skills: SKILL_CATALOG,
    mcps: MCP_CATALOG,
  },
  sources: new SkillSourceStore(),
  instances: new SkillInstanceStorage({
    resolveHome: () => {
      const r = vfs.resolveMount('/home/locus');
      return r ? r.provider : null;
    },
  }),
});
export { capabilityManager };

// C3 credentials (docs/C3-CREDENTIALS-MCP.md §3): the connection service
// over the SAME manager. Null on a harness generation without the
// capabilityCredentials declaration — the whole feature is off then (no
// binding storage, no states, no runtime credential port). Built BEFORE
// the package service so commit/uninstall can route through it.
const credentials = PersistenceServiceInstance && capabilityManager && harnessDeclaresCapabilityCredentials()
  ? createCredentialService({ persistence: PersistenceServiceInstance, manager: capabilityManager })
  : null;

// C3 phase-2 (docs/C3-MCP-STREAMABLE-HTTP.md §5): the MCP connection
// service over the SAME manager. Null on a harness generation without
// the capabilityMcp declaration — no connection records, no connect
// decisions, no per-task MCP port (the declared degrade: servers of
// installed packages show as unavailable, `mcp` reports unavailable).
// The state write goes through the store's ONE harness write path —
// the SAME manager.setMcpState the UI entry uses, with the projection
// re-synced — but WITHOUT the between-tasks idle gate: the runtime's
// result-triggered transitions (401 → needs-connection, protocol
// refusal → unavailable) happen DURING a task by definition.
const mcpConnections = PersistenceServiceInstance && capabilityManager && harnessDeclaresCapabilityMcp()
  ? createMcpConnectionService({
    persistence: PersistenceServiceInstance,
    manager: capabilityManager,
    credentials,
    setState: (id, state, reasonToken) => {
      capabilityManager.setMcpState(id, state, reasonToken);
      syncCapabilityProjection();
    },
  })
  : null;

// The per-task MCP port (§10.3): ONE per task, built in prepareTask from
// the task environment's frozen server snapshot, dropped (and the task's
// real runtime client disposed through it) in onTaskEnd. Guarded by task
// id like boundTaskId, so a late finish of an older task can never
// dispose a newer task's client.
let activeTaskMcpPort = null;
let activeTaskMcpPortTaskId = null;

// Installed capability packages (D10): the persistence + import service
// over the SAME manager. Null when storage is entirely unavailable —
// every store-level capability-package entry point then refuses loudly
// (CAPABILITY-INSTALL.md §6.5: the harness gate additionally requires the
// capabilityPackages declaration before import/loading is offered).
const capabilityPackages = PersistenceServiceInstance
  ? createCapabilityPackages({
    persistence: PersistenceServiceInstance,
    manager: capabilityManager,
    now: () => new Date().toISOString(),
    credentials,
    // C3 phase-2 §10.3: the connection service — commit's version
    // replacement, the mismatch relock and uninstall route their server
    // reconciliations through it (absent on the capabilityMcp degrade).
    mcp: mcpConnections,
    // D13 §3: the retained runtime host's declaration gates native-wheel
    // acceptance. Read lazily at analyze time — the host resolves lazily
    // (or via the hooks seam); ensureRuntimeSession() resolves a hooks
    // declaration synchronously so a foreign runtime without the
    // pythonAbiExport capability degrades even before its first task.
    runtimeDeclaration: () => {
      ensureRuntimeSession();
      return runtimeCapabilitiesDeclaration();
    },
  })
  : null;

function assertCapabilityPackagesSupported() {
  if (!capabilityPackages || !harnessDeclaresCapabilityPackages()) {
    throw new Error('this harness does not support capability packages');
  }
}

function syncCapabilityProjection() {
  store.capabilities = capabilityManager ? capabilityManager.listCapabilities() : [];
}

export function capabilityList() {
  syncCapabilityProjection();
  return store.capabilities;
}

// TEST/E2E-ONLY synthetic catalog injection (production catalogs stay
// empty). Validates loudly before swapping; enabled-state resets with
// the new set. Optional second argument swaps the synthetic SOURCE store:
// { [skillId]: { version, source } }. Rejected while a task is running.
export function injectCapabilityCatalogs(catalogs, sources) {
  if (!capabilityManager) throw new Error('capability runtime unavailable');
  if (store.busy || session.task) throw new Error('cannot change capabilities while a task is running');
  capabilityManager.replaceCatalogs(catalogs, sources);
  syncCapabilityProjection();
  return store.capabilities;
}

// Capability mutations are between-task actions: while a task runs the
// UI disables them AND these guards reject programmatic calls. A task
// already holds its own frozen TaskEnvironment either way — the guard
// exists to keep manager state and user expectation aligned. Both enable
// and disable now touch the DURABLE home (instance materialization /
// capability-directory removal), so both run inside the storage-mutation
// gate: a running task can never race OPFS skill files, and a failed
// destructive removal surfaces as an error instead of a fake "Removed".
function assertCapabilitiesIdle() {
  if (store.busy || session.task) {
    throw new Error('a task is running; capability changes apply between tasks');
  }
}

export async function enableCapability(id) {
  if (!capabilityManager) throw new Error('capability runtime unavailable');
  assertCapabilitiesIdle();
  return withStorageMutation(async () => {
    const state = await capabilityManager.enable(id);
    // D10: the enabled state of an INSTALLED package survives reload.
    // Untracked ids (catalog/test capabilities) are ignored by the service.
    if (capabilityPackages) await capabilityPackages.setEnabled(id, true);
    syncCapabilityProjection();
    return state;
  });
}

export async function disableCapability(id) {
  if (!capabilityManager) throw new Error('capability runtime unavailable');
  assertCapabilitiesIdle();
  await withStorageMutation(async () => {
    await capabilityManager.disable(id);
    if (capabilityPackages) await capabilityPackages.setEnabled(id, false);
    syncCapabilityProjection();
  });
}

// The ONLY write path for external-connection state (the future MCP
// connector uses it too). Enabling a capability NEVER flips this:
// unconnected requirements stay needs-connection until an explicit
// connection decision.
export function setMcpConnectionState(id, state) {
  if (!capabilityManager) throw new Error('capability runtime unavailable');
  assertCapabilitiesIdle();
  const next = capabilityManager.setMcpState(id, state);
  syncCapabilityProjection();
  return next;
}

// ---------- MCP server connections (C3 phase-2 §5; the UI calls these) ----------
// The two connection decisions (§5.2/§5.7) and the read-only views the
// settings and import dialogs render. Connection actions are
// between-task actions like enable/disable. The service refuses loudly
// on the capabilityMcp degrade (null).
function assertMcpConnectionsSupported() {
  if (!mcpConnections) throw new Error('this harness does not support MCP connections');
}

// The user's connection decision, VERIFIED (D15): connect the provided
// token through the credential service, run the REAL protocol interaction
// and tool discovery through the runtime's own client (initialize +
// tools/list, see src/product/mcp-verify.js), and only then read
// connected. A 401 at that point marks the credential rejected (durable);
// a 403 keeps the server reconnectable; a transient failure keeps the
// decision with the reason noted; a protocol refusal makes the server
// unavailable. Without a runtime client factory the decision-only connect
// of §5.2.6 runs unchanged (no network).
//   fromTask: true — the in-task connection card's reconnect. The task
//   may still be running: the per-task port reads connection state live by
//   design and the runtime's own result-triggered writes happen mid-task
//   too, so the between-task guard does not apply to this one action.
// Returns { ok, verified, kind?, reason?, httpStatus?, record?, tools? }.
export async function connectMcpServer(serverId, opts) {
  const o = opts || {};
  if (!o.fromTask) assertCapabilitiesIdle();
  assertMcpConnectionsSupported();
  const result = await mcpConnections.connectVerified(serverId, {
    token: o.token,
    remember: o.remember,
    verify: (await mcpVerifierAvailable()) ? mcpVerify : null,
  });
  syncCapabilityProjection();
  if (result && result.ok && result.verified) {
    await markConnectionCardConnected(serverId, result);
  } else if (result && !result.ok && result.kind === 'credential-rejected') {
    noteConnectionCardRefusal(serverId, result);
  }
  return result;
}

// Whether the REAL verification can run: the runtime must declare the MCP
// client and a credential port must exist. The runtime host resolves
// lazily (on the first task) — a user who connects BEFORE any task (the
// usual first-connect case) still gets the verified connect, so the
// session is ensured here exactly like the package service does for its
// ABI declaration.
async function mcpVerifierAvailable() {
  try { await whenRuntimeSession(); } catch (e) { /* the declaration read decides */ }
  return !!productVerificationCredentialPort && runtimeDeclaresMcpClient();
}

// Removes the record; the TOKEN is untouched (§5.7). Idempotent.
export async function disconnectMcpServer(serverId) {
  assertCapabilitiesIdle();
  assertMcpConnectionsSupported();
  const out = await mcpConnections.disconnect(serverId);
  syncCapabilityProjection();
  return out;
}

// The durable record for ONE server (metadata only) or null.
export function mcpConnectionRecord(serverId) {
  if (!mcpConnections) return Promise.resolve(null);
  return mcpConnections.record(serverId).catch(() => null);
}

// The in-memory transient failure token (§5.5) or null — the UI's
// "Unreachable — will retry on next use" renders from this, never from
// a harness state.
export function mcpFailureReason(serverId) {
  return mcpConnections ? mcpConnections.reason(serverId) : null;
}

// ---------- capability package install service (D10, C1-P2) ----------
// The store-level entry points over src/capability-packages.js. The UI
// (C1-P3) will call these; the model has no path to any of them. Import
// and uninstall are between-task actions like enable/disable; inspect is
// read-only but still refused while a task runs. Everything refuses
// loudly on a harness generation without the capabilityPackages
// declaration (the degrade rule: installed packages stay in storage
// untouched and are not registered).
export async function inspectCapabilityPackage(bytes) {
  assertCapabilitiesIdle();
  assertCapabilityPackagesSupported();
  return capabilityPackages.inspect(bytes);
}

export async function inspectCapabilityPackageFromPath(vfsPath) {
  assertCapabilitiesIdle();
  assertCapabilityPackagesSupported();
  const p = String(vfsPath || '');
  if (!p.endsWith('.locus')) {
    throw new Error('capability package import expects a .locus path, got: ' + JSON.stringify(p));
  }
  const bytes = await vfs.readBytes(p);
  return capabilityPackages.inspect(bytes);
}

export async function commitCapabilityPackage(token, opts) {
  assertCapabilitiesIdle();
  assertCapabilityPackagesSupported();
  return withStorageMutation(async () => {
    const result = await capabilityPackages.commit(token, opts);
    syncCapabilityProjection();
    return result;
  });
}

export async function acceptCapabilityPackageMismatch(id) {
  assertCapabilitiesIdle();
  assertCapabilityPackagesSupported();
  return withStorageMutation(async () => {
    const result = await capabilityPackages.acceptMismatch(id);
    store.capabilityPackageNotices = store.capabilityPackageNotices.filter((n) => n.id !== id);
    // C3 phase-2 §5.4: the relock sent every server of this capability
    // back to needs-connection (records kept as "the last connection") —
    // the settings card says so while the capability is the notice's
    // subject (cleared when a different one is accepted).
    store.mcpRelockNoticeFor = id;
    syncCapabilityProjection();
    await refreshCapabilityPackages();
    return result;
  });
}

// “Skip for now”: drop the queued notice WITHOUT touching storage — the
// package stays installed, unloaded, and the notice re-appears on the
// next boot while the bytes still mismatch.
export async function dismissCapabilityPackageNotice(id) {
  store.capabilityPackageNotices = store.capabilityPackageNotices.filter((n) => n.id !== id);
  await refreshCapabilityPackages();
}

export async function uninstallCapabilityPackage(id) {
  assertCapabilitiesIdle();
  assertCapabilityPackagesSupported();
  return withStorageMutation(async () => {
    const result = await capabilityPackages.uninstall(id);
    store.capabilityPackageNotices = store.capabilityPackageNotices.filter((n) => n.id !== id);
    syncCapabilityProjection();
    await refreshCapabilityPackages();
    // D15 revised: uninstalling the capability removes its connection
    // ENTRIES with it (they are generated from the declarations) and
    // clears the pending-reconnect state — the in-memory card when it
    // points at one of this capability's servers; the durable pending
    // records went with mcpConnections.removeForCapability (inside
    // capabilityPackages.uninstall).
    dropConnectionCardForCapability(id);
    return result;
  });
}

// The in-task connection card of a capability being uninstalled: gone —
// the server it targets is no longer declared anywhere.
function dropConnectionCardForCapability(capabilityId) {
  const card = store.connectionCard;
  if (card && card.capabilityId === capabilityId) store.connectionCard = null;
}

export async function capabilityPackageList() {
  // A pure READ projection (review F2): the settings panel refreshes it on
  // mount, including while a task runs — so unlike the install mutators it
  // carries no idle gate and no storage-mutation window. The harness
  // support gate stays.
  assertCapabilityPackagesSupported();
  return capabilityPackages.list();
}

// Whether THIS core generation offers capability packages at all (the UI
// gate): the service exists AND the harness declares the capability.
export function capabilityPackagesSupported() {
  return !!capabilityPackages && harnessDeclaresCapabilityPackages();
}

// ---------- capability credentials (C3 §3.2; the C3-P1b UI calls these) ----------
// Connection actions are between-task actions like enable/disable. The
// service itself refuses loudly on an unsupported generation (null).
function assertCredentialsSupported() {
  if (!credentials) throw new Error('this harness does not support capability credentials');
}

export async function connectCredential(name, value, opts) {
  assertCapabilitiesIdle();
  assertCredentialsSupported();
  const summary = await credentials.connect(name, value, opts);
  syncCapabilityProjection();
  // C3 phase-2 §5.3: servers follow their credential — with the
  // credential connected again, servers the user CONNECTED before (a
  // record matching the current declaration) read connected again.
  // Never-decided servers stay needs-connection.
  await reconcileMcpStatesForCredential(name);
  return summary;
}

export async function disconnectCredential(name) {
  assertCapabilitiesIdle();
  assertCredentialsSupported();
  const summary = await credentials.disconnect(name);
  syncCapabilityProjection();
  // C3 phase-2 §5.4: every server that used this credential returns to
  // needs-connection (the record is KEPT — the reconnect entry asks only
  // for the token again, never the endpoint).
  await reconcileMcpStatesForCredential(name);
  return summary;
}

export async function reconfirmCredential(name) {
  assertCapabilitiesIdle();
  assertCredentialsSupported();
  const summary = await credentials.reconfirm(name);
  syncCapabilityProjection();
  await reconcileMcpStatesForCredential(name);
  return summary;
}

// The credential→server reconciliation (§5.3): every declared server
// bound to this credential reads connected exactly when its durable
// record still matches the declaration AND the credential is connected;
// everything else reads needs-connection. The harness state write goes
// through the SAME manager entry as every other state change.
async function reconcileMcpStatesForCredential(name) {
  if (!mcpConnections || !capabilityManager) return;
  try {
    const credState = credentialSummary(name).state;
    for (const cap of capabilityManager.listCapabilities()) {
      for (const m of (cap.mcps || [])) {
        if (!m || m.url === undefined || m.credential !== name) continue;
        let want = 'needs-connection';
        if (credState === 'connected') {
          const rec = await mcpConnections.record(m.id).catch(() => null);
          const matches = !!rec && rec.url === m.url
            && rec.auth === m.auth && rec.credential === m.credential;
          if (matches) want = 'connected';
        }
        if (m.state !== want) capabilityManager.setMcpState(m.id, want);
      }
    }
    syncCapabilityProjection();
  } catch (e) {
    // a reconciliation failure never breaks the credential action itself
  }
}

// Whether the durable record of a credential carries a rejection — the
// UI shows the credentialRejected copy for it, never the first-connect one.
export function credentialRejected(name) {
  return credentials ? credentials.isRejected(name) : false;
}

// ---------- D15 first-connect / credential-rejected recovery ----------
// The verifier the connection service runs after the user's decision: the
// REAL protocol interaction + tool discovery through the runtime's own
// client (initialize + tools/list), then dispose. Pure wiring — the
// token is resolved by the runtime through the credential port at send
// time and never appears here.
// The verifier's credential port: the SAME manager + service, but it also
// resolves the credentials of enabled capabilities that still read
// needs-connection (the server being verified is one of them).
const productVerificationCredentialPort = credentials
  ? createProductCredentialPort({ manager: capabilityManager, service: credentials, includeNeedsConnection: true })
  : undefined;

function mcpVerify(server) {
  return verifyMcpServer({
    server,
    credentials: productVerificationCredentialPort,
    createClient: createMcpTaskClient,
  });
}

// ---------- the connection entries (D15 revised: from installed declarations) ----------
// The Settings › Connections cards. Derived from the REACTIVE
// capabilities projection so the cards re-render on every connection
// reality change (import, uninstall, connect, refusal). Each entry is
// located by capability id + server id; servers sharing one origin stay
// separate entries with separate connections.
export function connectionEntriesFrom(capabilities) {
  return connectionEntries(capabilities, {
    reasonOf: (serverId) => (mcpConnections ? mcpConnections.reason(serverId) : null),
    isRejected: (name) => (credentials && name ? credentials.isRejected(name) : false),
  });
}

// The chat ("+") menu subset: only what can actually be connected now.
export function connectableEntriesFrom(capabilities) {
  return connectableEntries(capabilities, {
    reasonOf: (serverId) => (mcpConnections ? mcpConnections.reason(serverId) : null),
    isRejected: (name) => (credentials && name ? credentials.isRejected(name) : false),
  });
}

// The credential declaration behind one entry (prompt copy rides on it),
// resolved against the same projection — null when unknown.
export function connectionCredentialFor(serverId, capabilities) {
  for (const cap of (Array.isArray(capabilities) ? capabilities : [])) {
    for (const m of (cap.mcps || [])) {
      if (!m || m.id !== serverId) continue;
      if (!m.credential) return null;
      return (cap.credentials || []).find((c) => c && c.name === m.credential) || null;
    }
  }
  return null;
}

// Open the Connections section on ONE server's card (by capability id +
// server id). origin 'chat' remembers that the user came from the
// composer: after a verified connect Settings closes and the composer
// takes focus — the draft was never touched (Settings is an overlay; the
// composer stays mounted). Pure navigation.
export function openServerConnect(serverId, origin) {
  store.plusMenuOpen = false;
  store.connectionReturn = origin === 'chat' ? 'chat' : 'settings';
  store.settingsSectionTarget = 'connections';
  store.connectionPanelServerId = serverId;
  store.settingsOpen = true;
}

// The panel's verified connect (every entry uses connectMcpServer). When
// the entry was opened from the chat, a verified connect closes Settings
// and returns the focus to the composer (the draft was never touched).
export async function connectServerFromPanel(serverId, opts) {
  const o = opts || {};
  const result = await connectMcpServer(serverId, {
    token: o.token, remember: o.remember, fromTask: !!o.fromTask,
  });
  if (result && result.ok && result.verified && store.connectionReturn === 'chat') {
    // Back to the chat the user came from (connectionReturn is ONLY set
    // by the chat-origin deep link, so it is the exact marker).
    store.connectionReturn = 'settings';
    store.connectionPanelServerId = null;
    store.settingsOpen = false;
    store.composerFocusRequest = (store.composerFocusRequest || 0) + 1;
  }
  return result;
}

// The live declaration of one server: { capabilityId, capabilityDisplayName,
// mcp, credential } or null.
function serverDeclaration(serverId) {
  if (!capabilityManager) return null;
  for (const cap of capabilityManager.listCapabilities()) {
    const m = (cap.mcps || []).find((x) => x && x.id === serverId);
    if (!m) continue;
    return {
      capabilityId: cap.id,
      capabilityDisplayName: cap.displayName || cap.id,
      mcp: m,
      credential: (cap.credentials || []).find((c) => c && c.name === m.credential) || null,
    };
  }
  return null;
}

// The in-task card's flavor for a server: the credentialRejected copy as
// soon as the service refused the value (the durable marker) or the
// server carries a refusal reason; the firstConnect copy otherwise.
function connectionFlavorFor(serverId, decl) {
  const name = decl && decl.mcp ? decl.mcp.credential : null;
  if (name && credentials && credentials.isRejected(name)) return 'credentialRejected';
  const reason = mcpConnections ? mcpConnections.reason(serverId) : null;
  if (reason === 'credential-rejected' || reason === 'forbidden') return 'credentialRejected';
  return 'firstConnect';
}

function liveConnectionConversationId() {
  return runningConversationId || store.liveConversationId || store.activeConversationId || null;
}

// Offer the connection card for a server in the conversation that hit the
// need. Once per credential version: a card already shown (or dismissed)
// for the same server + credential version in the same conversation is
// left exactly as it is — the model retrying never re-raises a dismissed
// card. The card is durable per conversation (the pending-card record) so
// a reload keeps "must reconnect" visible.
function offerConnectionCard(serverId, info) {
  if (!mcpConnections) return;
  const decl = serverDeclaration(serverId);
  if (!decl || !decl.mcp || decl.mcp.url === undefined) return;
  const i = info || {};
  const conversationId = liveConnectionConversationId();
  const version = Number.isFinite(i.credentialVersion) ? i.credentialVersion
    : (credentials && decl.mcp.credential ? credentials.versionOf(decl.mcp.credential) : null);
  const current = store.connectionCard;
  if (current && current.conversationId === conversationId && current.serverId === serverId
    && current.credentialVersion === version && current.status !== 'connected') {
    return;
  }
  store.connectionCard = {
    conversationId: conversationId,
    serverId: serverId,
    capabilityId: decl.capabilityId,
    serverDisplayName: decl.mcp.displayName || serverId,
    url: decl.mcp.url,
    credentialName: decl.mcp.credential || null,
    flavor: i.flavor || connectionFlavorFor(serverId, decl),
    reason: i.reason || null,
    httpStatus: Number.isFinite(i.httpStatus) ? i.httpStatus : null,
    tool: i.tool || null,
    credentialVersion: version,
    status: 'pending',
  };
  if (conversationId) {
    void mcpConnections.setPendingCard(conversationId, {
      serverId: serverId,
      credentialName: decl.mcp.credential || null,
      flavor: store.connectionCard.flavor,
      reason: store.connectionCard.reason,
      credentialVersion: version,
      dismissed: false,
    }).catch(() => {});
  }
}

// A refusal the user just saw while connecting (the typed value was
// wrong): the card — if one is showing — switches to the
// credentialRejected copy for the next attempt; nothing is dismissed.
function noteConnectionCardRefusal(serverId, result) {
  const current = store.connectionCard;
  if (!current || current.serverId !== serverId) return;
  store.connectionCard = Object.assign({}, current, {
    flavor: 'credentialRejected',
    reason: (result && result.reason) || 'credential-rejected',
    httpStatus: (result && result.httpStatus) || 401,
    status: 'pending',
  });
}

// The current refusal of a credential (a 401 for a request sent with the
// CURRENT version): mark it rejected (durable — the value is dropped),
// let every server on that credential follow back to needs-connection,
// and offer the reconnect card once for this version.
async function rejectCredentialAndOfferReconnect(serverId, report) {
  const name = report.credential;
  try {
    if (name && credentials && !credentials.isRejected(name)) {
      await credentials.markRejected(name, { reason: 'credential-rejected', httpStatus: report.httpStatus });
    }
  } catch (e) {
    reportPersistenceIssue(e, 'Rejected credential could not be recorded');
  }
  if (name) await reconcileMcpStatesForCredential(name);
  if (mcpConnections) mcpConnections.setReason(serverId, 'credential-rejected');
  syncCapabilityProjection();
  offerConnectionCard(serverId, {
    flavor: 'credentialRejected',
    reason: 'credential-rejected',
    httpStatus: report.httpStatus,
    tool: report.tool,
    credentialVersion: report.credentialVersion,
  });
}

// The runtime's structured report (src/product/mcp-port.js onReport):
// the Product decides what the user sees. Returns true only when it took
// the state decision (a current 401) — anything else lets the runtime
// keep its own writes.
function handleMcpConnectionReport(serverId, report) {
  if (!report || typeof report !== 'object') return false;
  switch (report.kind) {
    case 'needs-connection': {
      // The task asked for a server the user has not connected.
      offerConnectionCard(serverId, {});
      return false;
    }
    case 'credential-rejected': {
      const name = report.credential;
      // Stale refusal: the request went out with a credential that was
      // replaced since (the version differs from the live one). The newer
      // connection is NOT invalidated — nothing changes, nothing shows.
      if (name && credentials && Number.isFinite(report.credentialVersion)
        && credentials.versionOf(name) !== report.credentialVersion) {
        return true;
      }
      void rejectCredentialAndOfferReconnect(serverId, report);
      return true;
    }
    case 'forbidden': {
      // Accepted value, refused server/action: not a credential problem.
      // At the handshake the runtime wrote `unavailable`; a token with
      // more access may work, so the server stays reconnectable.
      if (mcpConnections) mcpConnections.setReason(serverId, 'forbidden');
      if (report.phase === 'initialize' && capabilityManager) {
        capabilityManager.setMcpState(serverId, 'needs-connection');
        syncCapabilityProjection();
      }
      if (report.phase === 'initialize') {
        offerConnectionCard(serverId, { flavor: 'credentialRejected', reason: 'forbidden', httpStatus: 403 });
      }
      return false;
    }
    case 'unavailable':
    case 'unreachable': {
      // Transient or protocol reasons: the runtime already noted the
      // token (noteFailure) / wrote the state; nothing to raise here.
      return false;
    }
    default:
      return false;
  }
}

// The user dismissed the card: the task is untouched, the card stays as
// the manual recovery entry (collapsed) and is not raised again for this
// credential version.
export async function dismissConnectionCard() {
  const card = store.connectionCard;
  if (!card) return;
  store.connectionCard = Object.assign({}, card, { status: 'dismissed' });
  if (card.conversationId && mcpConnections) {
    const pending = await mcpConnections.pendingCard(card.conversationId).catch(() => null);
    if (pending) await mcpConnections.setPendingCard(card.conversationId, Object.assign({}, pending, { dismissed: true })).catch(() => {});
  }
}

// Re-raise a dismissed card (the manual recovery entry).
export function reopenConnectionCard() {
  const card = store.connectionCard;
  if (!card || card.status === 'connected') return;
  store.connectionCard = Object.assign({}, card, { status: 'pending' });
  if (card.conversationId && mcpConnections) {
    const pending = mcpConnections.pendingCard(card.conversationId).catch(() => null);
    void pending.then((p) => (p ? mcpConnections.setPendingCard(card.conversationId, Object.assign({}, p, { dismissed: false })) : null)).catch(() => {});
  }
}

// A verified connection landed: the card (when it is the one showing)
// turns into the "Connected · N tools — Continue task" state and the
// pending record of the conversation is cleared.
async function markConnectionCardConnected(serverId, result) {
  const card = store.connectionCard;
  if (card && card.serverId === serverId) {
    store.connectionCard = Object.assign({}, card, {
      status: 'connected',
      toolCount: Array.isArray(result.tools) ? result.tools.length : null,
      reason: null,
    });
  }
  if (mcpConnections) {
    // Every pending record for this server is obsolete once it connects.
    try {
      const cards = await mcpConnections.allPendingCards();
      await Promise.all(cards.filter((c) => c.serverId === serverId)
        .map((c) => mcpConnections.clearPendingCard(c.conversationId)));
    } catch (e) { /* a failed cleanup never breaks the connect */ }
  }
}

// After a reload (or when a conversation becomes active): bring back the
// durable pending card of that conversation while its server is still not
// connected; drop it when the server got connected meanwhile.
export async function hydrateConnectionCard(conversationId) {
  if (!mcpConnections) return;
  const id = conversationId || store.activeConversationId;
  if (!id) return;
  let pending;
  try { pending = await mcpConnections.pendingCard(id); } catch (e) { return; }
  if (!pending) return;
  if (store.activeConversationId !== id) return; // the user moved on
  const decl = serverDeclaration(pending.serverId);
  if (!decl || !decl.mcp || decl.mcp.state === 'connected') {
    await mcpConnections.clearPendingCard(id).catch(() => {});
    return;
  }
  if (store.connectionCard && store.connectionCard.conversationId === id
    && store.connectionCard.serverId === pending.serverId) return;
  store.connectionCard = {
    conversationId: id,
    serverId: pending.serverId,
    capabilityId: decl.capabilityId,
    serverDisplayName: decl.mcp.displayName || pending.serverId,
    url: decl.mcp.url,
    credentialName: decl.mcp.credential || null,
    flavor: pending.flavor || connectionFlavorFor(pending.serverId, decl),
    reason: pending.reason || (pending.flavor === 'credentialRejected' ? 'credential-rejected' : null),
    httpStatus: null,
    tool: null,
    credentialVersion: Number.isFinite(pending.credentialVersion) ? pending.credentialVersion : null,
    status: pending.dismissed ? 'dismissed' : 'pending',
  };
}

// "Continue task" after a verified reconnect: a NEW user turn in the same
// conversation — never an automatic replay. The instruction states the
// no-replay rule for write operations whose result was unknown.
export async function continueTaskAfterConnection() {
  const card = store.connectionCard;
  if (!card) return { status: 'none' };
  const name = card.serverDisplayName || 'The connection';
  store.connectionCard = null;
  if (card.conversationId && mcpConnections) await mcpConnections.clearPendingCard(card.conversationId).catch(() => {});
  const text = name + ' is connected now. Continue the task from where it stopped. '
    + 'Do not repeat any write operation whose result was reported as unknown — ask me before redoing it.';
  await submit(text);
  return { status: 'sent' };
}

// The live declaration behind the card: { capabilityId, capabilityDisplayName,
// mcp, credential } or null (read-only; the UI renders the shared panel).
export function connectionCardDeclaration() {
  const card = store.connectionCard;
  return card ? serverDeclaration(card.serverId) : null;
}

// The prompt copy of the card (resolved against the CURRENT declaration,
// so a package's copy upgrade shows immediately without touching the
// connection): { title, description, inputLabel, helpText, fromPackage }.
export function connectionCardCopy() {
  const card = store.connectionCard;
  const decl = card ? serverDeclaration(card.serverId) : null;
  return credentialPromptCopy(decl ? decl.credential : null, card ? card.flavor : 'firstConnect');
}

// The durable pending (re)connect record of one conversation, or null.
export function pendingConnectionCard(conversationId) {
  if (!mcpConnections) return Promise.resolve(null);
  return mcpConnections.pendingCard(conversationId).catch(() => null);
}

// The verification facts of a connected server ({ verifiedAt, toolCount }
// or null) — read by the settings card ("Verified · N tools").
export function mcpVerificationView(serverId) {
  if (!mcpConnections) return Promise.resolve(null);
  return mcpConnections.verification(serverId).catch(() => null);
}

// The one-line reason of a server for the settings/card rows.
export function connectionReasonLine(serverId, ctx) {
  if (!mcpConnections) return '';
  return connectionReasonText(mcpConnections.reason(serverId), ctx);
}

// The next step when the model is not configured yet (a fresh origin has
// no settings): open Settings on the Model section; the draft stays.
export function openModelSettings() {
  store.settingsSectionTarget = 'model';
  store.settingsOpen = true;
}

export function takeSettingsSectionTarget() {
  const t = store.settingsSectionTarget;
  store.settingsSectionTarget = null;
  return t;
}

// Read-only projection ({ state, hasValue, last4 }); never throws for an
// unknown name — the UI renders "unavailable" from the null state.
export function credentialSummary(name) {
  if (!credentials) return { state: null, hasValue: false, last4: null };
  return credentials.summary(name);
}

// The durable binding record for ONE credential (§3.2 metadata, never a
// value) — the needs-reconfirmation dialog renders its OLD-binding lines
// from here. Null without a record or on an unsupported generation.
export async function credentialBindingRecord(name) {
  if (!credentials) return null;
  return credentials.bindingRecord(name);
}

// ---------- C3 §4.2: the runtime credential port ----------
// Only built when the harness generation declares capabilityCredentials —
// an older generation gets `credentials: undefined` in the execution
// context and curl credential variables stay literal (the documented
// degrade).
const productCredentialPort = credentials
  ? createProductCredentialPort({ manager: capabilityManager, service: credentials })
  : undefined;

// ---------- C4 §2.4: the capability import reports ----------
// One JSON report per import attempt under /home/locus/capability-imports/
// (the model reads them over bash and reacts to the diagnostics). The
// provider is resolved lazily — memory before boot, OPFS after — and a
// failed report write lands in the persistence-issue report; reporting
// never breaks the import it describes. The ONE report of a PASSED
// inspection is written at DECISION time (confirm → commit report,
// cancel → cancelled report); the dialog being open reports nothing, so
// a page closed mid-decision leaves no report (2026-10-29 FIX-IR1).
const importReports = createImportReports({
  resolveHome: () => {
    const r = vfs.resolveMount('/home/locus');
    return r ? r.provider : null;
  },
  now: () => new Date(),
  noteError: (e, operation) => reportPersistenceIssue(e, operation),
});

// record() already swallows write failures; the wrapper is belt-and-braces
// so nothing on this path can ever reject into the import flow.
async function recordImportReport(report) {
  try {
    await importReports.record(report);
  } catch (e) {
    reportPersistenceIssue(e, 'capability import report could not be written');
  }
}

// The §2.4 inspect-stage REFUSAL body (ok false + diagnostics): a failed
// check or a throw — the attempt's ONE report, written immediately. A
// PASSED inspection reports at decision time instead (2026-10-29
// FIX-IR1). Structural facts only — the summary's commit token and every
// credential value stay out by construction.
function inspectReportBody(source, label, result, errorMessage) {
  const ok = !errorMessage && !!result && result.ok === true;
  return {
    source,
    label,
    stage: 'inspect',
    ok,
    ...(ok ? { id: result.id, version: result.version, kind: result.kind } : {}),
    diagnostics: errorMessage
      ? [{ code: 'capability_import_failed', path: '', message: errorMessage }]
      : (ok ? [] : (result && result.diagnostics) || []),
    result: null,
    userAction: null,
  };
}

// ---------- the import dialog + installed-list UI state (C1-P3) ----------
// Both entry points — the settings panel and the /mnt/download list —
// share ONE in-flight import: store.capabilityImport is
//   null
//   | { source: 'file' | 'path', label, summary }    — awaiting confirm
//   | { source, label, diagnostics }                 — refused / failed
//   | { source, label, summary, error }              — confirm failed
//   | { source, label, commit: { id, state, enableError? }, connectStep }
//                                                    — committed; D12's
//        connect-credentials step opens when connectStep is true (the key
//        values live ONLY in the panel's local refs, never here)
let capabilityImportInspecting = false;

export async function beginOfficialCapabilityImport(id) {
  if (store.officialCapabilityImportId || store.capabilityImport || capabilityImportInspecting) {
    throw new Error('Finish the current import and try again.');
  }
  store.officialCapabilityImportId = id;
  try {
    await persistenceBootPromise;
    assertCapabilitiesIdle();
    assertCapabilityPackagesSupported();
    const entry = (await loadOfficialCapabilityCatalog()).find((item) => item.id === id);
    if (!entry) throw new Error('This capability is missing from the official catalog.');
    const bytes = await downloadOfficialCapability(entry);
    if (store.capabilityImport || capabilityImportInspecting) {
      throw new Error('Finish the current import and try again.');
    }
    assertCapabilitiesIdle();
    await beginCapabilityImportFromBytes(bytes, entry.id + '-' + entry.version + '.locus');
  } finally {
    store.officialCapabilityImportId = null;
  }
}

export async function beginCapabilityImportFromBytes(bytes, label) {
  if (capabilityImportInspecting) return;
  capabilityImportInspecting = true;
  try {
    const result = await inspectCapabilityPackage(bytes);
    if (result.ok) {
      // FIX-IR1 (§2.4 one report per attempt): a passed inspection writes
      // NOTHING while the confirm dialog is open — its decision reports
      // (confirm → commit, cancel → cancelled). The old pre-decision
      // inspect report made one import land TWO files, and the same-second
      // filename sort picked the undecided one as "newest".
      store.capabilityImport = { source: 'file', label, summary: result };
      return;
    }
    store.capabilityImport = { source: 'file', label, diagnostics: result.diagnostics };
    await recordImportReport(inspectReportBody('file', label, result, null));
  } catch (e) {
    store.capabilityImport = {
      source: 'file',
      label,
      diagnostics: [{ code: 'capability_import_failed', path: '', message: e.message }],
    };
    await recordImportReport(inspectReportBody('file', label, null, e.message));
  } finally {
    capabilityImportInspecting = false;
  }
}

export async function beginCapabilityImportFromPath(vfsPath) {
  if (capabilityImportInspecting) return;
  const p = String(vfsPath || '');
  capabilityImportInspecting = true;
  try {
    const result = await inspectCapabilityPackageFromPath(p);
    if (result.ok) {
      // Same FIX-IR1 seam as the bytes entry point above.
      store.capabilityImport = { source: 'path', label: p, summary: result };
      return;
    }
    store.capabilityImport = { source: 'path', label: p, diagnostics: result.diagnostics };
    await recordImportReport(inspectReportBody('path', p, result, null));
  } catch (e) {
    store.capabilityImport = {
      source: 'path',
      label: p,
      diagnostics: [{ code: 'capability_import_failed', path: '', message: e.message }],
    };
    await recordImportReport(inspectReportBody('path', p, null, e.message));
  } finally {
    capabilityImportInspecting = false;
  }
}

// D12: the credentials of JUST-committed capability that are still in the
// needs-connection state — the import dialog moves to the
// connect-credentials step when this list is non-empty. needs-reconfirm
// credentials never appear here (they keep their Confirm on the card).
function pendingConnectionCredentials(capabilityId) {
  const cap = store.capabilities.find((c) => c.id === capabilityId);
  return ((cap && cap.credentials) || []).filter((d) => d.state === 'needs-connection');
}

// C3 phase-2 §5.2: the capability's MCP servers that still need a
// connection decision after the commit (first install or replacement) —
// they join the SAME connect step as the credentials.
function pendingConnectionServers(id) {
  const cap = capabilityManager
    ? capabilityManager.listCapabilities().find((c) => c.id === id)
    : null;
  return ((cap && cap.mcps) || []).filter((m) => m && m.url && m.state === 'needs-connection');
}

export async function confirmCapabilityImport() {
  const current = store.capabilityImport;
  const summary = current && current.summary;
  if (!summary) return;
  try {
    const commit = await commitCapabilityPackage(summary.token, {
      acceptMismatch: summary.needsMismatchAcceptance === true,
    });
    // D12 + C3 phase-2 §5.2: a successful commit (first install OR
    // version replacement) keeps the dialog open on the connect step
    // when the capability declares credentials OR servers that are
    // still needs-connection. A failed auto-enable (C3 O1) reports its
    // error as before. Without ANY of those, the dialog closes exactly
    // as it did before D12.
    if (commit) {
      const pending = pendingConnectionCredentials(commit.id).length > 0
        || pendingConnectionServers(commit.id).length > 0;
      const enableFailed = commit.enabled === false;
      if (!pending && !enableFailed) {
        store.capabilityImport = null;
      } else {
        store.capabilityImport = {
          source: current.source,
          label: current.label,
          commit: {
            id: commit.id,
            state: commit.state,
            ...(enableFailed
              ? { enableError: commit.enableError || 'capability enable failed' }
              : {}),
          },
          connectStep: pending,
        };
      }
    } else {
      store.capabilityImport = null;
    }
    // C4 §2.4: the commit report goes out as soon as the dialog state is
    // settled — it exists by the time the dialog closes (state / enabled /
    // enableError; `unchanged` same-version commits carry a bare state).
    await recordImportReport({
      source: current.source,
      label: current.label,
      stage: 'commit',
      ok: true,
      id: summary.id,
      version: summary.version,
      kind: summary.kind,
      diagnostics: [],
      result: commit
        ? {
          state: commit.state,
          enabled: commit.enabled === undefined ? null : commit.enabled,
          enableError: commit.enableError || null,
        }
        : null,
      userAction: 'confirmed',
    });
    await refreshCapabilityPackages();
  } catch (e) {
    const message = e.message || String(e);
    store.capabilityImport = { ...current, error: message };
    // C4 §2.4: the commit threw (including the running-task guard) — the
    // user DID confirm, so the report keeps userAction 'confirmed' with
    // ok false and the failure diagnostic.
    await recordImportReport({
      source: current.source,
      label: current.label,
      stage: 'commit',
      ok: false,
      id: summary.id,
      version: summary.version,
      kind: summary.kind,
      diagnostics: [{ code: 'capability_commit_failed', path: '', message }],
      result: null,
      userAction: 'confirmed',
    });
  }
}

export function cancelCapabilityImport() {
  const current = store.capabilityImport;
  // C4 §2.4: cancelling the CONFIRM dialog — a passed inspection awaiting
  // the user's decision — reports userAction 'cancelled' so the model
  // knows nothing was imported. The refusal dialog and the commit-step
  // dialogs already reported their stage outcome; closing them is not an
  // import decision and writes nothing.
  if (current && current.summary) {
    void recordImportReport({
      source: current.source,
      label: current.label,
      stage: 'inspect',
      ok: true,
      id: current.summary.id,
      version: current.summary.version,
      kind: current.summary.kind,
      diagnostics: [],
      result: null,
      userAction: 'cancelled',
    });
  }
  store.capabilityImport = null;
}

// The installed-packages projection for the settings panel. A no-op on a
// core generation without packages (the panel shows the unsupported line).
export async function refreshCapabilityPackages() {
  if (!capabilityPackagesSupported()) return;
  store.capabilityPackages = await capabilityPackageList();
}

// ---------- runtime session lifecycle (M2a + review round) ----------
// The product constructs ONE RuntimeHost per page (contract §3.4-Q3) and
// drives ONE RuntimeSession: task preparation configures it (prepare),
// session boundaries reset it (reset), and EVERY bash execution routes
// through it (executeTool → session.execute) — preparation and execution
// can never split onto two interpreters because the session owns the only
// one. Worker sources are runtime assets passed in here; nothing is read
// from this page's DOM. Tests may substitute the session via
// window.__LOCUS_HOOKS__.runtimeSession before first use.
//
// The public entry assembles ASYNCHRONOUSLY (it delegates to this page's
// classic core registry and imports its own core otherwise), so
// resolution has two forms: the sync accessor returns the resolved
// session (or null before resolution / when none is available) and
// honors the test seam at every read; the task path awaits
// whenRuntimeSession(), which performs the one-time assembly.
let runtimeSessionResolved; // undefined = unresolved; null = resolved: none available
let runtimeSessionBootstrap = null;
// M2c: the RETAINED RuntimeHost reference — the Product's declaration
// source for the compatibility check (contract §5). Never re-derived from
// private session/interpreter objects; when the session comes from the
// window.__LOCUS_HOOKS__.runtimeSession seam, the declaration comes from
// the EXPLICIT hooks.runtimeCapabilities instead (test hooks must assemble
// declarations; there is no "skip the check" mode).
let runtimeHostResolved = null;
let runtimeHooksDeclaration = null;

function resolveSessionFromHooks() {
  const h = hooks();
  if (h && h.runtimeSession) {
    runtimeSessionResolved = h.runtimeSession;
    runtimeHooksDeclaration = h.runtimeCapabilities || null;
    return true;
  }
  return false;
}

// Sync read for the seams and the reset hook: the resolved session, or
// null while unresolved / unavailable. A reset landing before any task
// ran can only miss a cold (never-booted) interpreter, so null is safe
// there.
function ensureRuntimeSession() {
  if (runtimeSessionResolved === undefined && resolveSessionFromHooks()) return runtimeSessionResolved;
  return runtimeSessionResolved === undefined ? null : runtimeSessionResolved;
}

// Task-path resolution: the seam wins; otherwise ONE createRuntime
// assembly, memoized. A host without a workable runtime core resolves to
// null — every bash/python attempt then fails loudly at the tool boundary.
// M3c: the worker sources are the REAL runtime worker-assets public entry
// (through the transfer layer namespace), never a page DOM read.
function whenRuntimeSession() {
  if (runtimeSessionResolved !== undefined) return Promise.resolve(runtimeSessionResolved);
  if (resolveSessionFromHooks()) return Promise.resolve(runtimeSessionResolved);
  if (!runtimeSessionBootstrap) {
    runtimeSessionBootstrap = createRuntime({
      workerAssets: { pyWorkerSource: PY_WORKER_SOURCE, grepWorkerSource: GREP_WORKER_SOURCE },
    }).then((host) => {
      if (runtimeSessionResolved === undefined) {
        runtimeHostResolved = host;
        runtimeSessionResolved = host.createSession();
      }
      return runtimeSessionResolved;
    }, () => {
      if (runtimeSessionResolved === undefined) runtimeSessionResolved = null;
      return runtimeSessionResolved;
    });
  }
  return runtimeSessionBootstrap;
}

export { whenRuntimeSession };

// M2c: the retained runtime HOST (the capabilities() owner). Null when the
// session was hooks-injected or no runtime is available.
export function runtimeHost() {
  return runtimeHostResolved;
}

// M2c: the runtime capability DECLARATION this deployment runs with —
// the retained host's public declaration, or the explicit hooks-seam
// declaration for injected sessions; null when neither exists (the
// compatibility check then fails closed — undefined is never compatible).
function runtimeCapabilitiesDeclaration() {
  if (runtimeHostResolved && typeof runtimeHostResolved.capabilities === 'function') {
    return runtimeHostResolved.capabilities();
  }
  return runtimeHooksDeclaration;
}

// M2c review (F1): the harness declaration source, mirroring the runtime
// side — the hooks seam may host a genuinely different-declaring harness
// generation (a standalone host that self-assembles its own harness).
// The seam substitutes the DECLARATION ONLY: the compatibility CHECK
// always runs on whatever arrives (there is no skip mode), and an
// injected declaration is checked exactly like a real one — undefined
// never defaults to compatible.
function harnessDeclaration() {
  const h = hooks();
  if (h && typeof h.harnessCapabilities === 'function') return h.harnessCapabilities();
  return harnessCapabilities();
}

// M2c review (F1): the frozen PER-TASK compatibility decision. Built ONCE,
// at the task's compatibility gate, from that gate's frozen check result;
// every later consumer of an optional capability on this task's path (the
// image attachment processing, the capability environment work) reads THIS
// object — never a fresh declaration read, and never a page-level mutable
// "current compatibility state". A mid-task declaration change cannot
// rebind a decision that was already adopted; the next task re-checks.
function taskCompatibilityDecision(compatibility) {
  const missing = compatibility.optional.harness.missing;
  return Object.freeze({
    check: compatibility,
    imageInputGate: !missing.includes('imageInputGate'),
    capabilityComposition: !missing.includes('capabilityComposition'),
    nativeToolCalls: !missing.includes('nativeToolCalls'),
    requestBudget: !missing.includes('requestBudget'),
    toolOutputPath: !missing.includes('toolOutputPath'),
    contextWindowBudget: !missing.includes('contextWindowBudget'),
    capabilityPackages: !missing.includes('capabilityPackages'),
  });
}

// Canonical accessor for callers outside this module (the ?e2e=1 seam and
// the status subscription). Returns null when this deployment has no
// runtime session.
export function runtimeSession() {
  return ensureRuntimeSession();
}

// The underlying interpreter instance (test/e2e seams; documented on the
// session as Runtime-internal). Kept so existing browser suites drive the
// SAME object the session drives.
export function pythonRuntime() {
  const s = ensureRuntimeSession();
  return s ? s.pythonRuntime() : null;
}

// M2a: the runtime worker assets this page was built with (e2e seam for
// suites that instrument the documented worker seam; never used by the
// product execution chain, which passes sources through the runtime).
export function runtimeWorkerAssets() {
  return { pyWorkerSource: PY_WORKER_SOURCE, grepWorkerSource: GREP_WORKER_SOURCE };
}

// Configure the interpreter with the plugin payload set THIS task's
// TaskEnvironment needs (instance.prepare): a changed extension key means
// the configured interpreter holds a different plugin set, so prepare
// validates the NEW payload first, then rebuilds the payload set — the
// next boot installs it before READY (never a lazy install-on-import).
// Same-key preparation is a no-op and nothing here boots the interpreter
// or downloads assets: a text-only task performs zero Python work.
// With no python plugins (null key) this returns the runtime to core-only.
// ---------- product mutation policy (M1b, repository split) ----------
// The Locus skill-identity protection is PRODUCT policy, not runtime:
// LocusMutationPolicy (src/mutation-policy.js, an explicit import since
// M3c) owns the /home/locus/.skills rules; the generic runtime only
// consumes the operation-aware port (checkMove / checkRemove /
// isPolicyRefusal) via the execution context. EVERY bash execution
// carries it — a missing policy implementation fails LOUDLY here instead
// of silently running shell mutations unprotected.
let mutationPolicyResolved = null;
function taskMutationPolicy() {
  if (mutationPolicyResolved) return mutationPolicyResolved;
  if (!LocusMutationPolicy || typeof LocusMutationPolicy.create !== 'function') {
    throw new Error('Locus mutation policy unavailable; refusing to run shell commands without the skill-protection policy');
  }
  mutationPolicyResolved = LocusMutationPolicy.create();
  return mutationPolicyResolved;
}

// Configure the session's interpreter with the plugin payload set THIS
// task's TaskEnvironment needs (session.prepare): a changed extension key
// means the configured interpreter holds a different plugin set, so
// prepare waits for in-flight executions, validates the NEW payload
// first, then rebuilds the payload set — the next boot installs it before
// READY (never a lazy install-on-import). Same-key preparation is a
// no-op and nothing here boots the interpreter or downloads assets: a
// text-only task performs zero Python work. With no python plugins (null
// key) this returns the runtime to core-only. A validation failure is
// all-or-nothing inside prepare: the previously configured payload
// survives intact. A cancel/reset/dispose landing while prepare waited
// for the in-flight barrier refuses the configuration (no late effect).
async function preparePythonRuntimeForEnvironment(env, signal) {
  const s = await whenRuntimeSession();
  if (!s) return;
  const wanted = env ? env.pythonExtensionKey : null;
  // A null key means the core-only runtime: the payload is cleared
  // explicitly (buildExtensions validates strict shapes and rejects
  // key: null payloads).
  const payload = wanted === null || !capabilityManager
    ? null
    : capabilityManager.pythonExtensionPayload(env);
  // The TASK's signal rides along: the runtime refuses to configure for a
  // task whose signal already aborted or dies while the prepare barrier
  // waits (cancellation-shaped, so the runner's existing classification
  // reads it as a cancellation).
  await s.prepare({ python: payload, signal: signal });
}

const UPLOAD_ROOT = '/mnt/upload';
const ARTIFACTS_ROOT = '/mnt/download';

const REMEMBER_SESSION_KEY = 'bar.v0.rememberSessionKey.v1';
const SESSION_CONFIG_KEY = 'bar.v0.sessionConfig.v1';

const DEFAULTS = {
  apiKey: '',
  apiBase: 'https://api.deepseek.com/anthropic',
  model: 'deepseek-flash',
  proxy: '',
  dialect: 'auto',
  maxTokens: null,
  contextWindow: null,
  // Task-limit settings (harness AgentSession deps.maxToolCalls /
  // deps.toolResultMaxChars, PR #15): per-task tool-call budget and the
  // per-result truncation cap, both USER configuration with fixed
  // invalid/out-of-range fallbacks.
  maxToolCalls: 128,
  toolResultMaxChars: 40000,
  ...TOOL_RENEWAL_DEFAULTS,
  // D12: remembering on this device is the default; the checkbox starts
  // checked and only an explicit user choice turns it off (persisted as
  // the `rememberApiKey` setting, '0').
  remember: true,
};

// Anthropic Messages applies this native cap when maxTokens is omitted.
// Product passes the effective value to Harness so context-window budgeting
// reserves the same output space the adapter will request. The persisted UI
// setting remains null, and OpenAI adapters continue to omit their cap.
const ANTHROPIC_NATIVE_OUTPUT_TOKENS = 16384;

// An empty maxTokens setting leaves the provider's native output limit in
// control. A supplied value must be a positive safe integer.
function parseMaxTokens(v) {
  if (v == null || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isSafeInteger(n) && n > 0 ? n : DEFAULTS.maxTokens;
}

// Optional model context window in tokens (DECISIONS.md D5: user
// configuration, never inferred). Empty / invalid → null (unknown).
function parseContextWindow(v) {
  if (v == null || v === '') return null;
  const n = typeof v === 'number' ? v : Number.parseInt(String(v), 10);
  return Number.isInteger(n) && n > 0 ? n : null;
}

// Per-task tool-call budget (harness PR #15 allows 8–1000). Empty /
// invalid / out-of-range → default, the same fallback rule as maxTokens.
function parseMaxToolCalls(v) {
  const n = typeof v === 'number' ? v : Number.parseInt(String(v || ''), 10);
  return Number.isInteger(n) && n >= 8 && n <= 1000 ? n : DEFAULTS.maxToolCalls;
}

// Per-result tool-output truncation cap in characters (harness PR #15
// allows 2000–400000). Empty / invalid / out-of-range → default.
function parseToolResultMaxChars(v) {
  const n = typeof v === 'number' ? v : Number.parseInt(String(v || ''), 10);
  return Number.isInteger(n) && n >= 2000 && n <= 400000 ? n : DEFAULTS.toolResultMaxChars;
}

function sessionGet(key) {
  try { return sessionStorage.getItem(key); } catch (e) { return null; }
}
function sessionSet(key, value) {
  try { sessionStorage.setItem(key, value); } catch (e) {}
}
function sessionRemove(key) {
  try { sessionStorage.removeItem(key); } catch (e) {}
}

function loadSettings() {
  const s = Object.assign({}, DEFAULTS);
  if (sessionGet(REMEMBER_SESSION_KEY) !== '1') return s;
  let cfg = null;
  try { cfg = JSON.parse(sessionGet(SESSION_CONFIG_KEY) || 'null'); } catch (e) {}
  if (!cfg) return s;
  for (const k of ['apiKey', 'apiBase', 'model', 'proxy', 'dialect', 'maxTokens', 'contextWindow', 'maxToolCalls', 'toolResultMaxChars']) {
    if (cfg[k]) s[k] = cfg[k];
  }
  s.maxTokens = parseMaxTokens(s.maxTokens);
  s.contextWindow = parseContextWindow(s.contextWindow);
  s.maxToolCalls = parseMaxToolCalls(s.maxToolCalls);
  s.toolResultMaxChars = parseToolResultMaxChars(s.toolResultMaxChars);
  Object.assign(s, toolRenewalSettings(cfg));
  s.remember = true;
  return s;
}

// Test/demo hook seam: tests inject model/tool/directory fakes without
// touching runtime code. Production builds simply never set this.
function hooks() {
  return (typeof window !== 'undefined' && window.__LOCUS_HOOKS__) || null;
}

let conversationSeq = 1;

function durableId(prefix) {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return prefix + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
}

export const store = reactive({
  settings: loadSettings(),
  settingsOpen: false,
  settingsTesting: false,
  settingsResult: null, // { ok, message }
  // One-shot deep link: the composer's capability-row "Settings…" button
  // names a capability to scroll to once the panel renders, then the panel
  // clears it. Null = no scroll requested.
  settingsScrollTarget: null,

  conversations: [],
  activeConversationId: null,
  liveConversationId: null, // conversation bound to the current AgentSession session

  busy: false,
  stream: { conversationId: null, phase: 'idle', text: '', reasoning: '' },
  get cancelling() { return this.stream.phase === 'aborting'; },

  // Projection of the ApprovalController's canonical pending state (set
  // via its onChange hook). Null = nothing awaiting a human decision.
  // Approval is orthogonal to the task lifecycle: while this is set the
  // running task is still ALIVE — runState stays 'running', only the
  // composer/card reflect the suspension.
  pendingApproval: null,

  workspaceName: null, // null = not mounted
  workspacePermission: 'none', // none | granted | prompt | denied | stale
  workspaceHandleAvailable: false,

  storageStatus: { mode: 'memory', dbName: 'locus', schemaVersion: 2, opfs: false, persistent: null, usage: null, quota: null, error: null, persistenceHealth: 'healthy', lastPersistenceError: null },
  storageNotice: null,

  // Read-only projection of the image-capability registry for Settings
  // (docs/IMAGE-INPUT.md): { state: supported|unsupported|unknown,
  // source: user|probe|builtin|provider-rejection|none } or null.
  imageCapability: null,

  plusMenuOpen: false,
  rightRailCollapsed: false,
  // Drawer open/close is PURE presentation state: it never enters
  // AgentSession, provider history, or any runtime structure.
  sidebarDrawerOpen: false,  // <700px: sidebar as left overlay drawer
  contextDrawerOpen: false,  // <1100px: context rail as right overlay drawer
  narrowLayout: false,       // reactive mirror of the single <1100px matchMedia boundary
  terminalOpen: false,
  sidebarSearch: '',

  // Uploads are real browser File objects held by the VFS at
  // /mnt/upload (read-only to the agent). attachments is UI metadata
  // mirroring what the user put there: { name, path, size, type }.
  attachments: [],
  attachmentsWired: true,

  // Downloadable artifacts: files the agent wrote under /mnt/download.
  // Refreshed on boot and after every tool_result (telemetryVersion).
  artifacts: [],

  pythonStatus: 'cold',

  // Capability Composition v1: reactive projection of the (non-reactive)
  // CapabilityManager. Mutator actions re-sync it; the manager itself
  // stays a plain page-session object (frozen TaskEnvironments must
  // never become Vue reactive proxies).
  capabilities: [],
  // Capability packages (D10): queued non-loaded notices from the
  // boot-time verification — { id, version, status, mismatched, message }.
  // 'mismatch' notices offer Continue or Skip for now; dismissed ones are dropped
  // without touching storage.
  capabilityPackageNotices: [],
  officialCapabilityImportId: null,
  // C3 phase-2 §5.4: capability id whose mismatch was ACCEPTED — its
  // servers all went needs-connection (records kept as "the last
  // connection") and the settings card explains the re-confirmation.
  // Cleared when another capability is accepted or the panel shows it.
  mcpRelockNoticeFor: null,
  // D15 first-connect / credential-rejected recovery: the ONE
  // in-task connection card. null, or
  //   { conversationId, serverId, capabilityId, serverDisplayName, url,
  //     credentialName, flavor: 'firstConnect' | 'credentialRejected',
  //     reason, httpStatus, tool, credentialVersion,
  //     status: 'pending' | 'dismissed' | 'connected', toolCount? }
  // 'dismissed' keeps the card collapsed as the manual recovery entry (the
  // task itself is untouched); 'connected' offers "Continue task".
  connectionCard: null,
  // Where the user entered a connection from: 'settings' (stay on the
  // card) or 'chat' (after a verified connect, close Settings and return
  // to the composer — the draft was never touched).
  connectionReturn: 'settings',
  // Bumped to ask the composer to take focus (the return-to-chat step).
  composerFocusRequest: 0,
  // Settings deep link by section testid suffix ('model' | 'connections' |
  // 'capabilities'); consumed by the panel's scroll helper.
  settingsSectionTarget: null,
  // The server id whose connect panel the Connections section opens right
  // away (the chat / mention entry lands directly on that form). One
  // deep link at a time; consumed by the panel.
  connectionPanelServerId: null,
  // C3 §6: whether THIS harness generation supports durable "Always
  // allow" grants (the ApprovalCard offers the button only then).
  persistentApprovalsSupported: harnessDeclaresPersistentApprovalGrants(),
  // C3 §6: reactive projection of the durable grants for the settings
  // list — written ONLY by refreshAlwaysAllowed().
  alwaysAllowed: [],
  // The one in-flight import shown by the confirmation dialog (both entry
  // points — the settings panel and the /mnt/download list — share it):
  // null | { source: 'file' | 'path', label, summary } | { source, label, diagnostics }
  capabilityImport: null,
  // The installed-packages projection for the settings panel (D10 §5):
  // { durable, packages: [...] } from capabilityPackageList().
  capabilityPackages: { durable: true, packages: [] },
  telemetryVersion: 0, // bumped on tool_result so rails re-read Telemetry.records
});

export const activeConversation = computed(() =>
  store.conversations.find((c) => c.id === store.activeConversationId) || null);

export const isViewingLive = computed(() =>
  store.activeConversationId === store.liveConversationId);

// ---------- runtime wiring ----------

// ---------- model client through the HARNESS transfer layer (M2b/M3c) ----
// The Product owns the user's settings; the Harness owns the protocol.
// M3c: the legacy page-global `Model` singleton was DELETED with the
// classic core — its product-visible role is this plain Product-owned
// state object: `applySettings()` is the ONLY writer, every request
// captures from it at client creation (a mid-request settings change can
// never alter this request's endpoint, credentials, dialect or
// transport). The transport seam is an EXPLICIT Product port
// (setProductModelTransport — the ?e2e=1&wire=1 fake installs through
// it; production never sets it, so requests use the real fetch).
const productModel = {
  apiKey: '',
  apiBase: DEFAULTS.apiBase,
  model: DEFAULTS.model,
  proxy: '',
  dialect: DEFAULTS.dialect,
  transport: null,
};

// Explicit Product configuration port: install a transport for the NEXT
// captured requests (test/e2e only — a non-function clears the seam).
// The harness captures transport/relay per request entry, so a mid-run
// swap never reshapes an in-flight request.
export function setProductModelTransport(transport) {
  productModel.transport = typeof transport === 'function' ? transport : null;
}

function productModelConfig() {
  return {
    apiKey: productModel.apiKey,
    apiBase: productModel.apiBase,
    model: productModel.model,
    proxy: productModel.proxy,
    dialect: productModel.dialect,
  };
}

function productModelTransportOpts() {
  return {
    transport: typeof productModel.transport === 'function' ? productModel.transport : undefined,
    // Product-page hosting: the same-origin /proxy relay exists only on a
    // hosted (non-file://) deployment. Explicit Product configuration —
    // the harness captures the decision at each request entry.
    relayEligible: () => (typeof window !== 'undefined' && !!window.location
      && String(window.location.protocol) !== 'file:'),
  };
}

const streamController = createStreamController({ onChange: (state) => { store.stream = state; } });
// The Harness emits model_call_failed with text only. Bind the original
// error metadata to the task signal while the typed error is available.
const modelFailures = new WeakMap();

function productModelClient(body, opts) {
  return createModelClient({ config: productModelConfig(), ...productModelTransportOpts() })
    .call(Object.assign({ model: productModel.model }, body), opts);
}

function wiredModelClient(body, opts) {
  const h = hooks();
  const call = h && typeof h.modelClient === 'function' ? h.modelClient.bind(h) : productModelClient;
  return streamController.call(call, body, opts).catch(async (e) => {
    // Authoritative provider rejection of IMAGE input (docs/IMAGE-INPUT.md):
    // ONLY an explicit model-level capability rejection (classifier kind
    // 'model_unsupported' — e.g. "this model does not support image input")
    // downgrades the registry. A rejected/corrupt IMAGE INSTANCE
    // ('invalid_image') or an unsupported FORMAT ('mime_unsupported') is an
    // input failure, never capability evidence: the registry keeps its
    // previous state. Auth/quota/404/5xx/timeouts/parse failures and any
    // other ambiguous error never do either. The error is rethrown
    // unchanged — the agent's conservative fallback policy applies (no
    // automatic image-less resend, no double inference).
    try {
      if (classifyImageProviderError(e).kind === 'model_unsupported') {
        const identity = imageInputIdentity();
        const s = ensureImageStores();
        if (identity && s) await s.registry.recordProviderRejection(identity, e && e.message);
      }
    } catch (ignored) { /* registry best-effort on the error path */ }
    if (opts?.signal && e instanceof Error) {
      modelFailures.set(opts.signal, {
        name: e.name,
        ...(Number.isInteger(e.status) && { status: e.status }),
      });
    }
    throw e;
  });
}

// M2a (repository split): the PRODUCT side of the execution-authorization
// boundary (contract §3.5). The Runtime's network port receives a
// semantic-neutral request ({ kind, action, resource, policyKey }) with NO
// chat identity; this adapter adds the Product-side identity (live
// conversation + session generation) when forwarding to the page's
// ApprovalController — byte-identical approval payloads downstream.
function productNetworkAuthorization() {
  const conversationId = runningConversationId || store.liveConversationId || null;
  const taskGeneration = session.generation;
  return {
    request: (req, opts) => approvals.request(Object.assign({}, req, {
      conversationId,
      taskGeneration,
    }), opts),
  };
}

// ---------- product ToolPort (M2b contract §3.2; M2c shared factory) ----
// The Harness consumes { definitions(), execute({ name, input, context }) }.
// Since M2c the composition lives in src/product/tool-adapter.js — the SAME
// factory the joint integration suites drive; this wiring supplies the
// production pieces: the product tool registry (src/tools.js — bash /
// cloud_bash names, descriptions, schemas and refusals unchanged), the
// hooks-seam/executeTool execution path, the one-time runtime session
// resolution, the Locus mutation policy and the authorization adapter. The
// task's context carries { filesystem, signal }; everything Product-side
// closes over here, never travels through the Harness.
// M3c: the tool registry and the execution path are the Product modules
// imported above (no typeof guards — module linkage guarantees them);
// the hooks seam stays the ?e2e=1 injection point in front of the REAL
// executor.
const productToolPort = createLocusToolPort({
  definitions: () => AGENT_TOOL_DEFINITIONS.slice(),
  execute: (name, input, workspace, o) => {
    const h = hooks();
    if (h && typeof h.toolExecutor === 'function') return h.toolExecutor(name, input, workspace, o);
    return executeTool(name, input, workspace, o);
  },
  resolveRuntimeSession: whenRuntimeSession,
  mutationPolicy: taskMutationPolicy,
  authorization: productNetworkAuthorization,
  // C3: the runtime credential port — same injection path as
  // authorization; undefined on an unsupported generation.
  credentials: productCredentialPort ? (() => productCredentialPort) : null,
  // C3 phase-2: THIS task's MCP port, resolved PER CALL so a port built
  // for a task that already ended can never ride into a later one. Null
  // on the declared degrades (no capabilityMcp harness declaration, or a
  // runtime without mcpClient — the shell then reports unavailable).
  mcp: mcpTaskPortActive ? (() => activeTaskMcpPort) : null,
});

// The full MCP execution gate (§10.3 degrade rules): the harness must
// declare capabilityMcp (connection service + elicitation kind exist)
// AND the runtime must declare mcpClient (the shell command exists).
// Only the PORT injection needs both — the connection dialogs stay
// available when just the runtime side is missing.
function mcpTaskPortActive() {
  return !!mcpConnections && runtimeDeclaresMcpClient();
}

// Conversation identity semantics — three DIFFERENT concepts, never merge:
//   activeConversationId  — which conversation the user is looking at.
//   liveConversationId    — which conversation the current AgentSession
//                           session maps to (moved by newTask/mountFolder).
//   runningConversationId — which conversation the in-flight runtime task's
//                           events MUST project into, bound at submit() time.
// A task's events follow the task, not whichever conversation happens to be
// live when a tail event (warning/session_changed/task_end) arrives.
let runningConversationId = null;
// Task↔conversation binding owner (id of the runner task that currently
// owns runningConversationId). Released by onTaskEnd, guarded by id so a
// late finish of an older task can never release a newer task's binding.
let boundTaskId = null;
// Task-id → conversation-id for EVENT ROUTING (lifecycle fix): a task's
// events carry the task id captured AT EXECUTION START; this map resolves
// them back to the conversation they belong to, even when the event
// arrives after another task was admitted. Entries are deleted in
// onTaskEnd — which runs AFTER the runner published the final task_end,
// so the terminal projection itself still resolves — and after that a
// late tail of a released task is dropped, never projected.
const taskEventTargets = new Map();
const textOnlySubmissions = new Set();

let persistenceContext = null;
let persistenceBootPromise = null;
let persistenceBootComplete = false;
const STORAGE_MUTATION_TIMEOUT_MS = 10000;

function reportPersistenceIssue(error, message) {
  const detail = error && error.message ? error.message : String(error || 'unknown persistence error');
  store.storageNotice = (message || 'Durable storage failed') + ': ' + detail;
  if (PersistenceServiceInstance
      && typeof PersistenceServiceInstance.notePersistenceError === 'function') {
    PersistenceServiceInstance.notePersistenceError(error, message || 'persistence');
  }
}

// isPersistenceFailure moved to src/harness/task-runner.js (M1a lifecycle
// fix): ONE classification table shared by the Product and the runner.

function persistConversation(conv) {
  if (!conv || !PersistenceServiceInstance) return Promise.resolve();
  const options = arguments[1] || {};
  return PersistenceServiceInstance.saveConversation(Object.assign({}, conv, {
    // Private counters are useful for deterministic ordering after reload;
    // the actual protocol truth remains in the dedicated stores.
    presentationSequence: conv.presentationSequence || 0,
  })).catch((e) => {
    reportPersistenceIssue(e, 'Conversation snapshot could not be saved');
    if (options.required) throw e;
    return null;
  });
}

function providerConfig() {
  const adapter = getProviderAdapter({ dialect: store.settings.dialect, apiBase: store.settings.apiBase });
  const identity = createProviderIdentity({
    provider: adapter.providerFamily || adapter.dialect,
    adapterId: adapter.adapterId || adapter.dialect,
    dialect: adapter.dialect,
    apiBase: store.settings.apiBase,
    model: store.settings.model,
  });
  return {
    provider: identity.provider,
    adapterId: identity.adapterId,
    dialect: identity.dialect,
    apiBase: store.settings.apiBase,
    model: store.settings.model,
    endpointIdentity: identity.endpointIdentity,
    protocolVersion: identity.protocolVersion,
  };
}

// ---------- harness provider sessions (M1a) ----------
// The replay/session-preparation logic lives in the HARNESS
// (provider-session port, through the transfer layer since M3c). This
// adapter is the Product's ONLY place that maps the Product persistence
// service and the model-adapter identities onto that port. Built LAZILY
// on first use (the service may be replaced by a test before then —
// resolved per call, never captured at import time).
let providerSessionsInstance = null;
function providerSessionsAdapter() {
  if (providerSessionsInstance) return providerSessionsInstance;
  if (!PersistenceServiceInstance) return null;
  providerSessionsInstance = createProviderSessions({
    persistence: {
      get: (name, key) => PersistenceServiceInstance.get(name, key),
      loadProviderSession: (conversationId) => PersistenceServiceInstance.loadProviderSession(conversationId),
      loadProviderFrames: (sessionId) => PersistenceServiceInstance.loadProviderFrames(sessionId),
      loadNormalizedMessages: (conversationId) => PersistenceServiceInstance.loadNormalizedMessages(conversationId),
      saveProviderSession: (row) => PersistenceServiceInstance.saveProviderSession(row),
      appendProviderFrame: (frame) => PersistenceServiceInstance.appendProviderFrame(frame),
      saveNormalizedMessage: (row) => PersistenceServiceInstance.saveNormalizedMessage(row),
    },
    persistConversation: (conv, opts) => persistConversation(conv, opts),
    reportIssue: (error, message) => reportPersistenceIssue(error, message),
    getAdapter: (config) => getProviderAdapter(config),
    providerConfig: providerConfig,
    createProviderIdentity: createProviderIdentity,
    projectHistory: (messages, dialect) => projectNormalizedHistory(messages, dialect, projectionOptions()),
    // Review round F3: the replay validators are Harness semantics — the
    // defaults in createProviderSessions (the harness replay-validation
    // module, through the transfer layer) apply; the Product provides
    // only storage/config/projection adapters.
    durableId: durableId,
    now: () => new Date().toISOString(),
  });
  return providerSessionsInstance;
}

// restoreSessionForConversation / makePersistenceContext moved to
// src/harness/provider-session.js (M1a); use
// providerSessions.restoreInto(session, conv) and
// providerSessions.makeContext(conv, providerSession).

// ---------- task output files (the Files created in this task row) ----------
// Basis (owner task 2026-10-31): the download provider write journal
// (journalDownloadProvider, below) records EVERY write to the LIVE
// /mnt/download provider with a timestamp — in-task agent writes route
// to the same provider object — so a task's produced files are the
// journal DIFF against the snapshot taken at its task_start: entries
// that appeared or were re-written (timestamp moved) while it ran. This
// catches new AND modified files, is independent of tool-result text
// formats, and needs no list-refresh timing; deletions are journal
// removals and never listed. Chosen over parsing tool results for write
// records (format-coupled) and over before/after refreshArtifacts diffs
// (racy, and {path,size} carries no mtime).
const taskDownloadWriteSnapshots = new Map(); // conversation id → Map(rel path → epoch ms)

function snapshotTaskDownloadWrites(conversationId) {
  if (conversationId == null) return;
  taskDownloadWriteSnapshots.set(conversationId, new Map(downloadWriteRecency));
}

function collectTaskOutputFiles(conv, conversationId) {
  const snap = taskDownloadWriteSnapshots.get(conversationId);
  taskDownloadWriteSnapshots.delete(conversationId);
  if (!snap || conv == null) return;
  const produced = [];
  downloadWriteRecency.forEach((ts, rel) => {
    if (snap.get(rel) !== ts) produced.push(ARTIFACTS_ROOT + '/' + rel);
  });
  if (!produced.length) return;
  // Attach to THIS task's last assistant message — in a continued
  // conversation every task keeps its own row under its own closing
  // message. A task that ends without a final text shows no row.
  for (let i = conv.items.length - 1; i >= 0; i--) {
    if (conv.items[i] && conv.items[i].kind === 'assistant') {
      conv.items[i].taskOutputFiles = produced.sort();
      return;
    }
  }
}

function handleRuntimeEvent(event) {
  // Task-identity routing (lifecycle fix): a stamped event belongs to the
  // conversation its task bound AT EXECUTION START — never to whichever
  // task/conversation is live when the event arrives. A late tail of an
  // already-released task is DROPPED here, BEFORE any projection, so it
  // can neither pollute the next task's conversation/UI nor bump its
  // telemetry. Unstamped events (session-level diagnostics outside any
  // task) keep the legacy fallback routing.
  let targetId;
  if (event && event.taskId !== undefined) {
    targetId = taskEventTargets.get(event.taskId) || null;
    if (targetId == null) return;
  } else {
    targetId = runningConversationId !== null ? runningConversationId : store.liveConversationId;
  }
  const conv = store.conversations.find((c) => c.id === targetId);
  if (conv) {
    const task = event.code === 'model_call_failed' ? taskRunner.activeTask() : null;
    const modelFailure = task && task.id === event.taskId ? modelFailures.get(task.signal) : null;
    if (modelFailure) modelFailures.delete(task.signal);
    const presentationEvent = modelFailure ? { ...event, modelFailure } : event;
    streamController.project(conv, presentationEvent, (entry) => {
      LocusProjector.projectEvent(conv, entry);
      conv.presentationSequence = (conv.presentationSequence || 0) + 1;
      PersistenceServiceInstance?.appendPresentationEvent(conv.id, conv.presentationSequence, entry)
        .catch((e) => reportPersistenceIssue(e, 'Presentation event could not be saved'));
    });
    if (event.type === 'task_start') {
      snapshotTaskDownloadWrites(targetId);
    }
    if (event.type === 'task_end') {
      collectTaskOutputFiles(conv, targetId);
    }
    persistConversation(conv);
  }
  if (event.type === 'tool_result') store.telemetryVersion++;
  // The harness task runner observes the pipeline LAST: it records
  // task_start/termination intent only for events carrying the active
  // task's own identity. The single final task_end is published by the
  // runner at the REAL completion boundary (run body returned + necessary
  // finalize), and onTaskEnd — which releases the binding — runs AFTER
  // that publication, so this projection still finds the task's routing
  // entry alive. The binding and busy flags are not released anywhere
  // above — onTaskEnd owns them, guarded by task id.
  taskRunner.observeEvent(event);
}

// M2b: the agent session resolves through the HARNESS public entry.
export const session = (() => {
  // Test/demo injection seam (same family as the hooks toolExecutor /
  // modelClient ports): window.__LOCUS_HOOKS__.sessionFactory stands in
  // for the REAL createAgentSession in Node suites that pin the STORE's
  // event routing with a scriptable session fake. Production builds
  // never set it — the real harness session below is the only path.
  const h = hooks();
  const createSession = (h && typeof h.sessionFactory === 'function')
    ? h.sessionFactory
    : createAgentSession;
  return createSession({
    modelClient: wiredModelClient,
    // Task-limit settings reach the harness AgentSession as creation deps
    // (PR #15) — store.settings is parsed by loadSettings() above, and
    // applySettings() keeps the live session in sync on later changes.
    maxToolCalls: store.settings.maxToolCalls,
    toolResultMaxChars: store.settings.toolResultMaxChars,
    ...toolRenewalSettings(store.settings),
  // M2b: the session consumes the PRODUCT ToolPort (definitions snapshot
  // + execution); the description port adapts the runtime's public
  // describeCommands(); the Locus behavior notes come from product-prompt.
  toolPort: productToolPort,
  descriptionPort: productDescriptionPort(whenRuntimeSession),
  environmentNotes: (ctx) => locusEnvironmentNotes(Object.assign({}, ctx, {
    toolOutputs: historyMountActive && harnessDeclaresToolOutputPath(),
  })),
  emit: handleRuntimeEvent,
  // M2a: the session boundary resets the runtime SESSION (the interpreter
  // inside it dies: globals/modules/tmp — verified assets and the session
  // object survive), the SAME session task preparation configured.
  onSessionReset: () => { const s = ensureRuntimeSession(); if (s) s.reset(); },
  });
})();

// ---------- harness task runner (M1a) ----------
// Owns admission, the task-lifetime controller, prepare→run→settle
// ordering and the storage-mutation quiesce gate. The Product side of
// the split: prepareTask below supplies conversation binding, image
// building, provider-session persistence, VFS/Python preparation.
const taskRunner = createTaskRunner({
  emit: handleRuntimeEvent,
  prepare: (task) => prepareTask(task),
  sessionEpoch: () => session.generation,
  // No finalizeTask registered, deliberately: an audit of every write on
  // the completion path (persistConversation in handleRuntimeEvent /
  // taskFailedProductPart, appendPresentationEvent) found them all to be
  // OPTIONAL, failure-tolerant saves — none is a completion condition of
  // the task. Required writes (ensureSession, first user frame, run
  // checkpoints) are awaited inside prepare/run and classify through the
  // failure table; the finalizeTask seam stays available for a PROVEN
  // necessary completion write (M1b reconsideration point).
  onTaskEnd: (task) => {
    // Exactly once per task, AFTER the final task_end was published (the
    // projection above could still resolve this task's routing entry) and
    // before its ended promise resolves. Guarded by task id: a late
    // finish of an older task never releases a newer task's binding.
    if (boundTaskId === task.id) {
      runningConversationId = null;
      boundTaskId = null;
    }
    taskEventTargets.delete(task.id);
    store.busy = false;
    streamController.settle();
    // C3 §8.5/§6.7: any still-pending elicitation form settles cancelled
    // with the task (idempotent second insurance beside the task's own
    // signal), and THIS task's MCP port is dropped — the real runtime
    // client (sessions, DELETEs, streams, form state) is disposed through
    // the SAME port object the task's commands received as context.mcp.
    // The DELETEs are best-effort and not awaited: cleanup never blocks
    // the task end. Guarded by task id like the binding release.
    if (activeTaskMcpPortTaskId === task.id) {
      approvals.cancelAll('task_end');
      const port = activeTaskMcpPort;
      activeTaskMcpPort = null;
      activeTaskMcpPortTaskId = null;
      if (port) {
        try { disposeMcpTaskClient(port); } catch (e) { /* contained */ }
      }
    }
  },
});

// Approval Framework v1 (src/approval.js): the controller is the CANONICAL
// owner of pending approval state; this store only mirrors it through
// onChange so the UI can render an ApprovalCard. A pending approval is a
// suspension of the SAME task — it never touches runState, provider
// history, or persistence. Session grants live in the controller's memory
// for this page session only (cleared by resetAllData / page reload).
//
// ?e2e=1 TEST SEAM (never set in production): window.__e2eObserverFailure
// makes these observer callbacks throw so browser e2e can prove a throwing
// observer cannot break approval settlement (docs/APPROVALS.md,
// "Observer failures"). The controller contains every throw; the flag is
// only ever set by e2e page scripts.
function e2eObserverFailureWanted(kind) {
  return typeof window !== 'undefined'
    && !!window.__e2eObserverFailure
    && window.__e2eObserverFailure[kind] === true;
}
// M2b: approval semantics resolve through the HARNESS entry (the same
// class the page's classic set published — one copy per page).
// C3 (docs/C3-CREDENTIALS-MCP.md §6): the durable "Always allow" port —
// load/add/remove over the persistence `approvalPersistentGrants` meta
// key. add/remove read-modify-write; a storage failure THROWS and is
// contained by the harness (the grant retracts to session scope). No port
// on an unsupported generation: scope 'persistent' is then invalid_scope.
export const approvals = createApprovalController({
  persistentGrants: PersistenceServiceInstance ? {
    load: () => PersistenceServiceInstance.loadApprovalGrants(),
    add: async (policyKey) => {
      const keys = await PersistenceServiceInstance.loadApprovalGrants();
      if (!keys.includes(policyKey)) keys.push(policyKey);
      await PersistenceServiceInstance.saveApprovalGrants(keys);
    },
    remove: async (policyKey) => {
      const keys = await PersistenceServiceInstance.loadApprovalGrants();
      await PersistenceServiceInstance.saveApprovalGrants(keys.filter((k) => k !== policyKey));
    },
  } : undefined,
  onChange: (pending) => {
    if (e2eObserverFailureWanted('onChange')) throw new Error('e2e injected onChange failure');
    store.pendingApproval = pending;
  },
  onEvent: (name, data) => {
    if (e2eObserverFailureWanted('onEvent')) throw new Error('e2e injected onEvent failure');
    // Debug hook: the event stream is observability-only for the store.
  },
});

// Resolve the CURRENT pending approval from UI input. Stale ids (old card,
// late click) are no-ops inside the controller — they can never resolve a
// newer request. Returns true when a decision was applied. A persistent
// decision lands in the controller's in-memory grant set synchronously, so
// the settings-list projection refreshes right here.
export function resolveApproval(requestId, decision) {
  const applied = approvals.resolve(requestId, decision);
  if (applied) refreshAlwaysAllowed();
  return applied;
}

// Escape-path resolution, kind-aware (docs/APPROVALS.md + docs/IMAGE-INPUT.md):
//   permission  → deny the current action only; the task keeps running.
//   capability  → CANCEL the decision, never answer it. Escape means "not
//                 now", not "No, this model is text-only" — nothing is
//                 written to the capability registry; the gate treats the
//                 image as unsent for this run and does not re-ask.
//   confirmation→ CANCEL the mutation (behavior changes never ride an
//                 implicit deny that might be read as a lasting verdict;
//                 the model is simply told the change did not happen).
//   elicitation → CANCEL the form (C3 §8.4: Escape is "not now", never a
//                 refusal — the server is told action:"cancel"; 'deny' is
//                 not even a legal outcome for this kind).
export function denyApproval() {
  const pending = store.pendingApproval;
  if (!pending) return false;
  if (pending.kind === 'capability' || pending.kind === 'confirmation'
    || pending.kind === 'elicitation') {
    return approvals.cancel(pending.id, 'escape');
  }
  return approvals.resolve(pending.id, { outcome: 'deny', scope: 'once' });
}

// Dismiss path for kinds without an allow decision in v1 (reserved).
export function cancelApproval(requestId) {
  const pending = store.pendingApproval;
  if (!pending || (requestId && pending.id !== requestId)) return false;
  return approvals.cancel(pending.id, 'dismissed');
}

// ---------- "Always allow" list (C3 §6; the C3-P1b settings UI) ----------
// Readable label for one durable grant. Network grants are keyed per
// origin — the runtime's prefix is `network-write:<origin>` (the spec
// spells the same key `network:write:<origin>`; both spellings render the
// friendly label); anything else displays the raw policyKey.
export function alwaysAllowLabel(policyKey) {
  const m = /^network[:-]write:(.+)$/.exec(String(policyKey || ''));
  return m ? 'Write requests to ' + m[1] : String(policyKey || '');
}

export function listAlwaysAllowed() {
  if (!harnessDeclaresPersistentApprovalGrants()) return [];
  return approvals.listPersistentGrants().map((policyKey) => ({
    policyKey,
    label: alwaysAllowLabel(policyKey),
  }));
}

// Re-project the durable grants into the reactive store. Called after a
// grant may have changed (an approval resolved, a revoke, boot restore)
// and when the settings panel opens.
export function refreshAlwaysAllowed() {
  store.alwaysAllowed = listAlwaysAllowed();
}

export async function revokeAlwaysAllowed(policyKey) {
  if (!harnessDeclaresPersistentApprovalGrants()) return;
  await approvals.revokePersistentGrant(policyKey);
  refreshAlwaysAllowed();
}

// ---------- image feedback wiring (docs/IMAGE-INPUT.md) ----------
// AttachmentStore + ModelCapabilityRegistry are lazy: the instances build
// on first use. M3c: AttachmentStore is the Product module imported
// above; the registry class resolves through the HARNESS transfer layer,
// and its persistence dependency is REQUIRED (no global fallback).
let attachmentStoreInstance = null;
let capabilityRegistryInstance = null;

function ensureImageStores() {
  if (!PersistenceServiceInstance) return null;
  if (!attachmentStoreInstance) {
    attachmentStoreInstance = new AttachmentStore({ persistence: PersistenceServiceInstance });
  }
  if (!capabilityRegistryInstance) {
    capabilityRegistryInstance = createModelCapabilityRegistry({ persistence: PersistenceServiceInstance });
  }
  return { store: attachmentStoreInstance, registry: capabilityRegistryInstance };
}

export function getAttachmentStore() { return ensureImageStores() ? attachmentStoreInstance : null; }
export function getCapabilityRegistry() { return ensureImageStores() ? capabilityRegistryInstance : null; }

function imageInputIdentity() {
  if (!getProviderAdapter || !createProviderIdentity) return null;
  try {
    return createProviderIdentity(providerConfig());
  } catch (e) {
    return null;
  }
}

// The ImageInputGate (docs/IMAGE-INPUT.md): consults the registry, asks
// via the Approval Framework (kind 'capability') when unknown, and runs
// the synthetic visual probe on "I don't know" — through the production
// model path (the RAW product client, without the hooks seam, exactly
// like the pre-split global callModel). Per-run askCache is supplied by
// AgentSession.run. M2b: the gate + probe + classifier resolve through
// the HARNESS entry.
async function ensureImageCapability(opts) {
  const s = ensureImageStores();
  const gate = createImageInputGate({
    registry: s.registry,
    approvals: approvals,
    runProbe: (probeOpts) => runImageInputProbe({ signal: probeOpts.signal, callModelFn: productModelClient }),
    identityOf: imageInputIdentity,
  });
  return gate.ensure({
    signal: opts.signal,
    taskGeneration: opts.taskGeneration,
    askCache: opts.askCache,
    conversationId: runningConversationId !== null ? runningConversationId : store.liveConversationId,
  });
}

session.imageInput = {
  ensureCapability: ensureImageCapability,
  resolveAttachment: (attachmentId) => {
    const s = ensureImageStores();
    return s ? s.store.resolveForWire(attachmentId) : Promise.resolve(null);
  },
  unavailableNotice: (result) => imageInputUnavailableNotice(result),
};

// Exact base64 expansion estimate (identical formula to agent.js) for the
// submit-time transport-budget pre-check.
function imageWireEstimate(size) {
  return Math.ceil(Number(size || 0) / 3) * 4 + 256;
}

// "Recheck image capability" (docs/IMAGE-INPUT.md): the user-facing path
// to correct a mistaken Yes/No — clears the persisted override for the
// CURRENT provider identity only. The next image turn falls back to the
// builtin seed or the interactive ask.
export async function recheckImageCapability() {
  const s = ensureImageStores();
  const identity = imageInputIdentity();
  if (!s || !identity) return false;
  const status = await s.registry.forget(identity);
  store.imageCapability = status;
  return true;
}

export async function refreshImageCapability() {
  const s = ensureImageStores();
  const identity = imageInputIdentity();
  if (!s || !identity) {
    store.imageCapability = null;
    return null;
  }
  const status = await s.registry.lookup(identity);
  store.imageCapability = status;
  // Plain snapshot (not the reactive proxy): safe to serialize for
  // callers outside Vue.
  return { state: status.state, source: status.source, checkedAt: status.checkedAt || null, lastProbeAt: status.lastProbeAt || null, lastProbeFailure: status.lastProbeFailure || null, recorded: status.recorded };
}

// The VFS (declared at module scope above) replaces the raw adapter in
// the workspace slot: buildSystemPrompt and the tool executor both
// receive it (buildSystemPrompt reads workspace.workspaceName; tools
// route every path through the mounts).

// ---------- settings ----------

let appliedCredentialIdentity = null;
let appliedApiKey = '';

// The model identity a bytes-per-token calibration belongs to
// (CONTEXT-MANAGEMENT.md §3.2, D5: measured per provider, never inferred
// from the model name). One shared rule for the change detection in
// applySettings and for tagging/compare on persistence.
function currentModelKey() {
  return [productModel.apiBase, productModel.model, productModel.dialect].join('\n');
}

export function applySettings() {
  const nextApiBase = store.settings.apiBase.trim() || DEFAULTS.apiBase;
  const nextDialect = store.settings.dialect || 'auto';
  let nextAdapter = null;
  let nextIdentity = null;
  try {
    const adapter = getProviderAdapter({ dialect: nextDialect, apiBase: nextApiBase });
    nextAdapter = adapter;
    nextIdentity = createCredentialIdentity({
      provider: adapter.providerFamily || adapter.dialect,
      adapterId: adapter.adapterId || adapter.dialect,
      dialect: adapter.dialect,
      apiBase: nextApiBase,
    });
  } catch (e) {
    store.settings.apiKey = '';
    productModel.apiKey = '';
    store.storageNotice = 'Invalid custom endpoint; no remembered credential was loaded.';
  }
  // The key currently in memory belongs to the previously applied
  // destination. Clear it automatically when only the destination changed;
  // a newly typed key is preserved so the user can save endpoint B directly.
  if (appliedCredentialIdentity && nextIdentity
      && JSON.stringify(appliedCredentialIdentity) !== JSON.stringify(nextIdentity)
      && store.settings.apiKey.trim() === appliedApiKey) {
    store.settings.apiKey = '';
  }
  // The model identity BEFORE this apply — a changed identity invalidates
  // the usage-based bytes-per-token calibration (CONTEXT-MANAGEMENT.md
  // §3.2; D5: measured per provider, never inferred from the name).
  const previousModelKey = currentModelKey();
  productModel.apiKey = store.settings.apiKey.trim();
  productModel.apiBase = nextApiBase;
  productModel.model = store.settings.model.trim() || DEFAULTS.model;
  productModel.proxy = store.settings.proxy.trim();
  productModel.dialect = nextDialect;
  appliedCredentialIdentity = nextIdentity;
  appliedApiKey = productModel.apiKey;
  const nextMaxTokens = parseMaxTokens(store.settings.maxTokens);
  store.settings.maxTokens = nextMaxTokens;
  if (session && typeof session.setMaxTokens === 'function') {
    session.setMaxTokens(nextMaxTokens ?? (nextAdapter?.dialect === 'anthropic'
      ? ANTHROPIC_NATIVE_OUTPUT_TOKENS : null));
  }
  const nextContextWindow = parseContextWindow(store.settings.contextWindow);
  store.settings.contextWindow = nextContextWindow;
  if (session && typeof session.setContextWindow === 'function' && harnessDeclaresContextWindow()) {
    session.setContextWindow(nextContextWindow);
  }
  // Task-limit settings take effect on the live session the same way
  // maxTokens does (guarded: injected test sessions may lack the methods;
  // the harness clamps again and records any deviation once).
  const nextMaxToolCalls = parseMaxToolCalls(store.settings.maxToolCalls);
  store.settings.maxToolCalls = nextMaxToolCalls;
  if (session && typeof session.setMaxToolCalls === 'function') {
    session.setMaxToolCalls(nextMaxToolCalls);
  }
  const nextToolResultMaxChars = parseToolResultMaxChars(store.settings.toolResultMaxChars);
  store.settings.toolResultMaxChars = nextToolResultMaxChars;
  if (session && typeof session.setToolResultMaxChars === 'function') {
    session.setToolResultMaxChars(nextToolResultMaxChars);
  }
  const renewals = toolRenewalSettings(store.settings);
  Object.assign(store.settings, renewals);
  session?.setToolBudgetRenewals?.(renewals);
  const nextModelKey = currentModelKey();
  if (nextModelKey !== previousModelKey && session && typeof session.resetTokenCalibration === 'function') {
    session.resetTokenCalibration();
  }
  return !!nextIdentity;
}

export async function persistSettingsIfNeeded() {
  if (!PersistenceServiceInstance) return;
  applySettings();
  const config = providerConfig();
  if (store.settings.remember && !store.settings.apiKey) {
    const saved = await PersistenceServiceInstance.loadRememberedApiKey(config);
    if (saved) {
      store.settings.apiKey = saved;
      productModel.apiKey = saved;
      appliedApiKey = saved;
    }
  }
  // D12: the user's remember choice is itself persisted, so a reload can
  // restore the UNCHECKED state (no remembered key must not read as "the
  // user opted out" — only rememberApiKey === '0' means that).
  store.settings.rememberApiKey = store.settings.remember ? '1' : '0';
  await PersistenceServiceInstance.saveSettings(store.settings);
  await PersistenceServiceInstance.setRememberedApiKey(store.settings.apiKey, !!store.settings.remember, config);
  sessionRemove(REMEMBER_SESSION_KEY);
  sessionRemove(SESSION_CONFIG_KEY);
}

export async function testConnection() {
  applySettings();
  store.settingsTesting = true;
  store.settingsResult = null;
  try {
    // M2b/M3c: the connection check goes through the harness transfer
    // layer's createModelClient — `.verify()` is the client's OWN method
    // (always tests the user-configured model, captured now); the legacy
    // standalone verifyConnection wrapper was deleted upstream.
    await createModelClient({ config: productModelConfig(), ...productModelTransportOpts() }).verify();
    await persistSettingsIfNeeded();
    store.settingsResult = { ok: true, message: 'Connected — ' + productModel.model + ' via ' + productModel.dialect + ' dialect.' };
  } catch (e) {
    store.settingsResult = { ok: false, message: 'Connection failed: ' + modelErrorMessage({ name: e?.name, status: e?.status, message: e?.message || String(e) }) };
  } finally {
    store.settingsTesting = false;
  }
}

// ---------- conversations ----------

function startConversation() {
  const conv = LocusProjector.createConversation(durableId('conversation'));
  conv.presentationSequence = 0;
  store.conversations.unshift(conv); // newest first, Cowork-style recents
  store.activeConversationId = conv.id;
  store.liveConversationId = conv.id;
  persistConversation(conv);
  return conv;
}

export function newTask() {
  // Cancel + reset the old session, but do NOT touch runningConversationId:
  // the old task's tail events (session_changed / task_end) must still
  // project into ITS conversation. The new conversation becomes live/active
  // immediately, yet never receives the old task's events. store.busy stays
  // true until the old task actually ends — the runner's admission is
  // never bypassed by flipping UI flags early.
  //
  // The session-level cancel/reset (not a runner cancel) is what carries
  // the session_changed outcome: an in-run task is aborted through the
  // session's controller, and a still-preparing task is recognized by the
  // runner's epoch guard after its next liveness check.
  const task = taskRunner.activeTask();
  if (task?.phase() === 'preparing') task.cancel('session_changed');
  else if (store.busy) session.cancel();
  session.reset();
  // Session boundary: a pending approval dies with the old task (running
  // approvals normally die via the task's own AbortSignal; this also
  // closes test-only standalone requests). Session GRANTS survive — they
  // belong to the page session, not to a conversation.
  approvals.cancelAll('session_boundary');
  clearAttachments();
  startConversation();
}

export function openConversation(id) {
  store.activeConversationId = id;
}

// ---------- task submission ----------

// Build the durable snapshot + semantic parts for image attachments on
// the submit path (docs/IMAGE-INPUT.md): each image File at /mnt/upload
// is snapshotted into the AttachmentStore BEFORE the user frame is
// persisted, so persisted history references durable bytes, never the
// ephemeral File. Files stay in /mnt/upload regardless — a rejected or
// unsent image never deletes the user's upload.
async function buildImageUserContent(input, taskCompat, textOnly) {
  if (textOnly) return { parts: null, blocked: false };
  const images = store.attachments.filter((a) => a && String(a.type || '').toLowerCase().startsWith('image/'));
  if (!images.length) return { parts: null, blocked: false };
  // M2c review (F1): the explicit product rule for a missing OPTIONAL
  // harness capability (imageInputGate — PRODUCT_CORE_REQUIREMENTS),
  // consumed from THIS task's frozen compatibility decision (never a fresh
  // declaration read): text-only degrade through the SAME visible warning
  // path as a missing attachment store — no attachment read, no ingest, no
  // capability probe, no image send; the user's uploaded files are kept.
  // No approval/cancellation/persistence guarantee is affected. A null
  // decision (task already dead at the gate) keeps the pre-existing path.
  if (taskCompat && !taskCompat.imageInputGate) {
    const conv = store.conversations.find((c) => c.id === store.liveConversationId);
    if (conv) {
      LocusProjector.projectEvent(conv, { type: 'warning', code: 'image_attachment_rejected',
        message: 'Images cannot be attached: the harness does not declare the imageInputGate capability; the text was sent without them.' });
    }
    return { parts: null, blocked: false };
  }
  const s = ensureImageStores();
  const warn = (message) => {
    const conv = store.conversations.find((c) => c.id === store.liveConversationId);
    if (conv) {
      LocusProjector.projectEvent(conv, { type: 'warning', code: 'image_attachment_rejected', message });
    }
  };
  if (!s) {
    warn('Images cannot be attached in this runtime (attachment store unavailable); the text was sent without them.');
    return { parts: null, blocked: false };
  }
  const parts = [textContentPart(input)];
  for (const a of images) {
    try {
      const bytes = await vfs.readBytes(a.path);
      const record = await s.store.ingestImage({ bytes, name: a.name, declaredType: a.type });
      parts.push(imageContentPart(record));
    } catch (e) {
      warn('Image "' + a.name + '" was not attached: ' + (e && e.message ? e.message : String(e)));
    }
  }
  if (parts.length === 1) return { parts: null, blocked: false };
  // Submit-time transport-budget pre-check: resolved base64 must fit the
  // same budget enforceHistoryBudget enforces (exact arithmetic, not a
  // guess). Over budget → explicit error, no task, no silent dropping.
  // M2b: the Harness budget constant arrives through the entry (no
  // typeof-global read anymore — inventory coupling #9 closed).
  // D9: compares the minimum achievable request (older tasks dropped).
  const budget = (typeof session.effectiveRequestBudgetBytes === 'function' && (!taskCompat || taskCompat.contextWindowBudget))
    ? session.effectiveRequestBudgetBytes()
    : (typeof session.requestBudgetBytes === 'function' && (!taskCompat || taskCompat.requestBudget))
      ? session.requestBudgetBytes()
      : historyBudgetBytes();
  let imageBytes = 0;
  for (const p of parts) if (p.type === 'image') imageBytes += imageWireEstimate(p.size);
  const taskEnv = capabilityManager && (!taskCompat || taskCompat.capabilityComposition) ? capabilityManager.buildTaskEnvironment() : null;
  const newTurnBytes = imageBytes + new TextEncoder().encode(JSON.stringify({ role: 'user', content: parts })).byteLength + 16;
  // Every older task can be dropped at run time (DECISIONS.md D9), so the
  // pre-check asks for the smallest achievable request — same rule as the
  // run-time ladder. Older harnesses keep the whole-history estimate.
  const useMinimum = typeof session.minimumRequestBytes === 'function' && (!taskCompat || taskCompat.requestBudget);
  const projected = useMinimum
    ? await session.minimumRequestBytes(vfs, taskEnv, newTurnBytes)
    : await session.historyRequestBytes(vfs, taskEnv) + newTurnBytes;
  if (projected > budget) {
    const conv = store.conversations.find((c) => c.id === store.liveConversationId);
    if (conv) {
      LocusProjector.projectEvent(conv, {
        type: 'error', code: 'history_budget',
        message: 'This task exceeds the request transport budget (' + budget + ' bytes) with the attached image(s) included. Remove an image or start a new task.',
      });
    }
    return { parts: null, blocked: true };
  }
  // Durability honesty (docs/IMAGE-INPUT.md, "Memory-only durability"):
  // when OPFS is unavailable the snapshot lives only in the page-lifetime
  // memoryAttachmentBytes Map even though the metadata may persist in
  // IndexedDB. The current task may still send the image, but the user
  // must KNOW it will not survive a reload — no silent durability lie.
  // This reuses the PersistenceService's own OPFS state (no per-submit
  // probe); the warning is a presentation event only and never enters
  // provider-visible history (frames / normalized messages / replay).
  if (PersistenceServiceInstance && PersistenceServiceInstance.opfsAvailable === false) {
    warn('Image attachment storage is memory-only in this browser session; the attached image will not survive a page reload.');
  }
  return { parts, blocked: false };
}

// M2c review round 2: the PER-RUN image input binding for a task whose
// frozen compatibility decision says the harness does not declare
// imageInputGate. It is the SAME port shape the session's imageInput
// exposes (ensureCapability / resolveAttachment / unavailableNotice), so
// the Harness consumes it unchanged and never learns what a taskCompat
// is. ensureCapability never touches the real gate: no approval ask, no
// probe, no registry write; resolveAttachment never reads attachment
// bytes; the model-request projection reuses the EXISTING
// unavailable-image path (copy-on-write — the semantic history and the
// durable archive are never edited in place). The user warning is
// raised once per run, keyed through the run's own askCache, and only
// when images were actually about to enter a request.
const TASK_IMAGE_DENIAL_CACHE_KEY = '__locus_task_image_denial__';

function taskImageInputDenial(conversationId) {
  const gateResult = Object.freeze({ state: 'unsupported', source: 'task' });
  return {
    ensureCapability: (opts) => {
      const cache = opts && opts.askCache;
      if (!cache || !cache.has(TASK_IMAGE_DENIAL_CACHE_KEY)) {
        if (cache) cache.set(TASK_IMAGE_DENIAL_CACHE_KEY, gateResult);
        const conv = store.conversations.find((c) => c.id === (conversationId != null ? conversationId : store.liveConversationId));
        if (conv) {
          LocusProjector.projectEvent(conv, { type: 'warning', code: 'image_input_unavailable',
            message: 'Images are not sent to the model in this task: the harness does not declare the imageInputGate capability. Images already in this conversation and any new attachments were replaced with a text notice; the task continues as text.'
          });
        }
      }
      return Promise.resolve(gateResult);
    },
    // Materialization consults the resolver only on a 'supported'
    // verdict, which this binding never produces; a null keeps zero byte
    // reads even if a future path ever asked.
    resolveAttachment: () => Promise.resolve(null),
    unavailableNotice: () => 'Image input is disabled for this task: the harness does not declare the image input capability, so the image was not sent to the model.',
  };
}

// Product preparation for one ACCEPTED task, invoked by the harness task
// runner after the task has taken the active slot (admission and the task
// controller already exist — pre-run cancellation is task.cancel()).
// Self-checks task liveness after every await that precedes a side
// effect; the runner additionally guards when this resolves. Returns a
// PrepareOutcome (see src/harness/task-runner.js).
async function prepareTask(task) {
  const selectedId = activeConversation.value?.id || store.liveConversationId;
  const bootPending = persistenceBootPromise && !persistenceBootComplete;
  const textOnly = textOnlySubmissions.has(task.id);
  taskEventTargets.set(task.id, selectedId);
  const input = task.input;
  let pinnedGeneration = session.generation;
  let preRunStart;
  const stopReady = () => ({ status: 'ready', run: async () => {}, epoch: pinnedGeneration, preRunStart });
  const preRunStopped = () => task.signal.aborted || session.generation !== pinnedGeneration;

  // (0) M2c — the Product compatibility gate (contract §5). Runs BEFORE
  // any task side effect: no required persistence, no image attachment
  // ingest, no capability refresh / environment build, no Runtime
  // prepare, no model request, no tool dispatch. Resolving the one-time
  // runtime assembly and reading the two cores' PUBLIC declarations is
  // module resolution + static reads, not a task side effect. A task
  // whose signal already aborted skips the check — its honest terminal is
  // the runner's existing cancellation classification.
  //
  // M2c review (F1): the check RESULT is no longer discarded. It is kept
  // as THIS task's frozen compatibility decision and consumed by every
  // later optional-capability step below (image processing, capability
  // environment work) — no later async phase re-reads a declaration that
  // may have changed, and no page-level mutable state binds the task.
  let taskCompat = null; // null only for a task already dead at the gate
  // The EXISTING runner rejection mechanism: { status: 'blocked' } →
  // error { code, message } + one task_end, the slot released by
  // complete(). No second task_end or release path is created.
  const blockTask = (code, message, error) => ({ status: 'blocked', code, message, error });
  if (!task.signal.aborted) {
    await whenRuntimeSession();
    if (!task.signal.aborted) {
      try {
        taskCompat = taskCompatibilityDecision(checkCoreCompatibility({
          runtime: runtimeCapabilitiesDeclaration(),
          harness: harnessDeclaration(),
          requirements: PRODUCT_CORE_REQUIREMENTS,
        }));
      } catch (e) {
        if (e instanceof CompatibilityError) {
          return blockTask('core_incompatible', e.message, e);
        }
        throw e; // a core ASSEMBLY error stays an honest task error
      }
      // The declared capabilityComposition degrade disables capability
      // features for this task — but silently ignoring capabilities the
      // USER enabled is not a safe degrade. With any enabled capability
      // present, refuse explicitly, still before every side effect.
      if (capabilityManager && !taskCompat.capabilityComposition
          && capabilityManager.listCapabilities().some((c) => c.enabled)) {
        const enabled = capabilityManager.listCapabilities()
          .filter((c) => c.enabled).map((c) => c.id);
        return blockTask('capability_composition_unavailable',
          'This task was refused before it started: the harness does not declare the '
            + 'capabilityComposition capability, so enabled capabilities ('
            + enabled.join(', ') + ') cannot run. Disable them or use a harness that declares the capability.',
          null);
      }
    }
  }

  // (1) The page can become interactive before IndexedDB/OPFS restoration
  // has finished. Hold the task while boot settles so it cannot race
  // boot's conversation/session restoration.
  if (bootPending) {
    store.busy = true;
    try { await persistenceBootPromise; } catch (e) {}
    if (!task.signal.aborted) {
      pinnedGeneration = session.generation;
      task.adoptEpoch(pinnedGeneration);
    }
  }
  if (preRunStopped()) return stopReady();

  // (2) An idle user may open an archived conversation and continue it.
  // Submission rebinds the session to the selected conversation.
  const selected = store.conversations.find((c) => c.id === selectedId);
  if (selected && selected.id !== store.liveConversationId) {
    const providerSessions = providerSessionsAdapter();
    if (providerSessions) {
      try {
        // Commit replay only if the task still owns the preparation slot.
        const replay = { history: [], replayBlocked: false, reset() {} };
        await providerSessions.restoreInto(replay, selected);
        if (preRunStopped()) return stopReady();
        session.reset();
        Object.assign(session, { history: replay.history, replayBlocked: replay.replayBlocked });
        pinnedGeneration = session.generation;
        task.adoptEpoch(pinnedGeneration);
      } catch (e) {
        if (preRunStopped()) return stopReady();
        selected.persistenceState = 'degraded';
        selected.runState = 'interrupted';
        selected.status = 'interrupted';
        reportPersistenceIssue(e, 'Conversation replay could not be restored');
        return { status: 'silent' };
      }
    }
    store.liveConversationId = selected.id;
    if (session.replayBlocked) {
      store.storageNotice = 'This conversation has an invalid durable checkpoint and was not sent to the provider. Start a new task to continue safely.';
      return { status: 'silent' };
    }
  }
  const selectedConversation = store.conversations.find((c) => c.id === store.liveConversationId);
  if (selectedConversation && (selectedConversation.replayState === 'raw_invalid'
      || selectedConversation.persistenceState === 'degraded')) {
    store.storageNotice = selectedConversation.replayState === 'raw_invalid'
      ? 'This conversation has an invalid durable checkpoint and was not sent to the provider. Start a new task to continue safely.'
      : 'This conversation has degraded persistence and was not retried. Start a new task to continue safely.';
    return { status: 'silent' };
  }
  // (3) Image attachments (docs/IMAGE-INPUT.md): durable snapshot +
  // semantic parts BEFORE any task state moves. Budget overflow blocks the
  // task with an explicit error; individual rejected images degrade to a
  // warning and the text still goes out. M2c review (F1): the step
  // consumes THIS task's frozen compatibility decision.
  const imageBuild = await buildImageUserContent(input, taskCompat, textOnly);
  if (preRunStopped()) return stopReady();
  if (imageBuild.blocked) return { status: 'silent' };
  const userContent = imageBuild.parts;

  store.plusMenuOpen = false;
  store.busy = true;
  // Bind this task's events to the conversation that is live NOW, before
  // run() starts. If newTask()/mountFolder() later moves liveConversationId
  // while this task is still settling, its tail events still land here.
  if (store.liveConversationId == null) startConversation(); // defensive: never route into a random conversation
  runningConversationId = store.liveConversationId;
  boundTaskId = task.id;
  taskEventTargets.set(task.id, store.liveConversationId);
  const boundConversation = store.conversations.find((c) => c.id === runningConversationId);
  // Pre-run terminal paths backfill a task_start only when the bound
  // conversation would otherwise never see the submitted intent (same
  // predicate the old projectPreRunIntent used).
  preRunStart = () => boundConversation && !boundConversation.items.length && boundConversation.status === 'idle';

  let contextBound = false;
  try {
    // (4) Durable ordering: user presentation/semantic/provider state is
    // committed before AgentSession can make the first model request.
    // Rich content (image attachment refs) rides in the same frame —
    // base64 never enters persistence (docs/IMAGE-INPUT.md).
    const providerSessions = providerSessionsAdapter();
    if (providerSessions) {
      const providerSession = await providerSessions.ensureSession(boundConversation);
      if (preRunStopped()) return stopReady();
      persistenceContext = providerSessions.makeContext(boundConversation, providerSession);
      if (providerSession && Array.isArray(providerSession._projectedHistory)
        && providerSession._projectedHistory.length) {
        // Intentional provider-session rebind, not a user workspace switch.
        session.reset();
        pinnedGeneration = session.generation;
        // Explicit adoption (runner contract): without this the runner
        // would classify any failure after this point against the
        // submit-time epoch and misread THIS legitimate rebind as an
        // external session boundary. After adoption, failure
        // classification and the ready liveness guard compare against
        // the adopted generation.
        task.adoptEpoch(pinnedGeneration);
        session.history = projectNormalizedHistory(providerSession._projectedHistory, providerConfig().dialect, projectionOptions());
        delete providerSession._projectedHistory;
      }
      if (providerSession && providerSession._replayBlocked) session.replayBlocked = true;
      if (session.replayBlocked) {
        return {
          status: 'blocked', code: 'raw_replay_invalid',
          message: 'Durable conversation history is invalid; no provider request was sent. Start a new task to continue safely.',
        };
      }
      boundConversation.runState = 'running';
      boundConversation.updatedAt = new Date().toISOString();
      await persistConversation(boundConversation, { required: true });
      await persistenceContext.onUserMessage(input, userContent);
      if (preRunStopped()) return stopReady();
      if (typeof session.setPersistenceContext === 'function') session.setPersistenceContext(persistenceContext);
      contextBound = true;
    }
    // (5) Capability Composition v1: build THIS task's immutable
    // environment, prepare the python plugin set for it, and bind
    // per-task mounts on a FORK of the live VFS. A workspace switch
    // mid-task can never rebind this task's filesystem routing — its late
    // async operations keep touching the OLD provider, and the
    // generation/abort guards drop its results.
    //
    // M2c review (F1): the PER-TASK decision governs. A harness that does
    // not declare capabilityComposition gets ZERO capability work on this
    // task — no refreshSkillPresence, no buildTaskEnvironment, no plugin
    // payload generation (the runtime returns to core-only), no skill
    // mounts — the declared rule, consumed from the frozen decision, not
    // the null-manager fallback shape. (Enabled capabilities never reach
    // this branch: that combination was already rejected at the gate.)
    const compositionActive = !!(capabilityManager && (!taskCompat || taskCompat.capabilityComposition));
    if (compositionActive) await capabilityManager.refreshSkillPresence();
    // The refresh AWAITED: a cancel or session boundary that landed while
    // it hung ends THIS task here. The canonical interpreter is never
    // prepared/reset/reconfigured for a task that will not run, and no
    // model request can follow (the runner's guards classify the outcome;
    // the epoch in the ready result below stays the SUBMIT-time pin, so a
    // boundary is detected instead of adopted by accident).
    if (preRunStopped()) return stopReady();
    const taskEnvironment = compositionActive ? capabilityManager.buildTaskEnvironment() : null;
    await preparePythonRuntimeForEnvironment(taskEnvironment, task.signal);
    // prepare awaited too (runtime-side signal refusal): the same liveness
    // rule before any task-scoped mount is bound for this task.
    if (preRunStopped()) return stopReady();
    // C3 phase-2 §10.3: THIS task's MCP port — ONE per task, built from
    // the environment's FROZEN server snapshot (the set cannot grow or
    // shrink mid-task) with live state reads, the ONE harness write path
    // for state transitions, the §5.5 in-memory transient notes and the
    // §8.4 elicitation kind. Only on the full gate (capabilityMcp harness
    // + mcpClient runtime): absent otherwise, the shell's mcp command
    // then reports unavailable (the declared degrade). The previous
    // task's port is already gone (onTaskEnd), so one slot is enough.
    if (compositionActive && taskEnvironment && mcpTaskPortActive()
        && Array.isArray(taskEnvironment.mcps)) {
      const mcpOwners = new Map(taskEnvironment.capabilities
        .flatMap((capability) => (capability.mcpIds || []).map((serverId) =>
          [serverId, capability.displayName || capability.id])));
      activeTaskMcpPort = createProductMcpPort({
        snapshot: taskEnvironment.mcps,
        capabilityName: (serverId) => mcpOwners.get(serverId),
        liveState: (serverId) => {
          const cap = capabilityManager.listCapabilities()
            .find((c) => Array.isArray(c.mcps) && c.mcps.some((m) => m && m.id === serverId));
          const m = cap ? (cap.mcps || []).find((x) => x && x.id === serverId) : null;
          return m ? m.state : null;
        },
        record: (serverId) => (mcpConnections ? mcpConnections.record(serverId) : Promise.resolve(null)),
        reason: (serverId) => (mcpConnections ? mcpConnections.reason(serverId) : null),
        setReason: (serverId, token) => {
          if (mcpConnections) mcpConnections.setReason(serverId, token);
        },
        setState: (serverId, state, reasonToken) => {
          capabilityManager.setMcpState(serverId, state, reasonToken);
          syncCapabilityProjection();
        },
        approvals: approvals,
        conversationId: runningConversationId || store.liveConversationId || null,
        taskGeneration: pinnedGeneration,
        // The runtime's structured connection reports (401 with the
        // credential version, 403, needs-connection, …) — the Product
        // decides what the user sees (connection card, states, reasons).
        onReport: handleMcpConnectionReport,
      });
      activeTaskMcpPortTaskId = task.id;
    }
    const taskVfs = vfs.fork();
    if (compositionActive && taskEnvironment) {
      if (taskEnvironment.skills.length) {
        // Task-bound approval-guarded view of /home/locus/.skills: every
        // skill mutation of this task (shell redirects, rm, curl -o,
        // python write-backs) suspends on a confirmation here. The signal
        // getter is generation-pinned — after a session switch this fork's
        // guard fails closed instead of borrowing the next task's signal.
        const forkGeneration = session.generation;
        taskVfs.mount('/home/locus/.skills', new SkillInstanceWorkspace({
          storage: capabilityManager.skillInstances,
          context: {
            approvals: approvals,
            conversationId: runningConversationId || store.liveConversationId || null,
            taskGeneration: session.generation,
            getSignal: () => ((session.generation === forkGeneration && session.task)
              ? session.task.controller.signal : null),
            taskEnvironment: taskEnvironment,
          },
        }), 'read-write');
      }
      // M2b: the manager returns mount SPECS; the product adapter (extensions.js)
      // constructs the read-only providers.
      for (const mount of productTaskVfsMounts(capabilityManager, taskEnvironment)) {
        taskVfs.mount(mount.path, mount.provider, mount.authority);
      }
    }
    // M2c review round 2: the run-scoped image input binding for THIS
    // task, built from the frozen per-task decision (never re-read
    // later). A harness that declares the gate keeps the session's own
    // imageInput — the default path — unchanged.
    const taskImageInput = (taskCompat && !taskCompat.imageInputGate)
      ? taskImageInputDenial(runningConversationId)
      : null;
    // Full-output files (docs/CONTEXT-MANAGEMENT.md §3.1): only when this
    // task persists normalized rows (contextBound), the history view is
    // mounted, and the frozen per-task decision says the harness declares
    // it. The function must stay synchronous.
    const toolOutputPath = (contextBound && historyMountActive && (!taskCompat || taskCompat.toolOutputPath))
      ? (({ sequence }) => historyToolOutputPath(boundConversation.id, sequence))
      : undefined;
    return {
      status: 'ready',
      epoch: session.generation,
      preRunStart,
      run: async (ctx) => {
        // run() resolves only AFTER task_end has been emitted — by the
        // time this await returns, no late event of this task is in
        // flight. One user turn: text + selected image attachments bind
        // into a single provider turn; run() emits ONE task_start.
        try {
          await session.run(input, { workspace: taskVfs, taskEnvironment, userContent, controller: ctx.controller, emit: ctx.emit, imageInput: taskImageInput || undefined, toolOutputPath });
        } catch (e) {
          // The runner emits the error/terminal pair; this is the Product
          // side of the old catch block (degraded marking + snapshot).
          taskFailedProductPart(boundConversation, e);
          throw e;
        } finally {
          if (contextBound && typeof session.setPersistenceContext === 'function') session.setPersistenceContext(null);
          persistenceContext = null;
          // Persist the calibration the provider just measured (fire and
          // forget: a failed save only costs one conservative first request
          // after the next reload).
          if (PersistenceServiceInstance && harnessDeclaresTokenCalibration()
            && typeof session.tokenCalibration === 'function') {
            const samples = session.tokenCalibration();
            if (samples.length) {
              PersistenceServiceInstance.saveTokenCalibration(currentModelKey(), samples)
                .catch((e) => reportPersistenceIssue(e, 'Token calibration could not be saved'));
            }
          }
        }
      },
    };
  } catch (e) {
    // Preparation failed (required persistence failure, ensureSession
    // fault…): report it STRUCTURED (never rethrow) so the runner can
    // classify, backfill the pre-run start and emit exactly one terminal.
    taskFailedProductPart(boundConversation, e);
    return { status: 'failed', error: e, preRunStart };
  }
}

// Product-side failure bookkeeping shared by the prepare and run paths
// (the runner owns the error/task_end events).
function taskFailedProductPart(conv, e) {
  if (!conv) return;
  if (isPersistenceFailure(e)) {
    conv.persistenceState = 'degraded';
    reportPersistenceIssue(e, 'Task persistence failed');
  }
  persistConversation(conv);
}

export async function submit(text, { includeAttachments = true } = {}) {
  const input = String(text || '').trim();
  if (!input) return;
  // While an approval is pending the composer must not start a new task —
  // approve, deny, or cancel the task are the three available actions.
  if (store.pendingApproval) return;
  // Admission (one active task, storage-mutation gate, boot wait) is the
  // harness runner's; a refused submit is silent exactly as before.
  if (includeAttachments) return taskRunner.submit(input)?.ended;
  const id = durableId('task');
  textOnlySubmissions.add(id);
  try { return taskRunner.submit(input, { id })?.ended; } finally { textOnlySubmissions.delete(id); }
}

export function resumePausedTask(conversationId = store.activeConversationId) {
  const conversation = activeConversation.value;
  if (!conversation || conversation.id !== conversationId || conversation.runState !== 'paused') return;
  return submit(CONTINUE_PAUSED_TASK, { includeAttachments: false });
}

// @-mentions (owner task 2026-10-29): the composer's send path. Mentions
// are recognized against the INSTALLED capability ids; every mentioned
// capability that is not enabled yet is enabled FIRST — the exact same
// enableCapability() action the settings panel's Add button uses, so the
// task freezes its TaskEnvironment with the capability already inside
// (the environment snapshot is built at submit time). A mentioned
// capability that ends in state 'error' (including one that was already
// enabled as 'error') BLOCKS the send entirely; needs-connection
// mentioned capabilities are enabled but the task runs anyway — the
// harness capability index honestly marks what stays unavailable. The
// message text is sent VERBATIM: "@charts" stays in the user message and
// nothing hidden is appended to it. The task is NOT awaited — the
// composer fires this and clears the draft as soon as the task is
// admitted, exactly like its previous direct submit().
export async function submitWithMentions(text) {
  const input = String(text || '');
  const clean = { errors: [], needsConnection: [] };
  if (!input.trim()) return { status: 'refused', ...clean };
  if (store.pendingApproval || store.busy || store.cancelling || session.task) {
    return { status: 'refused', ...clean };
  }
  const installed = capabilityManager ? capabilityManager.listCapabilities() : [];
  const { mentions } = parseMentions(input, installed.map((c) => c.id));
  if (!mentions.length) {
    submit(input);
    return { status: 'sent', ...clean };
  }
  const errors = [];
  const needsConnection = [];
  for (const m of mentions) {
    const cap = installed.find((c) => c.id === m.id);
    if (!cap) continue;
    if (cap.enabled) continue;
    try {
      await enableCapability(m.id);
    } catch (e) {
      // The enable action itself threw (storage gate, unknown id, …) —
      // the original error text is what the user sees.
      errors.push({ id: m.id, displayName: cap.displayName || m.id, message: String((e && e.message) || e) });
      break; // the send is blocked either way; stop here
    }
  }
  if (!errors.length) {
    const after = capabilityManager.listCapabilities();
    for (const m of mentions) {
      const cap = after.find((c) => c.id === m.id);
      if (!cap) continue;
      if (cap.state === 'error') {
        errors.push({ id: m.id, displayName: cap.displayName || m.id, message: String(cap.error || 'the capability failed to enable') });
      } else if (cap.state === 'needs-connection') {
        needsConnection.push({ id: m.id, displayName: cap.displayName || m.id });
      }
    }
  }
  if (errors.length) return { status: 'blocked', errors, needsConnection };
  submit(input);
  return { status: 'sent', errors: [], needsConnection };
}

export function cancelTask() {
  streamController.cancel(taskRunner.activeTask(), session);
}

// ---------- workspace ----------

async function pickDirectory() {
  const h = hooks();
  if (h && typeof h.pickDirectory === 'function') return h.pickDirectory();
  if (!window.showDirectoryPicker) {
    throw new Error('This browser does not support the File System Access API (use desktop Chrome / Edge).');
  }
  return window.showDirectoryPicker({ mode: 'readwrite' });
}

// One runtime gate for every destructive/mount mutation (M1a: the stop,
// wait and mutual-exclusion semantics live in the harness runner's
// quiesceAndRun — admission stays closed for the whole window and the
// gate is released even when the action throws). UI disabled states are
// only a convenience; this gate is the authority.
async function withStorageMutation(action) {
  try {
    return await taskRunner.quiesceAndRun(action, { timeoutMs: STORAGE_MUTATION_TIMEOUT_MS });
  } catch (e) {
    if (e && e.code === 'active_task_did_not_stop') store.storageNotice = e.message;
    throw e;
  }
}

async function mountExternalHandle(handle, persistHandle) {
  const provider = new LocalDirectoryWorkspace(handle);
  vfs.mount('/mnt/workspace', provider, 'external-read-write');
  store.workspaceName = provider.name;
  store.workspacePermission = 'granted';
  store.workspaceHandleAvailable = true;
  if (persistHandle && PersistenceServiceInstance) {
    try {
      await PersistenceServiceInstance.saveWorkspaceHandle(handle);
    } catch (e) {
      // The folder is mounted for this session, but restart persistence did
      // not complete. Keep the live authority and make that distinction
      // explicit instead of claiming the handle was remembered.
      store.workspaceHandleAvailable = false;
      reportPersistenceIssue(e, 'Workspace mounted, but could not be remembered');
    }
  }
  return provider;
}

// True once /home/locus/history is mounted over the persistence service:
// only then can a tool-output path in history actually be read
// (docs/CONTEXT-MANAGEMENT.md §3.1, DECISIONS.md D9 principle 2).
let historyMountActive = false;
export function historyToolOutputsActive() { return historyMountActive; }

// The harness declaration for the WHOLE session (not per task): used by
// the environment notes and the projection option.
function harnessDeclaresToolOutputPath() {
  try {
    const caps = harnessDeclaration();
    return !!(caps && caps.capabilities && caps.capabilities.toolOutputPath);
  } catch (e) { return false; }
}

// The companion gate for the context-window setting (CONTEXT-MANAGEMENT.md
// §3.4): the setting is always SAVED, but setContextWindow is only called
// when this harness generation actually declares the capability — the
// frozen per-task rule "saved but not applied" for an older harness.
function harnessDeclaresContextWindow() {
  try {
    const caps = harnessDeclaration();
    return !!(caps && caps.capabilities && caps.capabilities.contextWindowBudget);
  } catch (e) { return false; }
}

// The companion gate for capability packages (CAPABILITY-INSTALL.md §6.5):
// import and boot-time loading are only offered on a harness generation
// that declares incremental package registration — on an older one the
// installed packages stay in storage untouched and are not registered.
function harnessDeclaresCapabilityPackages() {
  try {
    const caps = harnessDeclaration();
    return !!(caps && caps.capabilities && caps.capabilities.capabilityPackages);
  } catch (e) { return false; }
}

// C3 companion gates: the whole credential feature (service + runtime
// port + binding storage) and the durable "Always allow" grants each
// only exist on a harness generation that declares them. On an older one
// the degrade is the declared rule: credentials stay unresolved (curl
// credential variables fail as unknown), "Always allow" is not offered.
function harnessDeclaresCapabilityCredentials() {
  try {
    const caps = harnessDeclaration();
    return !!(caps && caps.capabilities && caps.capabilities.capabilityCredentials);
  } catch (e) { return false; }
}

// C3 phase-2 companion gate: the whole MCP connection feature (service,
// records, per-task port injection) exists only on a harness generation
// that declares capabilityMcp — and the PORT additionally needs a
// runtime that declares mcpClient (see mcpTaskPortActive). On an older
// harness the degrade is the declared rule: no connection service, no
// port; packages with endpoints still install and their servers show as
// unavailable; a newer runtime's mcp command reports unavailable.
function harnessDeclaresCapabilityMcp() {
  try {
    const caps = harnessDeclaration();
    return !!(caps && caps.capabilities && caps.capabilities.capabilityMcp);
  } catch (e) { return false; }
}

function runtimeDeclaresMcpClient() {
  try {
    const caps = runtimeCapabilitiesDeclaration();
    return !!(caps && caps.mcpClient);
  } catch (e) { return false; }
}

// The UI gate: the connect/disconnect dialogs exist when the harness
// declares capabilityMcp (the connection service was built). The runtime
// side is NOT required — per the degrade table, connecting stays
// possible even when the current runtime has no mcp command.
export function mcpConnectionsSupported() {
  return !!mcpConnections;
}

function harnessDeclaresPersistentApprovalGrants() {
  try {
    const caps = harnessDeclaration();
    return !!(caps && caps.capabilities && caps.capabilities.persistentApprovalGrants);
  } catch (e) { return false; }
}

// The companion gate for the calibration snapshot persistence
// (CONTEXT-MANAGEMENT.md §3.2): samples are only saved/restored on a
// harness generation that declares the snapshot methods — an older one
// keeps its in-memory calibration and every reload starts from the
// conservative default.
function harnessDeclaresTokenCalibration() {
  try {
    const caps = harnessDeclaration();
    return !!(caps && caps.capabilities && caps.capabilities.tokenCalibrationSnapshot);
  } catch (e) { return false; }
}

// Product side of the D9 projection option (docs/CONTEXT-MANAGEMENT.md
// §3.1): rows projected for a harness that declared toolOutputPath carry
// the virtual full-output file path for that row. Only when the history
// view is actually mounted — a path the model cannot read must never be
// advertised.
function projectionOptions() {
  if (!historyMountActive || !harnessDeclaresToolOutputPath()) return undefined;
  return { toolOutputPathForRow: (row) => historyToolOutputPath(row && row.conversationId, row && row.sequence) };
}

async function mountDurableStorage() {
  if (!PersistenceServiceInstance) return;
  try {
    await PersistenceServiceInstance.ensureHomeSkeleton();
    const homeDir = await PersistenceServiceInstance.opfsDirectory(['home', 'locus'], true);
    vfs.mount('/home/locus', new OPFSWorkspace(homeDir, { name: 'home' }), 'read-write');
  } catch (e) {
    reportPersistenceIssue(e, 'Durable home storage unavailable; using memory-only home for this session');
  }
  try {
    const pluginDir = await PersistenceServiceInstance.opfsDirectory(['mnt', 'plugins'], true);
    vfs.mount('/mnt/plugins', new OPFSWorkspace(pluginDir, { name: 'plugins' }), 'system-read-only');
  } catch (e) { reportPersistenceIssue(e, 'Durable plugin storage unavailable; using an empty plugin mount'); }
  try {
    vfs.mount('/home/locus/history', new ConversationHistoryWorkspace(PersistenceServiceInstance), 'system-read-only');
    historyMountActive = true;
  } catch (e) { reportPersistenceIssue(e, 'Conversation history mount unavailable'); }
}

async function restoreWorkspaceHandle() {
  if (!PersistenceServiceInstance) return;
  const handle = await PersistenceServiceInstance.loadWorkspaceHandle();
  if (!handle) return;
  store.workspaceHandleAvailable = true;
  try {
    if (handle.queryPermission) {
      const state = await handle.queryPermission({ mode: 'readwrite' });
      if (state === 'granted') {
        await mountExternalHandle(handle, false);
      } else if (state === 'prompt') {
        store.workspacePermission = 'prompt';
      } else {
        store.workspacePermission = 'denied';
      }
    } else {
      await mountExternalHandle(handle, false);
    }
  } catch (e) {
    store.workspacePermission = 'stale';
    store.storageNotice = 'The saved external folder is no longer available. Choose Reconnect to select it again.';
  }
}

export async function reconnectWorkspace() {
  if (!PersistenceServiceInstance) return;
  const handle = await PersistenceServiceInstance.loadWorkspaceHandle();
  if (!handle) return mountFolder();
  try {
    const granted = await ensureWorkspacePermission(handle);
    if (!granted) { store.workspacePermission = 'denied'; return; }
    await withStorageMutation(async () => {
      await mountExternalHandle(handle, false);
      store.storageNotice = null;
    });
  } catch (e) {
    store.workspacePermission = 'stale';
    store.storageNotice = 'Reconnect failed: ' + (e && e.message ? e.message : String(e));
  }
}

// Mount folder: real File System Access API flow (same semantics as the
// old ui.js selectWorkspace): never switch under a live task, permission
// check, then a full session boundary (history + generation + Python).
export async function mountFolder() {
  store.plusMenuOpen = false;
  let handle;
  try {
    handle = await pickDirectory();
  } catch (e) {
    if (e && e.name === 'AbortError') return; // user cancelled the picker
    const conv = store.conversations.find((c) => c.id === store.liveConversationId);
    if (conv) {
      LocusProjector.projectEvent(conv, {
        type: 'warning', code: 'workspace_picker',
        message: 'Mount folder failed: ' + (e && e.message ? e.message : String(e)),
      });
    }
    return;
  }

  let granted;
  try {
    granted = await ensureWorkspacePermission(handle);
  } catch (e) {
    const conv = store.conversations.find((c) => c.id === store.liveConversationId);
    if (conv) LocusProjector.projectEvent(conv, {
      type: 'warning', code: 'workspace_permission',
      message: 'Workspace permission check failed: ' + (e && e.message ? e.message : String(e)),
    });
    return;
  }
  if (!granted) return;

  // FINAL serialized gate, AFTER the picker + permission awaits: a task may
  // have been submitted while those prompts were open. Never mount beneath it.
  try {
    await withStorageMutation(async () => {
      // Re-mounting a different folder replaces the provider at
      // /mnt/workspace. In-flight tasks hold a fork() of the VFS and keep
      // routing to the OLD provider until their finally block settles.
      approvals.cancelAll('session_boundary');
      await mountExternalHandle(handle, true);
      // Full session boundary after the new authority is live.
      session.reset();
      clearAttachments();
      startConversation();
    });
  } catch (e) {
    const conv = store.conversations.find((c) => c.id === store.liveConversationId);
    if (conv) LocusProjector.projectEvent(conv, { type: 'warning', code: 'workspace_persistence', message: e.message });
  }
}

// ---------- composer + menu actions ----------

export function togglePlusMenu() {
  store.plusMenuOpen = !store.plusMenuOpen;
}

// Canonical narrow-layout boundary for JS: the ONLY breakpoint JS knows.
// Layout itself is owned by CSS media queries in theme.css (700px / 1100px);
// this matchMedia exists solely so the rail toggle can pick between the
// desktop static collapse and the <1100px drawer. Never derive layout
// decisions from window.innerWidth elsewhere.
const narrowMq = (typeof window !== 'undefined' && typeof window.matchMedia === 'function')
  ? window.matchMedia('(max-width: 1099px)')
  : null;

// Keep the JS-only interaction state reactive when the viewport crosses the
// one breakpoint JS needs to know about. CSS still owns the actual layout.
if (narrowMq) {
  store.narrowLayout = narrowMq.matches;
  const syncNarrowLayout = (event) => {
    store.narrowLayout = !!event.matches;
    if (!store.narrowLayout) store.contextDrawerOpen = false;
  };
  if (typeof narrowMq.addEventListener === 'function') {
    narrowMq.addEventListener('change', syncNarrowLayout);
  } else if (typeof narrowMq.addListener === 'function') {
    narrowMq.addListener(syncNarrowLayout);
  }
}

// One trigger, two presentations: desktop toggles the static rail in/out
// of the flex row; tablet/mobile open the same ContextRail as a drawer.
export function toggleContextPanel() {
  store.plusMenuOpen = false;
  if (store.narrowLayout) {
    if (store.rightRailCollapsed) store.rightRailCollapsed = false; // rail must be mounted to open as a drawer
    const next = !store.contextDrawerOpen;
    store.contextDrawerOpen = next;
    if (next) store.sidebarDrawerOpen = false; // only one modal drawer owns focus at a time
  } else {
    store.contextDrawerOpen = false;
    store.rightRailCollapsed = !store.rightRailCollapsed;
  }
}

export function openSidebarDrawer() {
  store.plusMenuOpen = false;
  store.contextDrawerOpen = false;
  store.sidebarDrawerOpen = true;
}

export function closeDrawers() {
  store.sidebarDrawerOpen = false;
  store.contextDrawerOpen = false;
}

// ---------- uploads (/mnt/upload, real File objects) ----------

function uploadProvider() {
  return vfs.resolveMount(UPLOAD_ROOT).provider; // UploadWorkspace, always mounted
}

// Surface a warning in the LIVE conversation via the same projector path
// the runtime uses (e.g. the workspace-picker warning in mountFolder).
function projectUploadWarning(message) {
  const conv = store.conversations.find((c) => c.id === store.liveConversationId);
  if (conv) {
    LocusProjector.projectEvent(conv, {
      type: 'warning', code: 'upload_skipped', message: message,
    });
  }
}

// Add browser File objects to /mnt/upload. The provider assigns the final
// (collision-safe) name; quota overflows skip that file and surface a
// conversation warning instead of failing the whole batch.
export function addUploadFiles(fileList) {
  const provider = uploadProvider();
  const skipped = [];
  for (const f of fileList || []) {
    try {
      const finalName = provider.addFile(f);
      const type = String(f.type || '').toLowerCase();
      store.attachments.push({
        name: finalName,
        path: UPLOAD_ROOT + '/' + finalName,
        size: f.size || 0,
        type: f.type || 'file',
        // Lightweight visual metadata only — capability is NEVER decided
        // here. Whether an image crosses the model boundary is judged at
        // that boundary (docs/IMAGE-INPUT.md).
        image: type.startsWith('image/'),
      });
    } catch (e) {
      skipped.push((f && f.name ? f.name : 'file')
        + ' (' + (e && e.message ? e.message : String(e)) + ')');
    }
  }
  if (skipped.length) {
    projectUploadWarning('Not uploaded — ' + skipped.join('; '));
  }
}

// File picker → addUploadFiles. Uploads never leave the browser.
export function uploadFiles() {
  store.plusMenuOpen = false;
  const input = document.createElement('input');
  input.type = 'file';
  input.multiple = true;
  input.addEventListener('change', () => { addUploadFiles(input.files); });
  input.click();
}

export function removeAttachment(index) {
  const a = store.attachments[index];
  if (!a) return;
  try { uploadProvider().removeFile(a.name); } catch (e) { /* already gone */ }
  store.attachments.splice(index, 1);
}

// Session boundaries (new task / folder change) drop the user's uploads
// from BOTH the UI metadata and the VFS — the two never drift apart.
function clearAttachments() {
  const provider = uploadProvider();
  for (const a of store.attachments) {
    try { provider.removeFile(a.name); } catch (e) { /* already gone */ }
  }
  store.attachments = [];
}

// ---------- artifacts (/mnt/download, explicit Download UI) ----------

// Recursively walk /mnt/download → [{ path (relative), size }], sorted.
// Errors (transient provider faults) keep the previous list — artifacts
// are a display surface, never a source of truth.
export async function refreshArtifacts() {
  const found = [];
  async function walk(rel) {
    const entries = await vfs.list(rel ? ARTIFACTS_ROOT + '/' + rel : ARTIFACTS_ROOT);
    for (const e of entries) {
      const child = rel ? rel + '/' + e.name : e.name;
      if (e.kind === 'directory') {
        await walk(child);
      } else {
        const st = await vfs.stat(ARTIFACTS_ROOT + '/' + child);
        found.push({ path: child, size: st.size || 0 });
      }
    }
  }
  try {
    await walk('');
  } catch (e) {
    reportPersistenceIssue(e, 'Artifacts could not be refreshed');
    return;
  }
  found.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  store.artifacts = found;
}

// Explicit user action only: read bytes from the VFS, hand them to the
// browser as a blob download. Never automatic, never the network.
export async function downloadArtifact(path) {
  const bytes = await vfs.readBytes(ARTIFACTS_ROOT + '/' + path);
  const blob = new Blob([bytes]);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = String(path).split('/').pop() || 'artifact';
  a.click();
  URL.revokeObjectURL(url);
}

export function openTerminal() {
  store.plusMenuOpen = false;
  store.terminalOpen = true;
}

// ---------- capability menu helpers (composer "+" → Capabilities) ----------

// Deep link from the composer's capability rows: open Settings scrolled to
// ONE capability card. Pure navigation — never enables or disables.
export function openCapabilitySettings(capabilityId) {
  store.plusMenuOpen = false;
  store.settingsScrollTarget = String(capabilityId || '');
  store.settingsOpen = true;
}

// The download workspace is memory-only and its stat() reports
// `modified: null` — the VFS carries no clock, so "newest first" for the
// menu's .locus list is served by a product-side recency journal: every
// write that lands on the LIVE /mnt/download provider records a timestamp.
// In-task agent writes are caught too: a task's VFS fork keeps routing to
// the SAME provider object. Files the journal never saw (seeded state)
// fall back to the provider's reported modified time, then name order.
const downloadWriteRecency = new Map(); // mount-relative path → epoch ms
(function journalDownloadProvider() {
  let provider = null;
  try { provider = vfs.resolveMount(ARTIFACTS_ROOT).provider; } catch (e) { return; }
  if (!provider || provider.__locusRecencyJournaled) return;
  const keyOf = (p) => String(p == null ? '' : p).replace(/^\/mnt\/download\/?/, '').replace(/^\//, '');
  const origWrite = provider.write.bind(provider);
  provider.write = async (path, data) => {
    downloadWriteRecency.set(keyOf(path), Date.now());
    return origWrite(path, data);
  };
  const origRemove = provider.remove.bind(provider);
  provider.remove = async (path) => {
    downloadWriteRecency.delete(keyOf(path));
    return origRemove(path);
  };
  provider.__locusRecencyJournaled = true;
})();

// One listing per level-3 open (the composer calls this when the "Add
// capability" submenu opens): /mnt/download TOP LEVEL only, regular files
// with a .locus extension, newest first. Errors resolve to an empty list —
// the menu then shows its empty line; this is a picker, never a source of
// truth.
export async function listDownloadLocusFiles() {
  const out = [];
  try {
    const entries = await vfs.list(ARTIFACTS_ROOT);
    for (const e of entries) {
      if (!e || e.kind !== 'file' || !/\.locus$/i.test(String(e.name || ''))) continue;
      let size = 0;
      let modified = null;
      try {
        const st = await vfs.stat(ARTIFACTS_ROOT + '/' + e.name);
        size = st.size || 0;
        modified = st.modified || null;
      } catch (err) {
        continue; // vanished between list and stat
      }
      out.push({
        name: e.name,
        path: ARTIFACTS_ROOT + '/' + e.name,
        size,
        modified,
        writtenAt: downloadWriteRecency.get(String(e.name)) || 0,
      });
    }
  } catch (e) {
    return [];
  }
  out.sort((a, b) => (b.writtenAt - a.writtenAt)
    || ((b.modified ? +new Date(b.modified) : 0) - (a.modified ? +new Date(a.modified) : 0))
    || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return out;
}

// ---------- storage controls ----------

export async function refreshStorageStatus() {
  if (!PersistenceServiceInstance) return;
  store.storageStatus = await PersistenceServiceInstance.storageStatus();
}

export async function keepDataOnThisDevice() {
  if (!PersistenceServiceInstance) return false;
  const granted = await PersistenceServiceInstance.requestPersistentStorage();
  await refreshStorageStatus();
  return granted;
}

export async function deleteConversation(id) {
  if (taskRunner.activeTask()) throw new Error('Wait for the current task to finish before deleting a conversation.');
  return withStorageMutation(async () => {
    await persistenceBootPromise;
    if (!store.conversations.some((conversation) => conversation.id === id)) return;
    await mcpConnections?.clearPendingCard(id);
    await PersistenceServiceInstance?.deleteConversation(id);
    store.conversations = store.conversations.filter((conversation) => conversation.id !== id);
    if (store.connectionCard?.conversationId === id) store.connectionCard = null;
    if (store.liveConversationId === id) {
      session.reset();
      approvals.cancelAll('session_boundary');
      clearAttachments();
      store.liveConversationId = null;
    }
    if (store.activeConversationId === id) {
      store.activeConversationId = store.conversations[0]?.id || null;
      if (!store.activeConversationId) startConversation();
      else await hydrateConnectionCard(store.activeConversationId);
    }
  });
}

export async function clearConversations() {
  return withStorageMutation(async () => {
    if (PersistenceServiceInstance) await PersistenceServiceInstance.clearConversations();
    store.conversations = [];
    session.reset();
    startConversation();
  });
}

export async function clearHome() {
  return withStorageMutation(async () => {
    if (PersistenceServiceInstance) await PersistenceServiceInstance.clearHome();
    // PersistenceService owns the durable backend; VFS owns the provider
    // currently mounted at /home/locus. Once the durable clear resolves (or
    // reports memory-only mode), replace the live fallback with a fresh
    // canonical home before attempting a durable remount.
    if (typeof vfs.resetHome === 'function') vfs.resetHome();
    await mountDurableStorage();
    await refreshArtifacts();
  });
}

export async function clearPlugins() {
  return withStorageMutation(async () => {
    if (PersistenceServiceInstance) await PersistenceServiceInstance.clearPlugins();
    await mountDurableStorage();
  });
}

export async function forgetApiKeys() {
  return withStorageMutation(async () => {
    if (PersistenceServiceInstance) await PersistenceServiceInstance.forgetApiKeys();
    store.settings.apiKey = '';
    // D12: forgetting is an EXPLICIT opt-out — remembered as such so the
    // next boot does not restore the default checked state.
    store.settings.remember = false;
    store.settings.rememberApiKey = '0';
    if (PersistenceServiceInstance) await PersistenceServiceInstance.saveSettings(store.settings);
    productModel.apiKey = '';
    appliedApiKey = '';
  });
}

export async function resetAllData() {
  return withStorageMutation(async () => {
    // Abort/wait already happened in the gate.  Remove the live external
    // authority before clearing durable state; reset must not leave an old
    // forkable /mnt/workspace provider in the VFS.
    const workspaceMount = vfs.resolveMount('/mnt/workspace');
    session.reset();
    // resetAllData is the one in-page action that ends the PAGE session:
    // pending approvals close and every session grant is forgotten.
    approvals.cancelAll('reset');
    approvals.clearSessionGrants();
    // C3: durable "Always allow" grants and every credential binding +
    // remembered value clear with the rest of the data. persistence.reset()
    // wipes the meta/secrets stores; these clear the in-memory halves.
    if (harnessDeclaresPersistentApprovalGrants()) await approvals.clearPersistentGrants();
    refreshAlwaysAllowed();
    if (credentials) await credentials.clearAll();
    // C3 phase-2 §5.7: reset clears every MCP connection record too
    // (beside credentials.clearAll()), and any still-pending elicitation
    // form died with the cancelAll('reset') above.
    if (mcpConnections) await mcpConnections.clearAll();
    store.connectionCard = null;
    store.connectionReturn = 'settings';
    store.connectionPanelServerId = null;
    if (workspaceMount) vfs.unmount('/mnt/workspace');
    store.workspaceName = null;
    store.workspacePermission = 'none';
    store.workspaceHandleAvailable = false;
    if (PersistenceServiceInstance) await PersistenceServiceInstance.reset();
    if (typeof vfs.resetHome === 'function') vfs.resetHome();
    if (typeof vfs.resetEphemeral === 'function') vfs.resetEphemeral();
    store.attachments = [];
    store.artifacts = [];
    store.settings = Object.assign({}, DEFAULTS);
    appliedCredentialIdentity = null;
    appliedApiKey = '';
    applySettings();
    store.conversations = [];
    store.activeConversationId = null;
    store.liveConversationId = null;
    await mountDurableStorage();
    startConversation();
    await refreshStorageStatus();
  });
}

// ---------- boot ----------

applySettings();
startConversation();
refreshArtifacts(); // initial artifacts listing (fire-and-forget, self-guarded)

async function bootPersistence() {
  if (!PersistenceServiceInstance) return;
  await PersistenceServiceInstance.ready;
  try {
    const settings = await PersistenceServiceInstance.loadSettings();
    for (const key of ['apiBase', 'model', 'proxy', 'dialect', 'maxTokens', 'contextWindow', 'maxToolCalls', 'toolResultMaxChars', 'limitRenewals', 'maxRenewals', 'rememberApiKey']) {
      if (settings[key]) store.settings[key] = settings[key];
    }
    store.settings.maxTokens = parseMaxTokens(store.settings.maxTokens);
    store.settings.contextWindow = parseContextWindow(store.settings.contextWindow);
    store.settings.maxToolCalls = parseMaxToolCalls(store.settings.maxToolCalls);
    store.settings.toolResultMaxChars = parseToolResultMaxChars(store.settings.toolResultMaxChars);
    applySettings();
    // Settings identify the destination first.  Only then may a remembered
    // credential for that exact provider/adapter/dialect/path be hydrated.
    // D12: remembering defaults to CHECKED; only a persisted explicit
    // opt-out (rememberApiKey '0') boots unchecked. An actually remembered
    // key still implies checked.
    store.settings.apiKey = '';
    store.settings.remember = store.settings.rememberApiKey === '0' ? false : true;
    try {
      const saved = await PersistenceServiceInstance.loadRememberedApiKey(providerConfig());
      if (saved) {
        store.settings.apiKey = saved;
        store.settings.remember = true;
      }
    } catch (e) {
      reportPersistenceIssue(e, 'Remembered credential could not be loaded');
    }
    applySettings();
    // Restore the calibration ONLY for the same model identity (D5).
    if (harnessDeclaresTokenCalibration() && typeof session.restoreTokenCalibration === 'function') {
      try {
        const saved = await PersistenceServiceInstance.loadTokenCalibration();
        if (saved && saved.modelKey === currentModelKey() && Array.isArray(saved.samples)) {
          session.restoreTokenCalibration(saved.samples);
        }
      } catch (e) {
        reportPersistenceIssue(e, 'Token calibration could not be restored');
      }
    }
    await mountDurableStorage();
    // Installed capability packages (D10): verified BEFORE registration;
    // a mismatch is reported, never silently loaded. Needs the durable
    // home mount for skill instances, so it runs after mountDurableStorage.
    if (capabilityPackages && harnessDeclaresCapabilityPackages()) {
      try {
        const results = await capabilityPackages.loadInstalled();
        store.capabilityPackageNotices = results.filter((r) => r.status !== 'loaded');
        syncCapabilityProjection();
      } catch (e) {
        reportPersistenceIssue(e, 'Installed capability packages could not be loaded');
      }
    }
    // C3: credential bindings restore AFTER the packages registered (the
    // manager knows the credential set now); durable "Always allow"
    // grants load BEFORE any task can start (submit waits for this boot).
    if (credentials) {
      try {
        await credentials.restore();
        syncCapabilityProjection();
      } catch (e) {
        reportPersistenceIssue(e, 'Credential bindings could not be restored');
      }
    }
    // C3 phase-2 §5.3: MCP connection records restore AFTER credentials
    // (the states follow the credential states) and after the packages
    // registered (the manager knows the server set now). Records of
    // servers nothing declares anymore are deleted here.
    if (mcpConnections) {
      try {
        await mcpConnections.restore();
        syncCapabilityProjection();
      } catch (e) {
        reportPersistenceIssue(e, 'MCP connection records could not be restored');
      }
    }
    if (harnessDeclaresPersistentApprovalGrants()) {
      try {
        await approvals.loadPersistentGrants();
      } catch (e) {
        reportPersistenceIssue(e, 'Persistent approvals could not be loaded');
      }
    }
    refreshAlwaysAllowed();
    const rows = await PersistenceServiceInstance.loadConversations();
    if (rows.length) {
      rows.forEach((c) => { if (c.runState === 'running') { c.runState = 'interrupted'; c.status = 'interrupted'; } });
      store.conversations = rows;
      const continuation = rows.find((c) => c.items && c.items.length || c.status && c.status !== 'idle') || rows[0];
      // Rebind the session ONLY onto a DIFFERENT conversation: the
      // brand-new conversation this very boot created has no durable
      // transcript, and restoreInto would just reset a runtime session
      // that has no state to drop — a spurious boundary that (since the
      // session owns execution invalidation) would cancel unrelated
      // in-flight work. Archived conversations still rebind and replay.
      const rebindNeeded = continuation.id !== store.liveConversationId;
      store.activeConversationId = continuation.id;
      store.liveConversationId = continuation.id;
      const providerSessions = providerSessionsAdapter();
      if (providerSessions && rebindNeeded) await providerSessions.restoreInto(session, continuation);
      for (const c of rows) await persistConversation(c);
    }
    // D15: a pending (re)connect card of the active conversation survives
    // the reload while its server is still not connected.
    try {
      await hydrateConnectionCard(store.activeConversationId);
    } catch (e) {
      reportPersistenceIssue(e, 'Pending connection card could not be restored');
    }
    await restoreWorkspaceHandle();
    await refreshStorageStatus();
  } catch (e) {
    store.storageNotice = 'Persistence initialization failed; Locus is running in memory-only mode.';
    try { await refreshStorageStatus(); } catch (ignored) {}
  }
}

persistenceBootPromise = bootPersistence();
persistenceBootPromise.then(
  () => { persistenceBootComplete = true; },
  () => { persistenceBootComplete = true; },
);

// Test/e2e seam: resolves when the module-scope persistence boot has
// settled (settings/credential hydration, durable conversation restore).
// submit() already holds every task behind this barrier internally; Node
// suites read it to capture post-boot state (e.g. the restored
// conversations array) instead of racing it. Production page code never
// needs it.
export { persistenceBootPromise as whenBooted };
