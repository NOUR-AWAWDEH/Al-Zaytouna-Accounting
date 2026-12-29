<script setup>
import Icon from './Icon.vue';
import { ar } from '../i18n/ar.js';

defineProps({
  title: { type: String, required: true },
  subtitle: { type: String, default: '' },
  icon: { type: String, default: '' },
  loading: { type: Boolean, default: false },
  showRefresh: { type: Boolean, default: true },
});

defineEmits(['refresh']);
</script>

<template>
  <div class="page-header no-print">
    <div class="page-header-text">
      <h1 class="page-title">
        <Icon v-if="icon" :name="icon" :size="24" />
        <span>{{ title }}</span>
      </h1>
      <p v-if="subtitle" class="page-subtitle">{{ subtitle }}</p>
    </div>
    <div class="page-header-actions">
      <slot name="actions" />
      <button
        v-if="showRefresh"
        type="button"
        class="btn btn-outline btn-sm"
        :disabled="loading"
        @click="$emit('refresh')"
      >
        <Icon name="refresh" :size="16" />
        <span>{{ ar.buttons.refresh }}</span>
      </button>
    </div>
  </div>
</template>
