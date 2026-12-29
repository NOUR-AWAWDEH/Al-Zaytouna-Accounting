<script setup>
import Icon from './Icon.vue';
import { appState, dismissToast } from '../stores/app.js';
import { ar } from '../i18n/ar.js';

const ICON_BY_TYPE = {
  success: 'check',
  error: 'alert',
  warning: 'alert',
  info: 'info',
};
</script>

<template>
  <div class="toast-container no-print" aria-live="polite" dir="rtl">
    <TransitionGroup name="toast-list">
      <div
        v-for="toast in appState.toasts"
        :key="toast.id"
        class="toast-item"
        :class="`toast-${toast.type}`"
        role="status"
      >
        <span class="toast-icon">
          <Icon :name="ICON_BY_TYPE[toast.type] || 'info'" :size="20" />
        </span>
        <span class="toast-text">{{ toast.message }}</span>
        <button
          type="button"
          class="toast-close"
          :aria-label="ar.buttons.close"
          @click="dismissToast(toast.id)"
        >
          <Icon name="close" :size="16" />
        </button>
      </div>
    </TransitionGroup>
  </div>
</template>
