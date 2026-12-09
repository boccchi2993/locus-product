<template>
  <main class="main-workspace">
    <header class="main-header">
      <!-- Mobile top bar: ☰ / title / context. The nav trigger is only
           visible <700px (CSS); the rail trigger opens a drawer <1100px
           and toggles the static rail on desktop. -->
      <button
        class="icon-btn nav-toggle"
        type="button"
        aria-label="Open navigation"
        @click="openSidebarDrawer"
      >
        <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.4">
          <path d="M2 4h12M2 8h12M2 12h12"/>
        </svg>
      </button>
      <div class="main-title">{{ conversation ? conversation.title : 'Locus' }}</div>
      <button
        class="rail-toggle"
        type="button"
        :aria-label="contextToggleLabel"
        :title="contextToggleLabel"
        @click="toggleContextPanel"
      >
        <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.4">
          <rect x="1.5" y="2.5" width="13" height="11" rx="2"/>
          <path d="M10 2.5v11"/>
        </svg>
      </button>
    </header>

    <!-- Empty / new-task state: quiet, centered, Cowork-like -->
    <div v-if="isEmpty" class="empty-state">
      <div class="empty-inner">
        <div class="empty-brand">Locus</div>
        <p class="empty-tagline">Work with your local files.</p>
        <p v-if="!store.settings.apiKey" class="empty-hint">
          Set your model API key in
          <button class="linklike model-key-link" type="button" @click="openModelSettings">Settings</button>
          to start a task.
        </p>
        <p v-else-if="!store.workspaceName" class="empty-hint">
          Use <span class="kbd-ish">+</span> below to mount a folder, or just ask something.
        </p>
        <div class="starter-grid" aria-label="Try a task">
          <button v-for="starter in starters" :key="starter.id" class="starter-card" type="button"
            :data-testid="'starter-' + starter.id"
            :disabled="store.busy || store.cancelling || !!pendingStarter || !!store.officialCapabilityImportId"
            @click="chooseStarter(starter)">
            <span class="starter-title">{{ starter.title }}</span>
            <span class="starter-description">{{ starter.description }}</span>
          </button>
        </div>
        <p v-if="store.officialCapabilityImportId && pendingStarter" class="empty-hint" role="status">Downloading capability…</p>
        <p v-if="starterError" class="empty-hint storage-notice" role="alert">{{ starterError }}</p>
        <ApprovalCard />
        <McpElicitationCard />
        <ConnectionCard />
        <Composer ref="starterComposer" :centered="true" />
      </div>
    </div>

    <!-- Active conversation: structured timeline + bottom composer -->
    <template v-else>
      <div ref="scrollEl" class="timeline-scroll">
        <div class="timeline-column">
          <Timeline :conversation="conversation" />
        </div>
      </div>
      <div class="composer-dock">
        <div class="composer-column">
          <ApprovalCard />
          <McpElicitationCard />
          <ConnectionCard />
          <Composer />
        </div>
      </div>
    </template>
  </main>
</template>

<script setup>
import { computed, ref, watch, nextTick } from 'vue';
import {
  store, activeConversation, toggleContextPanel, openSidebarDrawer,
  beginOfficialCapabilityImport, openModelSettings, whenBooted,
} from '../ui/store.js';
import Timeline from './Timeline.vue';
import Composer from './Composer.vue';
import ApprovalCard from './ApprovalCard.vue';
// C3 phase-2 §8.3: the harness 'elicitation' kind renders at the SAME
// position as the ApprovalCard (which steps aside for that kind). One
// pending request at a time is a controller guarantee — the two cards
// can never show at once.
import McpElicitationCard from './McpElicitationCard.vue';
// D15: the in-task connection card (first connect / reconnect after a
// refusal / Continue task) renders at the same position.
import ConnectionCard from './ConnectionCard.vue';

const starters = [
  {
    id: 'excel-openpyxl',
    title: 'Make an Excel workbook',
    description: 'Build a filterable .xlsx with sample sales and totals.',
    prompt: '@excel-openpyxl Create a filterable Excel workbook with sample monthly sales, a totals row, and a frozen header. Save it to /mnt/download.',
  },
  {
    id: 'charts',
    title: 'Chart monthly sales',
    description: 'Turn sample numbers into an SVG bar chart.',
    prompt: '@charts Make an SVG bar chart of monthly sales: January 120, February 180, and March 150. Save it to /mnt/download.',
  },
  {
    id: 'word-docx',
    title: 'Draft a Word report',
    description: 'Create a formatted project update with a status table.',
    prompt: '@word-docx Create a one-page Word project update with headings, a milestone table, and a short next-steps list. Use sample data and save it to /mnt/download.',
  },
];

const starterComposer = ref(null);
const pendingStarter = ref(null);
const starterError = ref('');

function hasStarterCapability(starter) {
  return store.capabilities.some((capability) => capability.id === starter.id);
}

function prepareStarter(starter) {
  if (!store.settings.apiKey.trim()) openModelSettings();
  starterComposer.value?.insertStarterPrompt(starter.prompt);
}

async function chooseStarter(starter) {
  pendingStarter.value = starter;
  starterError.value = '';
  try {
    await whenBooted;
    if (hasStarterCapability(starter)) {
      pendingStarter.value = null;
      prepareStarter(starter);
      return;
    }
    await beginOfficialCapabilityImport(starter.id);
  } catch (error) {
    pendingStarter.value = null;
    starterError.value = error.message;
  }
}

watch(() => store.capabilityImport, (dialog, previous) => {
  if (dialog || !previous || !pendingStarter.value) return;
  const starter = pendingStarter.value;
  pendingStarter.value = null;
  if (hasStarterCapability(starter)) prepareStarter(starter);
});

const conversation = activeConversation;
const isEmpty = computed(() => !conversation.value || conversation.value.items.length === 0);
const contextToggleLabel = computed(() => {
  if (store.narrowLayout) return store.contextDrawerOpen ? 'Close context' : 'Open context';
  return store.rightRailCollapsed ? 'Show context panel' : 'Hide context panel';
});

const scrollEl = ref(null);
watch(
  [
    () => conversation.value?.items.length,
    () => conversation.value && store.stream.conversationId === conversation.value.id
      ? store.stream.text.length + store.stream.reasoning.length : 0,
  ],
  async ([itemCount], [previousCount]) => {
    const el = scrollEl.value;
    const wasNearBottom = el && el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    await nextTick();
    if (scrollEl.value && (itemCount !== previousCount || wasNearBottom)) {
      scrollEl.value.scrollTop = scrollEl.value.scrollHeight;
    }
  }
);
</script>
