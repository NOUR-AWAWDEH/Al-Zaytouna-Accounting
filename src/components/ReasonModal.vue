<script setup>
import { ref, watch } from 'vue';
import Modal from './Modal.vue';
import Icon from './Icon.vue';
import { ar } from '../i18n/ar.js';

const props = defineProps({
  open: { type: Boolean, default: false },
  title: { type: String, default: '' },
  message: { type: String, default: ar.messages.confirmVoidDefault },
  loading: { type: Boolean, default: false },
  confirmLabel: { type: String, default: ar.buttons.confirmVoid },
});

const emit = defineEmits(['close', 'confirm']);
const reason = ref('');

watch(
  () => props.open,
  (isOpen) => {
    if (isOpen) reason.value = '';
  },
);

function submit() {
  if (props.loading) return;
  emit('confirm', reason.value.trim());
}
</script>

<template>
  <Modal :open="open" :title="title || ar.buttons.void" size="sm" :persistent="loading" @close="$emit('close')">
    <div class="alert alert-warning">
      <Icon name="alert" :size="20" />
      <p>{{ message }}</p>
    </div>
    <div class="form-field">
      <label>{{ ar.messages.voidReasonLabel }}</label>
      <textarea
        v-model="reason"
        rows="3"
        :placeholder="ar.messages.voidReasonPlaceholder"
        :disabled="loading"
        @keydown.enter.ctrl="submit"
      />
    </div>
    <template #footer>
      <button type="button" class="btn btn-outline" :disabled="loading" @click="$emit('close')">
        {{ ar.buttons.cancel }}
      </button>
      <button type="button" class="btn btn-danger" :disabled="loading" @click="submit">
        <Icon name="ban" :size="16" />
        <span>{{ loading ? ar.messages.loading : confirmLabel }}</span>
      </button>
    </template>
  </Modal>
</template>
