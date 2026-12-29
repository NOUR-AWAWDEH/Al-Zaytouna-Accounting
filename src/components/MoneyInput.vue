<script setup>
import { computed } from 'vue';
import { normalizeNumericString } from '../utils/format.js';
import { ar } from '../i18n/ar.js';

const props = defineProps({
  modelValue: { type: [String, Number], default: '' },
  placeholder: { type: String, default: '0.00' },
  disabled: { type: Boolean, default: false },
  required: { type: Boolean, default: false },
  id: { type: String, default: '' },
});

const emit = defineEmits(['update:modelValue', 'blur']);

const innerValue = computed({
  get: () => props.modelValue ?? '',
  set: (val) => emit('update:modelValue', val),
});

function onBlur(event) {
  const cleaned = normalizeNumericString(event.target.value);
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
      v-model="innerValue"
      type="text"
      inputmode="decimal"
      class="money-input num"
      dir="ltr"
      :placeholder="placeholder"
      :disabled="disabled"
      :required="required"
      autocomplete="off"
      @blur="onBlur"
    />
    <span class="currency-suffix" aria-hidden="true">{{ ar.app.currencySymbol }}</span>
  </div>
</template>
