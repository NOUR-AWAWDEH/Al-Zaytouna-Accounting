<script setup>
import Icon from './Icon.vue';
import logoUrl from '../assets/alzetona-logo.png';
import { ar } from '../i18n/ar.js';
import { businessName, setActiveModule } from '../stores/app.js';
import { computed, ref, watch } from 'vue';

const props = defineProps({
  active: { type: String, required: true },
  role: { type: String, required: true },
});
const allowed = computed(() => {
  if (props.role === 'owner') return ar.nav;
  const keys = props.role === 'accountant'
    ? new Set(['dashboard', 'sales', 'purchases', 'wastage', 'expenses', 'funding', 'withdrawals', 'liabilities', 'assetsCapital', 'cash', 'fiscalYears', 'reports', 'pricing', 'accounts'])
    : new Set(['dashboard', 'fiscalYears', 'reports', 'pricing', 'accounts', 'assetsCapital']);
  return ar.nav.filter((item) => keys.has(item.key));
});

// Group the visible items under their section headings; sections with no
// visible item (common for read-only roles) are omitted entirely.
const sections = computed(() => ar.navGroups
  .map((group) => ({
    ...group,
    items: allowed.value.filter((item) => item.group === group.key),
  }))
  .filter((section) => section.items.length > 0));

// Accordion dropdowns: one section open at a time. Navigating to a page
// always opens the section that contains it (including on first load).
const openSectionKey = ref(null);
watch(
  () => props.active,
  (key) => {
    const item = ar.nav.find((navItem) => navItem.key === key);
    if (item) openSectionKey.value = item.group;
  },
  { immediate: true },
);

function toggleSection(key) {
  openSectionKey.value = openSectionKey.value === key ? null : key;
}

function containsActive(section) {
  return section.items.some((item) => item.key === props.active);
}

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
      <div v-for="section in sections" :key="section.key" class="nav-section">
        <button
          type="button"
          class="nav-section-toggle"
          :class="{ open: openSectionKey === section.key, 'has-active': containsActive(section) }"
          :aria-expanded="openSectionKey === section.key"
          :aria-controls="`nav-section-${section.key}`"
          @click="toggleSection(section.key)"
        >
          <span>{{ section.label }}</span>
          <span v-if="containsActive(section)" class="nav-active-dot" aria-hidden="true" />
          <Icon name="chevronDown" :size="16" class="nav-chevron" />
        </button>
        <ul v-if="openSectionKey === section.key" :id="`nav-section-${section.key}`" class="nav-list nav-sublist">
          <li v-for="item in section.items" :key="item.key">
            <button
              type="button"
              class="nav-item nav-subitem"
              :class="{ active: active === item.key }"
              :aria-current="active === item.key ? 'page' : undefined"
              @click="select(item.key)"
            >
              <Icon :name="item.icon" :size="19" />
              <span>{{ item.label }}</span>
            </button>
          </li>
        </ul>
      </div>
    </nav>

    <div class="sidebar-footer">
      <span class="offline-dot" />
      <span>{{ ar.app.offlineNote }}</span>
    </div>
  </aside>
</template>
