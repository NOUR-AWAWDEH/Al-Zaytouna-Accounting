<script setup>
import { ref, computed } from 'vue';
import { call } from '../api/bridge.js';
import { ar } from '../i18n/ar.js';
import Icon from '../components/Icon.vue';

const props = defineProps({
  mode: { type: String, required: true },
});
const emit = defineEmits(['authenticated']);

const form = ref({ username: '', display_name: '', password: '', confirm_password: '' });
const busy = ref(false);
const errorMessage = ref('');
const isSetup = computed(() => props.mode === 'setup');
const title = computed(() => (isSetup.value ? ar.auth.firstRunTitle : ar.auth.loginTitle));
const subtitle = computed(() => (isSetup.value ? ar.auth.firstRunSubtitle : ar.auth.loginSubtitle));

async function submit() {
  errorMessage.value = '';
  if (isSetup.value && form.value.password !== form.value.confirm_password) {
    errorMessage.value = ar.auth.passwordMismatch;
    return;
  }
  busy.value = true;
  try {
    await call(isSetup.value ? 'auth_create_initial_owner' : 'auth_login', {
      username: form.value.username,
      display_name: form.value.display_name,
      password: form.value.password,
    });
    emit('authenticated');
  } catch (error) {
    errorMessage.value = error?.message || ar.auth.loginFailed;
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <main class="auth-screen" dir="rtl">
    <section class="auth-card" aria-labelledby="auth-title">
      <div class="auth-brand-mark"><Icon name="dashboard" :size="30" /></div>
      <p class="auth-brand">{{ ar.app.name }}</p>
      <h1 id="auth-title">{{ title }}</h1>
      <p class="auth-subtitle">{{ subtitle }}</p>

      <form class="auth-form" @submit.prevent="submit">
        <label class="form-field">
          <span>{{ ar.auth.username }}</span>
          <input v-model.trim="form.username" type="text" autocomplete="username" required minlength="3" maxlength="64" autofocus>
        </label>

        <label v-if="isSetup" class="form-field">
          <span>{{ ar.auth.displayName }}</span>
          <input v-model.trim="form.display_name" type="text" autocomplete="name" required maxlength="100">
        </label>

        <label class="form-field">
          <span>{{ ar.auth.password }}</span>
          <input v-model="form.password" :type="'password'" :autocomplete="isSetup ? 'new-password' : 'current-password'" required :minlength="isSetup ? 10 : 1" maxlength="1024">
          <small v-if="isSetup">{{ ar.auth.passwordHint }}</small>
        </label>

        <label v-if="isSetup" class="form-field">
          <span>{{ ar.auth.confirmPassword }}</span>
          <input v-model="form.confirm_password" type="password" autocomplete="new-password" required minlength="10" maxlength="1024">
        </label>

        <p v-if="errorMessage" class="auth-error" role="alert">{{ errorMessage }}</p>

        <button class="btn btn-primary auth-submit" type="submit" :disabled="busy">
          <Icon :name="busy ? 'refresh' : 'check'" :size="18" />
          <span>{{ busy ? ar.messages.loading : (isSetup ? ar.auth.createOwner : ar.auth.login) }}</span>
        </button>
      </form>

      <p class="auth-local-note"><span class="offline-dot" />{{ ar.auth.desktopSecurityNote }}</p>
    </section>
  </main>
</template>
