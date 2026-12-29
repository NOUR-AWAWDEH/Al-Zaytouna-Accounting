<script setup>
import { computed } from 'vue';
import Icon from './Icon.vue';
import { formatMoney, formatNumber } from '../utils/format.js';

const props = defineProps({
  title: { type: String, required: true },
  value: { type: [Number, String], default: null },
  type: { type: String, default: 'money' }, // money | number | text
  subtitle: { type: String, default: '' },
  icon: { type: String, default: '' },
  tone: { type: String, default: 'default' }, // default | olive | sage | warning | danger | info
  negativeRed: { type: Boolean, default: false },
});

const displayValue = computed(() => {
  if (props.type === 'money') return formatMoney(props.value);
  if (props.type === 'number') return formatNumber(props.value, 0);
  if (props.value === null || props.value === undefined || props.value === '') return '—';
  return String(props.value);
});

const valueClasses = computed(() => ({
  'stat-value-money': props.type === 'money' || props.type === 'number',
  'text-danger': props.negativeRed && Number(props.value) < 0,
}));
</script>

<template>
  <div class="stat-card" :class="`tone-${tone}`">
    <div class="stat-card-top">
      <span class="stat-title">{{ title }}</span>
      <span v-if="icon" class="stat-icon"><Icon :name="icon" :size="20" /></span>
    </div>
    <div class="stat-value" :class="valueClasses" :dir="type === 'money' || type === 'number' ? 'ltr' : 'rtl'">
      {{ displayValue }}
    </div>
    <div v-if="subtitle" class="stat-subtitle">{{ subtitle }}</div>
    <slot />
  </div>
</template>
