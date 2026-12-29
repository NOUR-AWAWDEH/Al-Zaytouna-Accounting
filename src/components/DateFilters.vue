<script setup>
import { computed } from 'vue';
import { ar } from '../i18n/ar.js';
import { resolvePresetRange } from '../utils/format.js';

const props = defineProps({
  modelValue: { type: Object, required: true }, // { preset, from, to }
  presets: { type: Array, default: () => ['today', 'week', 'month', 'year', 'custom'] },
  showApply: { type: Boolean, default: true },
});

const emit = defineEmits(['update:modelValue', 'change']);

const rangeInvalid = computed(() => {
  const { from, to } = props.modelValue;
  return Boolean(from && to && from > to);
});

function setPreset(preset) {
  const range = preset === 'custom'
    ? { from: props.modelValue.from, to: props.modelValue.to }
    : resolvePresetRange(preset);
  const next = { preset, from: range.from, to: range.to };
  emit('update:modelValue', next);
  if (preset !== 'custom' || (next.from && next.to && next.from <= next.to)) {
    emit('change', next);
  }
}

function onDateChange(field, value) {
  const next = {
    ...props.modelValue,
    preset: 'custom',
    [field]: value,
  };
  emit('update:modelValue', next);
  if (!props.showApply && next.from && next.to && next.from <= next.to) {
    emit('change', next);
  }
}

function applyCustom() {
  if (rangeInvalid.value || !props.modelValue.from || !props.modelValue.to) return;
  emit('change', { ...props.modelValue });
}
</script>

<template>
  <div class="date-filters">
    <div class="preset-group" role="group" :aria-label="ar.reports.selectReport">
      <button
        v-for="preset in presets"
        :key="preset"
        type="button"
        class="btn btn-preset"
        :class="{ active: modelValue.preset === preset }"
        @click="setPreset(preset)"
      >
        {{ ar.datePresets[preset] || preset }}
      </button>
    </div>

    <div class="date-range-inputs">
      <label class="inline-field">
        <span>{{ ar.reports.periodFrom }}</span>
        <input
          type="date"
          :value="modelValue.from"
          dir="ltr"
          :max="modelValue.to || undefined"
          @input="onDateChange('from', $event.target.value)"
        />
      </label>
      <label class="inline-field">
        <span>{{ ar.reports.periodTo }}</span>
        <input
          type="date"
          :value="modelValue.to"
          dir="ltr"
          :min="modelValue.from || undefined"
          @input="onDateChange('to', $event.target.value)"
        />
      </label>
      <button
        v-if="showApply"
        type="button"
        class="btn btn-primary btn-sm"
        :disabled="rangeInvalid || !modelValue.from || !modelValue.to"
        @click="applyCustom"
      >
        {{ ar.buttons.apply }}
      </button>
    </div>
    <p v-if="rangeInvalid" class="field-error">{{ ar.messages.dateRangeInvalid }}</p>
  </div>
</template>
