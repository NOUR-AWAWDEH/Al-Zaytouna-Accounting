<script setup>
import { ref, watch } from 'vue';
import { call } from '../api/bridge.js';
import { ar } from '../i18n/ar.js';
import Icon from './Icon.vue';

const props = defineProps({ open: { type: Boolean, default: false } });
const emit = defineEmits(['close', 'changed']);
const busy = ref(false);
const errorMessage = ref('');
const form = ref({ current_password: '', new_password: '', confirm_password: '' });

watch(() => props.open, (open) => {
  if (open) {
    errorMessage.value = '';
    form.value = { current_password: '', new_password: '', confirm_password: '' };
  }
});

async function submit() {
  errorMessage.value = '';
  if (form.value.new_password !== form.value.confirm_password) {
    errorMessage.value = ar.auth.passwordMismatch;
    return;
  }
  busy.value = true;
  try {
    await call('change_password', {
      current_password: form.value.current_password,
      new_password: form.value.new_password,
    });
    emit('changed');
  } catch (error) {
    errorMessage.value = error?.message || ar.auth.passwordChangeFailed;
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div v-if="open" class="modal-backdrop" role="presentation" @click.self="emit('close')">
    <section class="modal-card" role="dialog" aria-modal="true" :aria-label="ar.auth.selfPasswordTitle" dir="rtl">
      <header class="modal-header">
        <h2>{{ ar.auth.selfPasswordTitle }}</h2>
        <button type="button" class="icon-button" :aria-label="ar.buttons.close" @click="emit('close')">
          <Icon name="close" :size="18" />
        </button>
      </header>
      <form class="modal-body auth-form" @submit.prevent="submit">
        <label class="form-field">
          <span>{{ ar.auth.currentPassword }}</span>
          <input v-model="form.current_password" type="password" required autocomplete="current-password">
        </label>
        <label class="form-field">
          <span>{{ ar.auth.newPassword }}</span>
          <input v-model="form.new_password" type="password" required minlength="10" maxlength="1024" autocomplete="new-password">
        </label>
        <label class="form-field">
          <span>{{ ar.auth.confirmPassword }}</span>
          <input v-model="form.confirm_password" type="password" required minlength="10" maxlength="1024" autocomplete="new-password">
        </label>
        <p v-if="errorMessage" class="auth-error" role="alert">{{ errorMessage }}</p>
        <footer class="modal-footer">
          <button type="button" class="btn btn-outline" @click="emit('close')">{{ ar.buttons.cancel }}</button>
          <button type="submit" class="btn btn-primary" :disabled="busy">
            {{ busy ? ar.messages.loading : ar.buttons.saveChanges }}
          </button>
        </footer>
      </form>
    </section>
  </div>
</template>
