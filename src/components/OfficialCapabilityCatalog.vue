<template>
  <details class="official-catalog" data-testid="official-catalog" @toggle="onToggle">
    <summary class="section-label">Official capability catalog</summary>
    <div class="official-catalog-body">
      <p v-if="loading" class="hint" role="status">Loading capabilities…</p>
      <div v-if="loadError" class="capability-row">
        <p class="hint storage-notice" role="alert">{{ loadError }}</p>
        <button class="rail-btn" type="button" @click="loadCatalog">Retry</button>
      </div>
      <div v-for="entry in entries" :key="entry.id" class="capability-item" :data-testid="'official-capability-' + entry.id">
        <div class="capability-row capability-head">
          <span class="capability-name">{{ entry.name }}</span>
          <span class="capability-version">{{ entry.version }}</span>
          <span v-if="isInstalled(entry)" class="hint">Installed</span>
          <button v-else class="rail-btn" type="button"
            :disabled="store.busy || store.cancelling || !!store.officialCapabilityImportId"
            @click="install(entry.id)">
            {{ store.officialCapabilityImportId === entry.id ? 'Downloading…' : installError?.id === entry.id && installError.retryable ? 'Retry' : 'Install' }}
          </button>
        </div>
        <p class="hint">{{ entry.summary }}</p>
        <p v-if="installError?.id === entry.id" class="hint storage-notice" role="alert">{{ installError.message }}</p>
      </div>
    </div>
  </details>
</template>

<script setup>
import { ref } from 'vue';
import { beginOfficialCapabilityImport, store } from '../ui/store.js';
import { loadOfficialCapabilityCatalog } from '../official-capabilities.js';

const entries = ref([]);
const loading = ref(false);
const loadError = ref('');
const installError = ref(null);

function isInstalled(entry) {
  return store.capabilityPackages.packages.some((pkg) => pkg.id === entry.id && pkg.version === entry.version);
}

function onToggle(event) {
  if (event.target.open && !entries.value.length && !loading.value) loadCatalog();
}

async function loadCatalog() {
  loading.value = true;
  loadError.value = '';
  try {
    entries.value = await loadOfficialCapabilityCatalog();
  } catch (error) {
    loadError.value = error.message;
  } finally {
    loading.value = false;
  }
}

async function install(id) {
  installError.value = null;
  try {
    await beginOfficialCapabilityImport(id);
  } catch (error) {
    installError.value = { id, message: error.message, retryable: error.retryable === true };
  }
}
</script>
