<script setup>
import { computed } from 'vue';
import { sanitizeDecimalInput } from '../utils/format.js';
import { ar } from '../i18n/ar.js';

const props = defineProps({
  modelValue: { type: [String, Number], default: '' },
  placeholder: { type: String, default: '0' },
  disabled: { type: Boolean, default: false },
  required: { type: Boolean, default: false },
  id: { type: String, default: '' },
});

const innerValue = computed(() => props.modelValue ?? '');

const emit = defineEmits(['update:modelValue', 'blur']);

const MAX_DECIMALS = 1;

function cleanMoney(value, trimTrailingSeparator = false) {
  let cleaned = sanitizeDecimalInput(value, { maxDecimals: MAX_DECIMALS });
  if (trimTrailingSeparator && cleaned.endsWith('.')) cleaned = cleaned.slice(0, -1);
  return cleaned;
}

function onInput(event) {
  const cleaned = cleanMoney(event.target.value);
  if (event.target.value !== cleaned) event.target.value = cleaned;
  emit('update:modelValue', cleaned);
}

function onBlur(event) {
  const cleaned = cleanMoney(event.target.value, true);
  if (event.target.value !== cleaned) event.target.value = cleaned;
  if (cleaned !== String(props.modelValue ?? '')) {
    emit('update:modelValue', cleaned);
  }
  emit('blur');
}
</script>

<template>
  <div class="money-input-wrap">
    <input
      :id="id"
      :value="innerValue"
      type="text"
      inputmode="decimal"
      class="money-input num"
      dir="ltr"
      :placeholder="placeholder"
      :disabled="disabled"
      :required="required"
      autocomplete="off"
      @input="onInput"
      @blur="onBlur"
    />
    <span class="currency-suffix" aria-hidden="true">{{ ar.app.currencySymbol }}</span>
  </div>
</template>
