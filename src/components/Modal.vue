<script setup>
import { watch, onBeforeUnmount } from 'vue';
import Icon from './Icon.vue';
import { ar } from '../i18n/ar.js';

const openStack = [];
let bodyLockCount = 0;

const props = defineProps({
  open: { type: Boolean, default: false },
  title: { type: String, default: '' },
  size: { type: String, default: 'md' }, // sm | md | lg | xl
  persistent: { type: Boolean, default: false },
  backdropClass: { type: [String, Array, Object], default: '' },
});

const emit = defineEmits(['close']);

function onKeydown(event) {
  if (event.key !== 'Escape' || !props.open || props.persistent) return;
  const top = openStack[openStack.length - 1];
  if (top === instanceToken) emit('close');
}

const instanceToken = {};

watch(
  () => props.open,
  (isOpen, wasOpen) => {
    if (isOpen && !wasOpen) {
      if (!openStack.includes(instanceToken)) openStack.push(instanceToken);
      bodyLockCount += 1;
      window.addEventListener('keydown', onKeydown);
      document.body.classList.add('modal-open');
    } else if (!isOpen && wasOpen) {
      const idx = openStack.indexOf(instanceToken);
      if (idx !== -1) openStack.splice(idx, 1);
      bodyLockCount = Math.max(0, bodyLockCount - 1);
      window.removeEventListener('keydown', onKeydown);
      if (bodyLockCount === 0) document.body.classList.remove('modal-open');
    }
  },
  { immediate: true },
);

onBeforeUnmount(() => {
  const idx = openStack.indexOf(instanceToken);
  if (idx !== -1) openStack.splice(idx, 1);
  window.removeEventListener('keydown', onKeydown);
  if (props.open) bodyLockCount = Math.max(0, bodyLockCount - 1);
  if (bodyLockCount === 0) document.body.classList.remove('modal-open');
});

function close() {
  if (!props.persistent) emit('close');
}
</script>

<template>
  <Teleport to="body">
    <Transition name="modal-fade">
      <div v-if="open" class="modal-backdrop" :class="backdropClass" @click.self="close">
        <div class="modal-card" :class="`modal-${size}`" role="dialog" aria-modal="true" dir="rtl">
          <div class="modal-header">
            <h3 class="modal-title">{{ title }}</h3>
            <button type="button" class="btn-icon" :aria-label="ar.buttons.close" :title="ar.buttons.close" @click="close">
              <Icon name="close" :size="20" />
            </button>
          </div>
          <div class="modal-body">
            <slot />
          </div>
          <div v-if="$slots.footer" class="modal-footer no-print">
            <slot name="footer" />
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>
