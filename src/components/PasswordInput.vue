<script setup>
import { ref, useId } from 'vue';
import Icon from './Icon.vue';
import { ar } from '../i18n/ar.js';

// Shared password field: consistent styling, leading lock icon and an
// accessible show/hide toggle. All native input attributes
// (autocomplete, minlength, aria-describedby, ...) fall through to the input.
const model = defineModel({ type: String, default: '' });

defineProps({
  label: { type: String, required: true },
});

defineOptions({ inheritAttrs: false });

const inputId = `password-${useId()}`;
const visible = ref(false);

function toggleVisibility() {
  visible.value = !visible.value;
}
</script>

<template>
  <div class="form-field password-field">
    <label :for="inputId" class="field-caption">{{ label }}</label>
    <div class="input-control password-control">
      <Icon name="lock" :size="17" class="input-leading-icon" />
      <input
        :id="inputId"
        v-bind="$attrs"
        v-model="model"
        :type="visible ? 'text' : 'password'"
        class="text-input password-input"
        spellcheck="false"
        autocapitalize="off"
        autocorrect="off"
      >
      <button
        type="button"
        class="password-toggle"
        :aria-label="visible ? ar.auth.hidePassword : ar.auth.showPassword"
        :title="visible ? ar.auth.hidePassword : ar.auth.showPassword"
        :aria-pressed="visible"
        @mousedown.prevent
        @click="toggleVisibility"
      >
        <Icon :name="visible ? 'eyeOff' : 'eye'" :size="18" />
      </button>
    </div>
  </div>
</template>
