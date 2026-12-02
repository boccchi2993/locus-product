<template>
  <!-- SHARED credential connect panel (D15 / C3 §3.2): the ONE form every
       connection moment renders — the settings rows, the import dialog's
       connect step and the in-task connection card. Two layers of text,
       kept visibly apart:
         · the SERVICE PROVIDER's explanation — the package's optional
           prompt copy (credentials[].prompt, plain text only), shown
           under a "… says:" label so the user knows who is talking;
         · Locus's own facts — where the value travels (the send rule),
           what the model may do afterwards, the save option, the confirm
           button and every link (only Product-supplied URLs, never a
           package's). Interpolation only — never v-html, never a URL
           from the package.
       The typed value lives in ONE local ref: cleared on unmount and
       after it is handed to the parent through `confirm`; it never
       reaches the store, storage, an error message or a log. -->
  <div class="cred-panel" :class="{ 'cred-panel-compact': compact }" :data-testid="testidPrefix + '-panel' + testidSuffix">
    <div class="capability-import-title" :data-testid="testidPrefix + '-title' + testidSuffix">{{ copy.title }}</div>

    <!-- provider's explanation (package copy) -->
    <div v-if="copy.description" class="hint cred-provider" :data-testid="testidPrefix + '-provider' + testidSuffix">
      <span v-if="providerLabel" class="cred-provider-label">{{ providerLabel }} says:</span>
      {{ copy.description }}
    </div>

    <!-- Locus-controlled facts -->
    <div v-if="server" class="hint" :data-testid="testidPrefix + '-server' + testidSuffix">
      {{ server.displayName }} · <span class="mono">{{ server.url }}</span>
    </div>
    <div v-if="declaration" class="hint" :data-testid="testidPrefix + '-sendline' + testidSuffix">{{ credentialSendLine(declaration) }}</div>
    <div v-if="server" class="hint">
      <strong>After you connect, the model can call this server's tools in a task
      without asking you each time.</strong>
    </div>
    <div v-if="scopeLine" class="hint" :data-testid="testidPrefix + '-scope' + testidSuffix">{{ scopeLine }}</div>

    <div v-if="refusalLine" class="hint storage-notice" :data-testid="testidPrefix + '-refusal' + testidSuffix">{{ refusalLine }}</div>

    <div class="field">
      <label :for="inputId">{{ copy.inputLabel }}</label>
      <input
        :id="inputId"
        ref="inputEl"
        v-model="value"
        type="password"
        :data-testid="testidPrefix + '-input' + testidSuffix"
        spellcheck="false"
        autocomplete="off"
        :disabled="busy"
        @keydown.enter.prevent="submit()"
      >
      <div v-if="copy.helpText" class="hint" :class="{ 'cred-provider-text': copy.fromPackage.helpText }" :data-testid="testidPrefix + '-help' + testidSuffix">
        <span v-if="copy.fromPackage.helpText && providerLabel" class="cred-provider-label">{{ providerLabel }}:</span>{{ copy.helpText }}
      </div>
    </div>
    <div v-for="link in links" :key="link.url" class="hint">
      <a :href="link.url" target="_blank" rel="noopener noreferrer" :data-testid="testidPrefix + '-link' + testidSuffix">{{ link.label }}</a>
    </div>
    <label class="check-row">
      <input v-model="remember" type="checkbox" :data-testid="testidPrefix + '-remember' + testidSuffix" :disabled="busy">
      Remember on this device
    </label>
    <div class="hint">Saved in this browser on this device. Uncheck on a shared computer.</div>

    <div v-if="error" class="hint storage-notice" :data-testid="testidPrefix + '-error' + testidSuffix">{{ error }}</div>
    <div v-if="status && statusText" class="hint" :class="{ 'storage-notice': status !== 'connected' }" :data-testid="testidPrefix + '-status' + testidSuffix">{{ statusText }}</div>

    <div class="capability-row capability-import-actions">
      <button v-if="!hideCancel" class="rail-btn" type="button" :disabled="busy" :data-testid="testidPrefix + '-cancel' + testidSuffix" @click="cancel()">{{ cancelLabel }}</button>
      <button class="rail-btn primary" type="button" :disabled="busy || !value.trim()" :data-testid="confirmTestid || (testidPrefix + '-confirm' + testidSuffix)" @click="submit()">
        {{ busy ? busyLabel : confirmLabel }}
      </button>
    </div>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { credentialSendLine, credentialPromptCopy } from '../ui/credential-format.js';

const props = defineProps({
  // The credential declaration (label/description/origin/pathPrefix/
  // header/scheme + optional prompt). Null when unknown.
  declaration: { type: Object, default: null },
  // 'firstConnect' | 'credentialRejected'
  flavor: { type: String, default: 'firstConnect' },
  // The MCP server the credential secures ({ id, displayName, url }), or
  // null for a plain credential.
  server: { type: Object, default: null },
  // Who the package copy is attributed to (the service provider's name).
  providerLabel: { type: String, default: '' },
  // Locus-controlled one-line scope explanation.
  scopeLine: { type: String, default: '' },
  // Locus-controlled explanation of a refusal the user just saw.
  refusalLine: { type: String, default: '' },
  // Locus-controlled links [{ label, url }] — never from a package.
  links: { type: Array, default: () => [] },
  // Fallback title when the package ships none (overrides the generic).
  fallbackTitle: { type: String, default: '' },
  testidPrefix: { type: String, default: 'credential' },
  // Appended to every element testid: `${testidPrefix}-input${testidSuffix}`.
  testidSuffix: { type: String, default: '' },
  // Overrides the confirm button's testid (hosts that keep a legacy id).
  confirmTestid: { type: String, default: '' },
  busy: { type: Boolean, default: false },
  busyLabel: { type: String, default: 'Verifying…' },
  confirmLabel: { type: String, default: 'Connect' },
  cancelLabel: { type: String, default: 'Cancel' },
  hideCancel: { type: Boolean, default: false },
  error: { type: String, default: '' },
  // 'connected' | 'saved-unverified' | 'refused' | 'forbidden' | 'unavailable' | ''
  status: { type: String, default: '' },
  statusText: { type: String, default: '' },
  compact: { type: Boolean, default: false },
});
const emit = defineEmits(['confirm', 'cancel']);

// The typed value: the ONLY copy, never stored anywhere else.
const value = ref('');
// D12: remember defaults to CHECKED (opt-out only).
const remember = ref(true);
const inputEl = ref(null);

const inputId = computed(() => 'cred-panel-input-' + props.testidPrefix + props.testidSuffix);

const copy = computed(() => credentialPromptCopy(props.declaration, props.flavor, {
  title: props.fallbackTitle || null,
}));

// A flavor switch (first connect → rejected, or the other way) starts
// with an empty field: a refused value is never pre-filled or reused.
watch(() => props.flavor, () => { value.value = ''; });

function submit() {
  const v = value.value;
  if (props.busy || !v.trim()) return;
  emit('confirm', { value: v, remember: remember.value });
}
// The parent calls this once the value was consumed (success or error):
// the field is cleared; the value never lingers in the component.
function clearValue() { value.value = ''; }
function cancel() {
  if (props.busy) return;
  value.value = '';
  emit('cancel');
}
// Whether the field currently holds a (non-blank) value — hosts use it
// to decide whether a bulk Connect has anything to submit.
function hasValue() {
  return !!value.value.trim();
}
function focus() {
  if (inputEl.value && typeof inputEl.value.focus === 'function') inputEl.value.focus();
}
onBeforeUnmount(() => { value.value = ''; });
defineExpose({ clearValue, focus, hasValue, submit });
</script>
