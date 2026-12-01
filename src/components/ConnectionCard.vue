<template>
  <!-- D15 in-task connection card, rendered at the ApprovalCard's position
       (MainWorkspace.vue) in the conversation that hit the need. Three
       states of store.connectionCard:
         pending   — the task needs a connection that is missing (the
                     firstConnect copy) or the service refused the value
                     (the credentialRejected copy); the SHARED
                     CredentialConnectPanel asks for the value;
         dismissed — the user cancelled: the task is untouched and the
                     collapsed card stays as the manual recovery entry;
         connected — a verified reconnect landed: "Continue task" (a NEW
                     user turn — never an automatic replay) and, when the
                     model is not configured, the next-step entry to it.
       The card belongs to ONE conversation and only shows while that
       conversation is the active one. -->
  <div
    v-if="card && visible"
    ref="cardEl"
    class="approval-card connection-card"
    :class="{ 'connection-card-dismissed': card.status === 'dismissed' }"
    tabindex="-1"
    role="group"
    :aria-label="card.status === 'connected' ? card.serverDisplayName + ' connected' : 'Connect ' + card.serverDisplayName"
    data-testid="connection-card"
    :data-state="card.status"
  >
    <template v-if="card.status === 'connected'">
      <div class="approval-title">{{ card.serverDisplayName }} connected</div>
      <p class="approval-lead" data-testid="connection-card-connected-lead">{{ connectedLead }}</p>
      <div v-if="needsModel" class="approval-detail" data-testid="connection-card-needs-model">
        No model is configured on this device yet. Locus needs a model API key before a task can run —
        your draft and this conversation stay as they are.
      </div>
      <div class="approval-actions">
        <button v-if="needsModel" class="approval-btn" type="button" data-testid="connection-card-setup-model" @click="setupModel()">Set up the model</button>
        <button class="approval-btn primary" type="button" :disabled="!isLive" data-testid="connection-card-continue" @click="continueTask()">
          {{ isLive ? 'Continue task' : 'Open the live conversation to continue' }}
        </button>
        <button class="approval-btn" type="button" data-testid="connection-card-dismiss" @click="dismissConnected()">Not now</button>
      </div>
    </template>

    <template v-else-if="card.status === 'dismissed'">
      <div class="approval-title">{{ card.serverDisplayName }} is not connected</div>
      <p class="approval-lead">The task is paused on it. Connect whenever you are ready — nothing else changes.</p>
      <div class="approval-actions">
        <button class="approval-btn primary" type="button" data-testid="connection-card-reopen" @click="reopen()">Connect {{ card.serverDisplayName }}</button>
      </div>
    </template>

    <template v-else>
      <CredentialConnectPanel
        ref="panelEl"
        :declaration="declaration ? declaration.credential : null"
        :flavor="card.flavor"
        :server="serverView"
        :provider-label="providerLabel"
        :scope-line="scopeLine"
        :refusal-line="refusalLine"
        :links="links"
        :fallback-title="'Connect ' + card.serverDisplayName"
        testid-prefix="connection-card"
        :busy="busy"
        busy-label="Verifying with the service…"
        :confirm-label="card.flavor === 'credentialRejected' ? 'Reconnect' : 'Connect'"
        :error="error"
        :status="status"
        :status-text="statusText"
        compact
        @confirm="connect"
        @cancel="dismiss"
      />
    </template>
  </div>
</template>

<script setup>
import { computed, nextTick, ref, watch } from 'vue';
import {
  store, connectionCardCopy, connectionCardDeclaration, connectMcpServer,
  dismissConnectionCard, reopenConnectionCard, continueTaskAfterConnection,
  openModelSettings, githubTokenCreateUrl,
} from '../ui/store.js';
import { connectionReasonText } from '../ui/credential-format.js';
import CredentialConnectPanel from './CredentialConnectPanel.vue';

const card = computed(() => store.connectionCard);
// Only in the card's own conversation.
const visible = computed(() => !!card.value && (!card.value.conversationId
  || card.value.conversationId === store.activeConversationId));
const isLive = computed(() => !card.value || !card.value.conversationId
  || card.value.conversationId === store.liveConversationId);
const declaration = computed(() => connectionCardDeclaration());
const serverView = computed(() => (card.value ? {
  id: card.value.serverId, displayName: card.value.serverDisplayName, url: card.value.url,
} : null));
const isGithub = computed(() => !!card.value && /^https:\/\/api\.githubcopilot\.com\//.test(card.value.url || ''));
const providerLabel = computed(() => (declaration.value ? declaration.value.mcp.displayName || card.value.serverDisplayName : card.value.serverDisplayName));
// Locus-controlled scope text (never from the package).
const scopeLine = computed(() => (isGithub.value
  ? 'Read-only: pull requests, issues, files and commits of the repositories you choose. Locus can only read, never write to GitHub.'
  : ''));
const links = computed(() => (isGithub.value
  ? [{ label: 'Create a fine-grained personal access token on GitHub ↗', url: githubTokenCreateUrl() }]
  : []));
const needsModel = computed(() => !store.settings.apiKey);
const connectedLead = computed(() => {
  const n = card.value && Number.isInteger(card.value.toolCount) ? card.value.toolCount : null;
  return 'Verified with the service' + (n !== null ? ' — ' + n + ' tools available' : '') + '. '
    + 'Nothing was re-sent: continue when you are ready.';
});

const busy = ref(false);
const error = ref('');
const status = ref('');
const statusText = ref('');
const refusalLine = ref('');
const panelEl = ref(null);
const cardEl = ref(null);

function resetForm() {
  error.value = '';
  status.value = '';
  statusText.value = '';
  refusalLine.value = '';
}

// A refused value shows the service's own reason beside the form.
function refusalTextFor(result) {
  if (!result) return '';
  if (result.kind === 'credential-rejected') {
    return 'The service refused this token (http-' + (result.httpStatus || 401) + '). '
      + 'Check that it is copied completely, not expired, and allowed for the repositories you chose.';
  }
  if (result.kind === 'forbidden') {
    return 'The service accepted the token but does not allow this connection for it (http-403). '
      + 'A token with more access — or access to the repository involved — may work.';
  }
  return '';
}

async function connect({ value, remember }) {
  if (!card.value || busy.value) return;
  busy.value = true;
  error.value = '';
  status.value = '';
  statusText.value = '';
  refusalLine.value = '';
  const serverId = card.value.serverId;
  try {
    const result = await connectMcpServer(serverId, { token: value, remember, fromTask: true });
    if (panelEl.value) panelEl.value.clearValue();
    if (result && result.ok && result.verified) {
      status.value = 'connected';
      statusText.value = 'Connected';
      return; // the store turned the card into its connected state
    }
    if (result && result.ok) {
      status.value = 'connected';
      statusText.value = 'Connected';
      return;
    }
    if (result && result.kind === 'credential-rejected') {
      refusalLine.value = refusalTextFor(result);
      return; // the store switched the card to the credentialRejected copy
    }
    if (result && result.kind === 'forbidden') {
      refusalLine.value = refusalTextFor(result);
      return;
    }
    if (result && result.transient) {
      status.value = 'saved-unverified';
      statusText.value = 'Connection saved, not verified yet: ' + connectionReasonText(result.reason)
        + ' The next task retries it automatically.';
      return;
    }
    error.value = 'The service cannot be used from Locus: ' + connectionReasonText(result && result.reason);
  } catch (e) {
    error.value = (e && e.message) || String(e);
  } finally {
    busy.value = false;
  }
}

async function dismiss() {
  resetForm();
  await dismissConnectionCard();
}
function reopen() {
  resetForm();
  reopenConnectionCard();
  nextTick(() => { if (panelEl.value) panelEl.value.focus(); });
}
async function continueTask() {
  resetForm();
  await continueTaskAfterConnection();
}
async function dismissConnected() {
  resetForm();
  store.connectionCard = null;
}
function setupModel() {
  openModelSettings();
}

// A new card for another server / a raised card: fresh form state.
watch(() => store.connectionCard && (store.connectionCard.serverId + ':' + store.connectionCard.status), () => {
  resetForm();
  nextTick(() => { if (card.value && card.value.status === 'pending' && panelEl.value) panelEl.value.focus(); });
});
</script>
