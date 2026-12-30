<script setup>
import Icon from './Icon.vue';
import { ar } from '../i18n/ar.js';
import { formatDate, formatMonth, formatMoney, formatNumber } from '../utils/format.js';

const props = defineProps({
  columns: { type: Array, required: true },
  rows: { type: Array, default: () => [] },
  rowKey: { type: [String, Function], default: 'id' },
  loading: { type: Boolean, default: false },
  emptyText: { type: String, default: ar.messages.emptyTable },
  totals: { type: Object, default: null },
  totalLabel: { type: String, default: ar.fields.total },
  compact: { type: Boolean, default: false },
});

function keyForRow(row, index) {
  if (typeof props.rowKey === 'function') return props.rowKey(row, index);
  return row[props.rowKey] ?? index;
}

function isNumericColumn(col) {
  return ['money', 'number', 'int', 'code', 'date', 'month'].includes(col.type) || col.numeric;
}

function cellClass(col, value) {
  const classes = [];
  if (isNumericColumn(col)) classes.push('num');
  if (col.type === 'money') classes.push('money-cell');
  if (col.muted) classes.push('text-muted');
  if (col.negativeRed && Number(value) < 0) classes.push('text-danger');
  if (col.strong) classes.push('text-strong');
  if (col.class) classes.push(col.class);
  return classes;
}

function formatCell(col, value, row) {
  if (typeof col.format === 'function') {
    const formatted = col.format(value, row);
    return formatted === null || formatted === undefined || formatted === '' ? '—' : formatted;
  }
  if (value === null || value === undefined || value === '') return '—';
  switch (col.type) {
    case 'money':
      return formatMoney(value);
    case 'number':
      return formatNumber(value, col.maxDigits ?? 2);
    case 'int':
      return formatNumber(value, 0);
    case 'date':
      return formatDate(value);
    case 'month':
      return formatMonth(value);
    case 'code':
      return String(value);
    default:
      return String(value);
  }
}
</script>

<template>
  <div class="table-wrap" :class="{ 'table-compact': compact }">
    <table class="data-table">
      <thead>
        <tr>
          <th
            v-for="col in columns"
            :key="col.key"
            :style="{ width: col.width, minWidth: col.minWidth, textAlign: col.align || (isNumericColumn(col) ? 'left' : 'right') }"
            :class="{ 'col-sticky': col.sticky }"
          >
            {{ col.label }}
          </th>
        </tr>
      </thead>
      <tbody>
        <template v-if="loading">
          <tr>
            <td :colspan="columns.length" class="table-state-cell">
              <div class="table-loading">
                <span class="spinner" />
                <span>{{ ar.messages.loading }}</span>
              </div>
            </td>
          </tr>
        </template>
        <template v-else-if="!rows.length">
          <tr>
            <td :colspan="columns.length" class="table-state-cell">
              <div class="table-empty">
                <Icon name="info" :size="28" />
                <p>{{ emptyText }}</p>
                <slot name="empty-action" />
              </div>
            </td>
          </tr>
        </template>
        <template v-else>
          <template v-for="(row, rowIndex) in rows" :key="keyForRow(row, rowIndex)">
            <tr :class="[row._rowClass || '', { 'row-muted': row.is_voided }]">
              <td
                v-for="col in columns"
                :key="col.key"
                :style="{ textAlign: col.align || (isNumericColumn(col) ? 'left' : 'right') }"
                :class="cellClass(col, row[col.key])"
              >
                <slot
                  v-if="$slots['cell-' + col.key]"
                  :name="'cell-' + col.key"
                  :row="row"
                  :value="row[col.key]"
                  :index="rowIndex"
                />
                <template v-else>{{ formatCell(col, row[col.key], row) }}</template>
              </td>
            </tr>
            <slot name="expand-row" :row="row" :index="rowIndex" :columns="columns" />
          </template>
        </template>
      </tbody>
      <tfoot v-if="totals && rows.length && !loading">
        <tr class="totals-row">
          <td
            v-for="(col, idx) in columns"
            :key="col.key"
            :style="{ textAlign: col.align || (isNumericColumn(col) ? 'left' : 'right') }"
            :class="cellClass(col, totals[col.key])"
          >
            <slot v-if="$slots['total-' + col.key]" :name="'total-' + col.key" :totals="totals" />
            <template v-else-if="totals[col.key] !== undefined && totals[col.key] !== null">
              {{ formatCell(col, totals[col.key], totals) }}
            </template>
            <template v-else-if="idx === 0">{{ totalLabel }}</template>
          </td>
        </tr>
      </tfoot>
    </table>
  </div>
</template>
