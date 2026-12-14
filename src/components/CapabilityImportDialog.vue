<template>
  <!-- Global import confirmation dialog (moved out of SettingsPanel so the
       composer's Capabilities menu can offer imports while the settings
       panel is closed). Driven ONLY by store.capabilityImport — the entry
       points (settings panel rows, artifact rail, composer menu) all land
       in the same store state, so there is exactly ONE dialog.
       Everything the package or the archive carries (author, purpose,
       body, component displayNames, diagnostic messages) is UNTRUSTED
       model-adjacent content: it is rendered exclusively through text
       interpolation — never v-html, never innerHTML, never a URL
       attribute. The body is a plain monospace, line-preserving text
       block; no Markdown rendering. Behavior, copy and data-testids are
       unchanged from the settings-panel dialog this was extracted from. -->
  <div v-if="store.capabilityImport" class="capability-import-overlay">
    <div class="capability-import-dialog" role="dialog" aria-labelledby="capability-import-title" data-testid="capability-import-dialog">
      <template v-if="store.capabilityImport.diagnostics">
        <div class="capability-import-content">
          <div id="capability-import-title" class="capability-import-title">This package cannot be imported</div>
          <div data-testid="capability-import-diagnostics">
            <div v-for="(d, i) in store.capabilityImport.diagnostics" :key="i" class="hint">
              {{ d.code }}: {{ d.message }}
            </div>
          </div>
        </div>
        <div class="capability-row capability-import-actions">
          <button class="rail-btn" type="button" data-testid="capability-import-cancel" @click="cancelCapabilityImport()">Close</button>
        </div>
      </template>
      <template v-else-if="importSummary && importSummary.kind === 'same'">
        <div class="capability-import-content">
          <div id="capability-import-title" class="capability-import-title">Import capability package</div>
          <div class="hint">This exact package is already installed.</div>
        </div>
        <div class="capability-row capability-import-actions">
          <button class="rail-btn" type="button" data-testid="capability-import-cancel" @click="cancelCapabilityImport()">Close</button>
        </div>
      </template>
      <template v-else-if="importSummary">
        <div class="capability-import-content">
          <div id="capability-import-title" class="capability-import-title">Import capability package</div>
          <div class="hint"><span class="mono">{{ importSummary.id }}</span> · <span class="mono">{{ importSummary.version }}</span></div>
          <div class="hint">Author (self-declared): {{ importSummary.author }}</div>
          <div class="hint">Purpose: {{ importSummary.purpose }}</div>
          <div class="hint">Plugins ({{ importSummary.components.plugins.length }}): {{ displayNames(importSummary.components.plugins) }}</div>
          <div class="hint">Skills ({{ importSummary.components.skills.length }}): {{ displayNames(importSummary.components.skills) }}</div>
          <!-- C3 phase-2 §5.2.1: under the MCP line, list every endpoint the
               package declares — the user confirms THIS before committing. -->
          <div class="hint">MCP ({{ importSummary.components.mcps.length }}): {{ displayNames(importSummary.components.mcps) }}</div>
          <div v-for="m in importSummary.components.mcps" :key="'mcp-endpoint-' + m.id" class="hint"
            :data-testid="'capability-import-mcp-endpoint-' + m.id">
            <template v-if="m.url">{{ m.displayName }} → <span class="mono">{{ m.url }}</span>
              ({{ m.auth || 'bearer' }}<template v-if="m.credential">,
              credential <span class="mono">{{ m.credential.name }}</span></template>)</template>
            <template v-else>{{ m.displayName }} → no endpoint (this server cannot be connected)</template>
          </div>
          <div class="hint">Files: {{ importSummary.fileCount }} · {{ humanSize(importSummary.totalBytes) }}</div>
          <div v-if="importSummary.kind === 'replace' && importSummary.existing" class="hint">
            Replaces version {{ importSummary.existing.version }} with {{ importSummary.version }}.
          </div>
          <div v-if="importSummary.kind === 'replace' && importSummary.existing && importSummary.existing.enabled" class="hint">
            It will be re-enabled after the replacement.
          </div>
          <div v-if="importSummary.kind === 'replace' && importSummary.orphanedSkills && importSummary.orphanedSkills.length"
            class="hint" data-testid="capability-import-orphans">
            No longer included: {{ importSummary.orphanedSkills.join(', ') }}.
            Their files stay under /home/locus/.skills/{{ importSummary.id }}/ but will not be used.
          </div>
          <div v-if="importSummary.needsMismatchAcceptance" class="hint storage-notice" data-testid="capability-import-mismatch">
            The package content does not match its LOCUS.md file list:
            {{ (importSummary.mismatched || []).join(', ') }}.
            Continue only if you trust this change; it will be recorded in the package changelog.
          </div>
          <details class="capability-import-body-wrap">
            <summary data-testid="capability-import-body-toggle">Show package content (LOCUS.md)</summary>
            <pre class="capability-import-body" data-testid="capability-import-body">{{ importSummary.body }}</pre>
          </details>
          <div class="hint">Importing runs this package's code inside Locus's Python environment.</div>
          <div v-if="store.capabilityImport.error" class="hint storage-notice" data-testid="capability-import-error">
            {{ store.capabilityImport.error }}
          </div>
        </div>
        <div class="capability-row capability-import-actions">
          <button class="rail-btn" type="button" data-testid="capability-import-cancel" @click="cancelCapabilityImport()">Cancel</button>
          <button class="rail-btn" type="button" data-testid="capability-import-confirm"
            :disabled="importing" @click="confirmImport()">
            {{ importSummary.needsMismatchAcceptance ? 'Continue and import' : 'Import' }}
          </button>
        </div>
      </template>
      <template v-else-if="importCommit">
        <!-- C3 O1: the commit succeeded but the first-install
             auto-enable failed — the package stays installed and
             disabled, and the reason is shown instead of a silent
             "done". D12: the SAME branch hosts the connect-credentials
             step; an enableError is shown above it when present. -->
        <template v-if="importConnectActive">
          <div class="capability-import-content">
            <div v-if="importCommit.enableError" class="hint storage-notice" data-testid="capability-import-enable-error">{{ importCommit.enableError }}</div>
            <div id="capability-import-title" class="capability-import-title">Connect credentials and servers</div>
            <div class="hint">This package declares credentials and external servers that are not connected yet. You can also connect them later on the capability card.</div>
            <!-- D15: each credential row renders the SHARED CredentialConnectPanel
                 (the same component as the settings dialog and the in-task card):
                 the label and $NAME, the package's prompt copy as the provider's
                 explanation, Locus's send rule, the save option. The typed value
                 lives only inside the panel; the bottom Connect submits every
                 filled panel. -->
            <div v-for="row in importConnectRows" :key="row.name" class="cred-item"
              :data-testid="'import-credential-row-' + row.name">
              <div class="capability-row cred-row">
                <span class="cred-label">{{ row.label }}</span>
                <span class="mono">${{ row.name }}</span>
                <span v-if="row.done" class="capability-state" data-state="connected"
                  :data-testid="'import-credential-state-' + row.name">
                  {{ row.last4 ? 'Connected ····' + row.last4 : 'Connected' }}</span>
              </div>
              <CredentialConnectPanel
                v-if="!row.done"
                :ref="(el) => setCredPanelRef(row.name, el)"
                :declaration="row.decl"
                flavor="firstConnect"
                :provider-label="capabilityDisplayName"
                testid-prefix="import-credential"
                :testid-suffix="'-' + row.name"
                hide-cancel
                :busy="importConnectBusy"
                busy-label="Connecting…"
                :error="row.error"
                @confirm="(v) => connectOneImportCredential(row, v)"
              />
            </div>
            <!-- C3 phase-2 §5.2.2–5.2.6: the SAME step lists the package's
                 MCP servers — display name, capability, address, the consent
                 sentence (its bolded MUST line emphasized), a token input
                 when the server's credential is not connected yet, and a
                 per-row Connect. Connecting never touches the network. -->
            <div v-for="row in importMcpConnectRows" :key="'mcp-' + row.serverId" class="cred-item"
              :data-testid="'import-mcp-row-' + row.serverId">
              <div class="capability-row cred-row">
                <span class="cred-label">{{ row.displayName }}</span>
                <span class="mono">{{ row.url }}</span>
                <span v-if="row.done" class="capability-state" data-state="connected"
                  :data-testid="'import-mcp-state-' + row.serverId">Connected</span>
              </div>
              <div class="hint">Part of capability <span class="mono">{{ row.capabilityId }}</span>.</div>
              <div v-if="row.credentialConnected" class="hint"
                :data-testid="'import-mcp-uses-credential-' + row.serverId">
                Uses connected credential {{ row.credential }}<template v-if="row.last4"> (••••{{ row.last4 }})</template>.
              </div>
              <!-- D15: the SHARED panel with the §5.2 consent sentence (its
                   bolded MUST line) and the fixed endpoint; the per-row Connect
                   is the panel's confirm button. Connect is VERIFIED against the
                   real server before the row reads Connected. -->
              <CredentialConnectPanel
                v-if="!row.done && !row.credentialConnected"
                :ref="(el) => setMcpPanelRef(row.serverId, el)"
                :declaration="row.decl"
                :flavor="row.flavor"
                :server="{ id: row.serverId, displayName: row.displayName, url: row.url }"
                :provider-label="row.displayName"
                fallback-title="Connect external server"
                testid-prefix="import-mcp"
                :testid-suffix="'-' + row.serverId"
                :confirm-testid="'import-mcp-connect-' + row.serverId"
                hide-cancel
                :busy="importConnectBusy"
                busy-label="Verifying…"
                :error="row.error"
                @confirm="(v) => connectOneImportMcp(row, v)"
              />
              <div v-if="row.credentialConnected" class="capability-row capability-import-actions">
                <button class="rail-btn" type="button" :disabled="row.done || importConnectBusy"
                  :data-testid="'import-mcp-connect-' + row.serverId" @click="connectOneImportMcp(row, { value: '', remember: true })">Connect</button>
              </div>
            </div>
          </div>
          <div class="capability-row capability-import-actions">
            <button class="rail-btn" type="button" data-testid="capability-import-skip"
              :disabled="importConnectBusy" @click="skipImportConnect">Skip for now</button>
            <button class="rail-btn" type="button" :disabled="importConnectBusy"
              data-testid="capability-import-connect" @click="confirmImportConnect">Connect</button>
          </div>
        </template>
        <template v-else>
          <div class="capability-import-content">
            <div id="capability-import-title" class="capability-import-title">Package imported, but it could not be enabled</div>
            <div class="hint"><span class="mono">{{ importCommit.id }}</span> is installed and disabled.</div>
            <div class="hint storage-notice" data-testid="capability-import-enable-error">{{ importCommit.enableError }}</div>
          </div>
          <div class="capability-row capability-import-actions">
            <button class="rail-btn" type="button" data-testid="capability-import-cancel" @click="cancelCapabilityImport()">Close</button>
          </div>
        </template>
      </template>
    </div>
  </div>
</template>

<script setup>
import { computed, ref, watch } from 'vue';
import {
  store, confirmCapabilityImport, cancelCapabilityImport, connectCredential,
  connectMcpServer, credentialSummary, credentialRejected, connectionReasonLine,
} from '../ui/store.js';
import { credentialSendLine } from '../ui/credential-format.js';
import CredentialConnectPanel from './CredentialConnectPanel.vue';

// The import dialog's summary is read through a computed so the template
// never reaches into possibly-missing fields.
const importSummary = computed(() => {
  const c = store.capabilityImport;
  return c && c.summary ? c.summary : null;
});

// C3 O1: a commit that succeeded but could not auto-enable stays in the
// dialog as a result report ({ id, state, enableError }).
const importCommit = computed(() => {
  const c = store.capabilityImport;
  return c && c.commit ? c.commit : null;
});

// ---------- D12: the import dialog's connect-credentials step ----------
// Entered after a successful commit when the package declares
// needs-connection credentials. The typed key values live ONLY in these
// local refs — never in the store, storage or an error message — and are
// cleared when the step closes (Connect finished, Skip for now, or the
// dialog going away).
const importConnectActive = computed(() => {
  const c = store.capabilityImport;
  return !!(c && c.commit && c.connectStep);
});
// { name, label, decl, error, done, last4 } — the typed value lives ONLY in
// the row's CredentialConnectPanel (cleared when the step closes).
const importConnectRows = ref([]);
// C3 phase-2 §5.2: the SAME step's MCP server rows —
// { serverId, displayName, capabilityId, url, credential, credentialConnected,
//   last4, decl, flavor, error, done }.
const importMcpConnectRows = ref([]);
const importConnectBusy = ref(false);
const credPanelRefs = {};
const mcpPanelRefs = {};
function setCredPanelRef(name, el) {
  if (el) credPanelRefs[name] = el; else delete credPanelRefs[name];
}
function setMcpPanelRef(serverId, el) {
  if (el) mcpPanelRefs[serverId] = el; else delete mcpPanelRefs[serverId];
}
const capabilityDisplayName = computed(() => {
  const id = store.capabilityImport && store.capabilityImport.commit && store.capabilityImport.commit.id;
  const cap = store.capabilities.find((x) => x.id === id);
  return cap ? (cap.displayName || cap.id) : '';
});

function openImportConnectStep() {
  const c = store.capabilityImport;
  const id = c && c.commit && c.commit.id;
  const cap = store.capabilities.find((x) => x.id === id);
  importConnectRows.value = ((cap && cap.credentials) || [])
    .filter((d) => d.state === 'needs-connection')
    .map((d) => ({ name: d.name, label: d.label, decl: d, error: null, done: false, last4: null }));
  importMcpConnectRows.value = ((cap && cap.mcps) || [])
    .filter((m) => m && m.url && m.state === 'needs-connection')
    .map((m) => {
      const s = m.credential ? credentialSummary(m.credential) : null;
      const credentialConnected = !!m.credential && !!s && s.state === 'connected';
      const decl = m.credential ? ((cap.credentials || []).find((d) => d.name === m.credential) || null) : null;
      return {
        serverId: m.id,
        displayName: m.displayName || m.id,
        capabilityId: id,
        url: m.url,
        credential: m.credential || '(none)',
        credentialConnected,
        last4: credentialConnected ? s.last4 : null,
        decl,
        flavor: m.credential && credentialRejected(m.credential) ? 'credentialRejected' : 'firstConnect',
        error: null,
        done: false,
      };
    });
}

function closeImportConnectStep() {
  importConnectRows.value = []; // the panels unmount and clear their values
  importMcpConnectRows.value = [];
  importConnectBusy.value = false;
  for (const k of Object.keys(credPanelRefs)) delete credPanelRefs[k];
  for (const k of Object.keys(mcpPanelRefs)) delete mcpPanelRefs[k];
}

watch(() => store.capabilityImport, (c) => {
  if (!c || !c.connectStep) closeImportConnectStep();
});

// One credential row's connect: the value arrives from the row's panel
// (confirm) and goes straight to the credential service; the panel then
// clears its field. Only the last 4 characters are ever shown. Servers
// secured by the credential become connectable right away.
let importSubmissions = 0;

async function connectOneImportCredential(row, v) {
  if (!row || row.done) return;
  importSubmissions++;
  row.error = null;
  try {
    const s = await connectCredential(row.name, v.value, { remember: v.remember });
    row.done = true;
    row.last4 = s.last4;
    const panel = credPanelRefs[row.name];
    if (panel) panel.clearValue();
    for (const m of importMcpConnectRows.value) {
      if (!m.done && m.credential === row.name) m.credentialConnected = true;
    }
  } catch (e) {
    row.error = e.message || String(e);
  } finally {
    importSubmissions--;
    await settleImportConnect();
  }
}

// One server row's Connect (§5.2.5 + D15): the token connects the
// credential, then the connection is VERIFIED against the real server
// (initialize + tools/list) before the row reads Connected. A refused
// token keeps the row editable with the credentialRejected copy.
async function connectOneImportMcp(row, v) {
  if (!row || row.done || importConnectBusy.value) return;
  const value = v && typeof v.value === 'string' ? v.value : '';
  if (!row.credentialConnected && !value.trim()) return;
  importConnectBusy.value = true;
  try {
    row.error = null;
    const result = await connectMcpServer(row.serverId, {
      token: row.credentialConnected ? '' : value,
      remember: v ? v.remember : true,
    });
    if (result && result.ok) {
      row.done = true;
      const panel = mcpPanelRefs[row.serverId];
      if (panel) panel.clearValue();
    } else {
      applyServerRefusal(row, result);
    }
  } catch (e) {
    row.error = e.message || String(e);
  } finally {
    importConnectBusy.value = false;
    // As before D15: a per-row Connect leaves the step open with the row
    // reading Connected; the bottom Connect / Skip for now close it.
  }
}

// The refusal of ONE verified server connect, applied to its row (shared
// by the per-row connect and the settle step): credential-rejected means
// the service DROPPED the value — the server row goes back to an editable
// panel with the package's credentialRejected copy and the credential row
// is reset (its old value no longer exists). forbidden keeps the value;
// transient reasons keep the saved decision.
function applyServerRefusal(row, result) {
  if (result && result.kind === 'credential-rejected') {
    row.credentialConnected = false;
    row.flavor = 'credentialRejected';
    row.error = 'The service refused this token (http-' + (result.httpStatus || 401) + '). '
      + 'Check that it is complete, not expired and allowed for what you connected.';
    for (const cred of importConnectRows.value) {
      if (cred.name === row.credential && cred.done) {
        cred.done = false;
        cred.last4 = null;
        cred.error = null;
      }
    }
  } else if (result && result.kind === 'forbidden') {
    row.flavor = 'credentialRejected';
    row.error = 'The service accepted the token but does not allow this connection for it (http-403). '
      + 'A token with more access may work.';
  } else if (result && result.transient) {
    row.done = true; // the decision stands; the first task use retries it
  } else {
    row.error = 'The service cannot be used from Locus: ' + connectionReasonLine(row.serverId);
  }
}

// Once no credential submission is in flight: servers whose credential is
// connected get their record + verification; then maybe close the step.
async function settleImportConnect() {
  if (importSubmissions > 0 || importConnectBusy.value) return;
  importConnectBusy.value = true;
  try {
    for (const row of importMcpConnectRows.value) {
      if (row.done || !row.credentialConnected) continue;
      row.error = null;
      try {
        const result = await connectMcpServer(row.serverId, { token: '', remember: true });
        if (result && result.ok) row.done = true;
        else applyServerRefusal(row, result);
      } catch (e) {
        row.error = e.message || String(e);
      }
    }
  } finally {
    importConnectBusy.value = false;
  }
  maybeFinishImportConnect();
}

// A row with nothing typed in its panel.
function panelEmpty(refs, key) {
  const panel = refs[key];
  return !panel || typeof panel.hasValue !== 'function' || !panel.hasValue();
}

// Every row either connected or holds nothing to connect — close exactly
// as the pre-D15 step did (unfilled rows never block the close).
function maybeFinishImportConnect() {
  if (importSubmissions > 0 || importConnectBusy.value) return;
  // A row with a visible error keeps the step OPEN — the user must see the
  // refusal and be able to retry (the panels are empty after a rejection).
  const errored = importConnectRows.value.some((row) => !row.done && row.error)
    || importMcpConnectRows.value.some((row) => !row.done && row.error);
  const credLeft = importConnectRows.value.some((row) => !row.done && !panelEmpty(credPanelRefs, row.name));
  const mcpLeft = importMcpConnectRows.value.some((row) => !row.done
    && (row.credentialConnected || !panelEmpty(mcpPanelRefs, row.serverId)));
  if (!errored && !credLeft && !mcpLeft) cancelCapabilityImport();
}

// The bottom Connect: every credential panel that holds a value submits
// itself (each emits confirm → connectOneImportCredential); the settle
// step then connects the servers whose credential is connected.
function confirmImportConnect() {
  if (importConnectBusy.value || importSubmissions > 0) return;
  let any = false;
  for (const row of importConnectRows.value) {
    const panel = credPanelRefs[row.name];
    if (!row.done && panel && typeof panel.hasValue === 'function' && panel.hasValue()) {
      any = true;
      panel.submit();
    }
  }
  if (!any) void settleImportConnect();
}

function skipImportConnect() {
  cancelCapabilityImport(); // the watch clears the rows (and the values)
}

// Local in-flight flag for the confirm button (double-click guard while
// the commit is running; commit errors stay inside the dialog).
const importing = ref(false);

async function confirmImport() {
  importing.value = true;
  try {
    await confirmCapabilityImport();
    // D12: when the store entered the connect-credentials step, fill the
    // local rows from the just-committed capability's declarations.
    if (importConnectActive.value) openImportConnectStep();
  } finally {
    importing.value = false;
  }
}

function displayNames(list) {
  const arr = Array.isArray(list) ? list : [];
  return arr.length ? arr.map((x) => (x && x.displayName) || (x && x.id) || '?').join(', ') : 'none';
}

function humanSize(n) {
  const bytes = Number(n) || 0;
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}
</script>
