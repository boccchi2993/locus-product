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
          <button class="linklike" type="button" @click="store.settingsOpen = true">Settings</button>
          to start a task.
        </p>
        <p v-else-if="!store.workspaceName" class="empty-hint">
          Use <span class="kbd-ish">+</span> below to mount a folder, or just ask something.
        </p>
        <ApprovalCard />
        <McpElicitationCard />
        <ConnectionCard />
        <Composer :centered="true" />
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
import { store, activeConversation, toggleContextPanel, openSidebarDrawer } from '../ui/store.js';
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
