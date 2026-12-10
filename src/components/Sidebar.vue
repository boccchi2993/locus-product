<template>
  <aside class="sidebar">
    <div class="sidebar-brand">
      <span class="brand-mark">L</span>
      <span class="brand-name">Locus</span>
      <span class="brand-ver">v0.4</span>
      <button
        class="icon-btn drawer-close"
        type="button"
        aria-label="Close navigation"
        @click="store.sidebarDrawerOpen = false"
      >×</button>
    </div>

    <button class="new-task-btn" type="button" @click="onNewTask">
      <span class="plus-glyph">+</span> New task
    </button>

    <div class="sidebar-search">
      <input
        v-model="store.sidebarSearch"
        type="text"
        placeholder="Search tasks"
        spellcheck="false"
      >
    </div>

    <div class="recents-label">Recents</div>
    <nav class="recents" aria-label="Recent tasks">
      <div v-for="conv in filteredRecents" :key="conv.id" class="recent-entry">
        <div class="recent-row">
          <button class="recent-item" :class="{ active: conv.id === store.activeConversationId }"
            type="button" @click="onOpenConversation(conv.id)">
            <span class="recent-title">{{ conv.title }}</span>
            <span class="recent-status" :data-status="conv.status">{{ statusLabel(conv.status) }}</span>
          </button>
          <button class="recent-delete" type="button" :aria-label="'Delete ' + conv.title" title="Delete task"
            :aria-expanded="deleteArmId === conv.id"
            :disabled="store.busy || store.cancelling || deleting" @click="armDelete(conv.id)">
            <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.25" aria-hidden="true">
              <path d="M2.5 4.5h11M6 4.5V2.8h4v1.7M4.2 4.5l.6 8.8h6.4l.6-8.8M7 7v4.2M9 7v4.2"/>
            </svg>
          </button>
        </div>
        <div v-if="deleteArmId === conv.id" class="recent-confirm" @keydown.esc.stop.prevent="armDelete(conv.id)">
          <span>Delete this conversation?</span>
          <button class="rail-btn" type="button" :disabled="deleting" @click="armDelete(conv.id)">Cancel</button>
          <button class="rail-btn danger" type="button" :disabled="store.busy || store.cancelling || deleting"
            data-testid="recent-delete-confirm" @click="confirmDelete(conv.id)">Delete</button>
        </div>
      </div>
      <p v-if="deleteError" class="hint storage-notice" role="alert">{{ deleteError }}</p>
      <div v-if="!filteredRecents.length" class="recents-empty">No tasks yet</div>
    </nav>
    <p class="recents-note">Tasks are stored locally in this browser profile; they are not synced to a cloud service.</p>

    <div class="sidebar-footer">
      <button class="footer-btn" type="button" data-testid="sidebar-settings" @click="onOpenSettings">
        <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4">
          <circle cx="8" cy="8" r="2.2"/>
          <path d="M8 1.5v1.8M8 12.7v1.8M1.5 8h1.8M12.7 8h1.8M3.4 3.4l1.3 1.3M11.3 11.3l1.3 1.3M12.6 3.4l-1.3 1.3M4.7 11.3l-1.3 1.3"/>
        </svg>
        Settings
      </button>
      <div class="footer-status">
        <span class="dot" :class="store.workspaceName ? 'on' : 'off'"></span>
        {{ store.workspaceName ? store.workspaceName : 'No external folder mounted' }}
      </div>
    </div>
  </aside>
</template>

<script setup>
import { computed, ref } from 'vue';
import { store, newTask, openConversation, deleteConversation } from '../ui/store.js';

const deleteArmId = ref(null);
const deleting = ref(false);
const deleteError = ref('');

function armDelete(id) {
  if (deleting.value) return;
  deleteArmId.value = deleteArmId.value === id ? null : id;
  deleteError.value = '';
}

async function confirmDelete(id) {
  deleting.value = true;
  deleteError.value = '';
  try {
    await deleteConversation(id);
    deleteArmId.value = null;
  } catch (error) {
    deleteError.value = error.message;
  } finally {
    deleting.value = false;
  }
}

// Choosing a destination from the sidebar also closes the mobile drawer;
// on desktop the flag is meaningless (the sidebar is statically in flow).
function onNewTask() {
  newTask();
  store.sidebarDrawerOpen = false;
}

function onOpenConversation(id) {
  openConversation(id);
  store.sidebarDrawerOpen = false;
}

// Owner UI review 2026-10-29 (mobile item 10): opening Settings from the
// drawer must CLOSE the drawer — otherwise the drawer overlay keeps
// covering the settings modal and the first tap on the modal's × is
// swallowed by the drawer's click-outside handler.
function onOpenSettings() {
  store.settingsOpen = true;
  store.sidebarDrawerOpen = false;
}

const filteredRecents = computed(() => {
  const q = store.sidebarSearch.trim().toLowerCase();
  // Untouched empty tasks add noise to history — only conversations that
  // actually ran are listed.
  const list = store.conversations.filter((c) => c.items.length > 0 || c.status !== 'idle');
  if (!q) return list;
  return list.filter((c) => c.title.toLowerCase().includes(q));
});

function statusLabel(status) {
  switch (status) {
    case 'running': return 'running';
    case 'completed': return 'done';
    case 'cancelled': return 'cancelled';
    case 'error':
    case 'iteration_limit': return 'error';
    case 'session_changed': return 'switched';
    case 'interrupted': return 'interrupted';
    default: return '';
  }
}
</script>
