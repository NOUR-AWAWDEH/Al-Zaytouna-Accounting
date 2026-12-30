<script setup>
import Icon from './Icon.vue';
import logoUrl from '../assets/alzetona-logo.png';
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
      <img :src="logoUrl" alt="" class="brand-logo" aria-hidden="true" />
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
