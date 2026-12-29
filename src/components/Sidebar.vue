<script setup>
import Icon from './Icon.vue';
import { ar } from '../i18n/ar.js';
import { businessName, setActiveModule } from '../stores/app.js';

defineProps({
  active: { type: String, required: true },
});

function select(key) {
  setActiveModule(key);
}
</script>

<template>
  <aside class="sidebar no-print">
    <div class="brand-block">
      <div class="brand-emblem" aria-hidden="true">
        <svg viewBox="0 0 40 40" width="34" height="34">
          <circle cx="20" cy="20" r="18" fill="none" stroke="currentColor" stroke-width="2" opacity="0.35" />
          <path d="M20 9c-6 4-8 11-4 18 2-5 5-8 9-10-1 5-3 10-5 14 7-1 12-6 12-14 0-4-5-7-12-8Z" fill="currentColor" opacity="0.95" />
          <path d="M14 29c4-5 8-10 14-14" stroke="#f4f1e6" stroke-width="1.8" fill="none" stroke-linecap="round" />
        </svg>
      </div>
      <div class="brand-text">
        <h2 class="brand-title">{{ ar.app.name }}</h2>
        <p class="brand-subtitle">{{ businessName }}</p>
      </div>
    </div>

    <nav class="sidebar-nav" :aria-label="ar.app.name">
      <ul class="nav-list">
        <li v-for="item in ar.nav" :key="item.key">
          <button
            type="button"
            class="nav-item"
            :class="{ active: active === item.key }"
            :aria-current="active === item.key ? 'page' : undefined"
            @click="select(item.key)"
          >
            <Icon :name="item.icon" :size="20" />
            <span>{{ item.label }}</span>
          </button>
        </li>
      </ul>
    </nav>

    <div class="sidebar-footer">
      <span class="offline-dot" />
      <span>{{ ar.app.offlineNote }}</span>
    </div>
  </aside>
</template>
