<script setup>
import { ref, computed } from 'vue';
import { call } from '../api/bridge.js';
import { ar } from '../i18n/ar.js';
import Icon from '../components/Icon.vue';
import PasswordInput from '../components/PasswordInput.vue';
import brandLogo from '../assets/alzetona-logo.png';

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
const passwordIsLongEnough = computed(() => form.value.password.length >= 10);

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
  <main v-if="isSetup" class="auth-screen auth-screen--setup" dir="rtl">
    <section class="setup-shell" aria-labelledby="auth-title">
      <div class="setup-content">
        <div class="setup-step">
          <span class="setup-step-number">١</span>
          <span>{{ ar.auth.setupStep }}</span>
        </div>
        <h1 id="auth-title">{{ title }}</h1>
        <p class="setup-intro">{{ subtitle }}</p>

        <form class="auth-form setup-form" @submit.prevent="submit">
          <label class="form-field">
            <span class="field-caption">{{ ar.auth.displayName }}</span>
            <span class="input-control">
              <Icon name="user" :size="17" class="input-leading-icon" />
              <input v-model.trim="form.display_name" type="text" autocomplete="name" required maxlength="100" autofocus>
            </span>
          </label>

          <label class="form-field">
            <span class="field-caption">{{ ar.auth.username }}</span>
            <span class="input-control">
              <Icon name="user" :size="17" class="input-leading-icon" />
              <input v-model.trim="form.username" type="text" autocomplete="username" required minlength="3" maxlength="64">
            </span>
          </label>

          <PasswordInput
            v-model="form.password"
            :label="ar.auth.password"
            autocomplete="new-password"
            required
            :minlength="10"
            :maxlength="1024"
            aria-describedby="setup-password-hint"
          />

          <PasswordInput
            v-model="form.confirm_password"
            :label="ar.auth.confirmPassword"
            autocomplete="new-password"
            required
            :minlength="10"
            :maxlength="1024"
          />

          <small id="setup-password-hint" class="password-guidance setup-password-hint">
            <span class="password-check" :class="{ 'is-valid': passwordIsLongEnough }">
              <Icon :name="passwordIsLongEnough ? 'check' : 'info'" :size="14" />
            </span>
            <span>{{ ar.auth.passwordHint }}</span>
          </small>

          <p v-if="errorMessage" class="auth-error" role="alert">{{ errorMessage }}</p>

          <button class="btn btn-primary auth-submit setup-submit" type="submit" :disabled="busy">
            <span>{{ busy ? ar.messages.loading : ar.auth.createOwner }}</span>
            <Icon :name="busy ? 'refresh' : 'check'" :size="18" />
          </button>
        </form>

        <div class="setup-local-note">
          <Icon name="shield" :size="17" />
          <span>{{ ar.auth.desktopSecurityNote }}</span>
        </div>
      </div>

      <aside class="setup-aside">
        <div class="setup-brand">
          <img :src="brandLogo" :alt="ar.app.name">
        </div>
        <span class="setup-aside-kicker">{{ ar.auth.setupWelcome }}</span>
        <h2>{{ ar.auth.setupWelcomeTitle }}</h2>
        <p class="setup-aside-copy">{{ ar.auth.setupWelcomeCopy }}</p>

        <ul class="setup-benefits">
          <li>
            <span class="setup-benefit-icon"><Icon name="shield" :size="18" /></span>
            <span>{{ ar.auth.setupBenefitLocal }}</span>
          </li>
          <li>
            <span class="setup-benefit-icon"><Icon name="settings" :size="18" /></span>
            <span>{{ ar.auth.setupBenefitRoles }}</span>
          </li>
          <li>
            <span class="setup-benefit-icon"><Icon name="check" :size="18" /></span>
            <span>{{ ar.auth.setupBenefitControl }}</span>
          </li>
        </ul>

        <div class="setup-aside-footer">
          <span class="offline-dot" />
          <span>{{ ar.app.offlineNote }}</span>
        </div>
        <span class="setup-orbit setup-orbit--one" aria-hidden="true" />
        <span class="setup-orbit setup-orbit--two" aria-hidden="true" />
      </aside>
    </section>
  </main>

  <main v-else class="auth-screen" dir="rtl">
    <section class="auth-card" aria-labelledby="auth-title">
      <div class="auth-brand-mark">
        <img :src="brandLogo" :alt="ar.app.name">
      </div>
      <p class="auth-brand">{{ ar.app.name }}</p>
      <h1 id="auth-title">{{ title }}</h1>
      <p class="auth-subtitle">{{ subtitle }}</p>

      <form class="auth-form" @submit.prevent="submit">
        <label class="form-field">
          <span class="field-caption">{{ ar.auth.username }}</span>
          <span class="input-control">
            <Icon name="user" :size="17" class="input-leading-icon" />
            <input v-model.trim="form.username" type="text" autocomplete="username" required minlength="3" maxlength="64" autofocus>
          </span>
        </label>

        <PasswordInput
          v-model="form.password"
          :label="ar.auth.password"
          autocomplete="current-password"
          required
          :minlength="1"
          :maxlength="1024"
        />

        <p v-if="errorMessage" class="auth-error" role="alert">{{ errorMessage }}</p>

        <button class="btn btn-primary auth-submit" type="submit" :disabled="busy">
          <Icon :name="busy ? 'refresh' : 'check'" :size="18" />
          <span>{{ busy ? ar.messages.loading : ar.auth.login }}</span>
        </button>
      </form>

      <p class="auth-local-note"><span class="offline-dot" />{{ ar.auth.desktopSecurityNote }}</p>
    </section>
  </main>
</template>
