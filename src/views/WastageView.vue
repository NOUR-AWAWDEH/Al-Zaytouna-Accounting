<script setup>
import { ref, computed, onMounted } from 'vue';
import { call, createFormIntent } from '../api/bridge.js';
import { ar } from '../i18n/ar.js';
import { formatMoney, normalizeNumericString, resolvePresetRange, sanitizeDecimalInput, ensureDateInRange } from '../utils/format.js';
import { defaultEntryDate, isDateValidForEntry, isIdempotencyConflict, IDEMPOTENCY_ALREADY_SAVED_MESSAGE, notifyError, notifySuccess, positiveAmountAgorots, startDate } from '../stores/app.js';
import { sumBy } from '../utils/aggregate.js';
import PageHeader from '../components/PageHeader.vue';
import StatCard from '../components/StatCard.vue';
import DataTable from '../components/DataTable.vue';
import DateFilters from '../components/DateFilters.vue';
import MoneyInput from '../components/MoneyInput.vue';
import ReasonModal from '../components/ReasonModal.vue';
import Icon from '../components/Icon.vue';

const categoryOptions = Object.entries(ar.wastageCategories).map(([value, label]) => ({ value, label }));

const loadingList = ref(false);
const loadingInventory = ref(false);
const saving = ref(false);
const voiding = ref(false);
const entries = ref([]);
const inventory = ref([]);

function emptyLine() {
  return { inventory_item_id: '', item_name: '', unit_name: '', quantity: '1', estimated_unit_cost: '' };
}
const wastageIntent = createFormIntent();
const form = ref(emptyForm());
function emptyForm() {
  return { date: defaultEntryDate(), category: 'dough_loss', notes: '', lines: [emptyLine()] };
}

const range = ref({ preset: 'month', ...resolvePresetRange('month') });
const categoryFilter = ref('');

function cleanQuantity(value, trimTrailingSeparator = false) {
  let cleaned = sanitizeDecimalInput(value, { maxDecimals: 3 });
  if (trimTrailingSeparator && cleaned.endsWith('.')) cleaned = cleaned.slice(0, -1);
  return cleaned;
}
function onQuantityInput(target, event) {
  const cleaned = cleanQuantity(event.target.value);
  if (event.target.value !== cleaned) event.target.value = cleaned;
  target.quantity = cleaned;
}
function onQuantityBlur(target, event) {
  const cleaned = cleanQuantity(event.target.value, true);
  if (event.target.value !== cleaned) event.target.value = cleaned;
  target.quantity = cleaned;
}

const invOf = (line) => inventory.value.find((i) => Number(i.id) === Number(line.inventory_item_id));
const lineCost = (line) => {
  const inv = invOf(line);
  const qty = Number(normalizeNumericString(line.quantity));
  if (!inv || !Number.isFinite(qty) || qty <= 0) return 0;
  return Math.min(Math.round(qty * Number(inv.average_cost)), Number(inv.total_value));
};
const lineEstimated = (line) => {
  if (line.inventory_item_id) return 0;
  const qty = Number(normalizeNumericString(line.quantity));
  const est = line.estimated_unit_cost === '' ? 0 : positiveAmountAgorots(line.estimated_unit_cost, true);
  if (!Number.isFinite(qty) || qty <= 0 || !Number.isFinite(est) || est <= 0) return 0;
  return Math.round(qty * est);
};
const totalCost = computed(() => form.value.lines.reduce((s, l) => s + lineCost(l), 0));
const estimatedTotal = computed(() => form.value.lines.reduce((s, l) => s + lineEstimated(l), 0));

const summary = computed(() => ({
  total: sumBy(entries.value, 'total_cost'),
  estimated: sumBy(entries.value, 'estimated_total'),
}));

const columns = [
  { key: 'waste_date', label: ar.fields.date, type: 'date', width: '120px' },
  { key: 'category', label: ar.wastageView.category, width: '170px' },
  { key: 'lines_summary', label: ar.wastageView.linesSummary },
  { key: 'total_cost', label: ar.wastageView.totalCost, type: 'money', strong: true },
  { key: 'estimated_total', label: ar.wastageView.estimatedTotal, type: 'money' },
  { key: 'notes', label: ar.fields.notes },
  { key: 'actions', label: ar.fields.actions, align: 'center', width: '140px' },
];

async function loadEntries() {
  loadingList.value = true;
  try {
    entries.value = await call('list_wastage_entries', {
      from: range.value.from,
      to: range.value.to,
      category: categoryFilter.value || null,
    });
  } catch (err) {
    notifyError(err);
  } finally {
    loadingList.value = false;
  }
}

async function loadInventory() {
  loadingInventory.value = true;
  try {
    inventory.value = await call('list_inventory');
  } catch (err) {
    notifyError(err);
  } finally {
    loadingInventory.value = false;
  }
}

async function refreshAll() {
  await Promise.all([loadEntries(), loadInventory()]);
}

function onRangeChange(next) {
  range.value = next;
  loadEntries();
}

function addLine() {
  form.value.lines.push(emptyLine());
}
function removeLine(index) {
  if (form.value.lines.length <= 1) return;
  form.value.lines.splice(index, 1);
}

async function submitForm() {
  if (saving.value) return;
  if (!isDateValidForEntry(form.value.date)) {
    notifyError(ar.messages.dateBeforeStart);
    return;
  }
  if (!ar.wastageCategories[form.value.category]) {
    notifyError('يرجى اختيار سبب هالك صالح');
    return;
  }
  const items = [];
  for (const line of form.value.lines) {
    const qty = Number(normalizeNumericString(line.quantity));
    if (!Number.isFinite(qty) || qty <= 0) {
      notifyError(ar.messages.quantityInvalid);
      return;
    }
    if (line.inventory_item_id) {
      const inv = invOf(line);
      if (!inv) {
        notifyError(ar.wastageView.selectItem);
        return;
      }
      items.push({ inventory_item_id: Number(inv.id), quantity: qty, unit_name: line.unit_name.trim() });
    } else {
      if (!String(line.item_name || '').trim()) {
        notifyError(ar.messages.itemNameRequired);
        return;
      }
      let estimated = 0;
      if (String(line.estimated_unit_cost ?? '').trim() !== '') {
        estimated = positiveAmountAgorots(line.estimated_unit_cost, true);
        if (!Number.isFinite(estimated)) {
          notifyError(ar.messages.amountInvalid);
          return;
        }
      }
      items.push({
        item_name: String(line.item_name).trim(),
        quantity: qty,
        unit_name: line.unit_name.trim(),
        estimated_unit_cost: estimated,
      });
    }
  }
  saving.value = true;
  try {
    await call('create_wastage_entry', wastageIntent.withKey({
      date: form.value.date,
      category: form.value.category,
      notes: form.value.notes.trim(),
      items,
    }));
    notifySuccess(ar.wastageView.saved);
    const savedDate = form.value.date;
    form.value = emptyForm();
    wastageIntent.rotate();
    range.value = ensureDateInRange(range.value, savedDate);
    await refreshAll();
  } catch (err) {
    if (isIdempotencyConflict(err)) {
      notifySuccess(IDEMPOTENCY_ALREADY_SAVED_MESSAGE);
      form.value = emptyForm();
      wastageIntent.rotate();
      await refreshAll();
    } else {
      notifyError(err);
    }
  } finally {
    saving.value = false;
  }
}

const voidTarget = ref(null);
async function confirmVoid(reason) {
  if (!voidTarget.value) return;
  voiding.value = true;
  try {
    await call('void_wastage_entry', { id: voidTarget.value.id, reason });
    notifySuccess(ar.wastageView.voided);
    voidTarget.value = null;
    await refreshAll();
  } catch (err) {
    notifyError(err);
  } finally {
    voiding.value = false;
  }
}

function linesPreview(row) {
  const lines = row.lines || [];
  if (!lines.length) return '—';
  const first = `${lines[0].item_name} (${lines[0].quantity}${lines[0].unit_name ? ` ${lines[0].unit_name}` : ''})`;
  return lines.length > 1 ? `${first} + ${lines.length - 1} أصناف أخرى` : first;
}

onMounted(refreshAll);
</script>

<template>
  <section class="view-section">
    <PageHeader
      :title="ar.wastageView.title"
      :subtitle="ar.wastageView.subtitle"
      icon="wastage"
      :loading="loadingList"
      @refresh="refreshAll"
    />

    <div class="stats-grid stats-grid-4">
      <StatCard :title="ar.wastageView.totalCost" :value="summary.total" icon="wastage" tone="danger" />
      <StatCard :title="ar.wastageView.estimatedTotal" :value="summary.estimated" icon="reports" tone="warning" />
      <StatCard title="عدد عمليات الهالك في الفترة" :value="entries.length" type="number" icon="expenses" />
      <StatCard title="أصناف المخزون المتوفرة" :value="inventory.length" type="number" icon="purchases" tone="olive" />
    </div>

    <div class="card no-print">
      <div class="card-header">
        <h3 class="card-title"><span>{{ ar.buttons.newWastage }}</span></h3>
      </div>
      <form class="card-body" @submit.prevent="submitForm">
        <p class="form-hint">{{ ar.wastageView.noteHint }}</p>
        <div class="form-grid form-grid-3">
          <div class="form-field">
            <label for="was-date">{{ ar.wastageView.entryDate }} <span class="req">*</span></label>
            <input id="was-date" v-model="form.date" type="date" dir="ltr" :min="startDate" required />
          </div>
          <div class="form-field">
            <label for="was-category">{{ ar.wastageView.category }} <span class="req">*</span></label>
            <select id="was-category" v-model="form.category">
              <option v-for="opt in categoryOptions" :key="opt.value" :value="opt.value">{{ opt.label }}</option>
            </select>
          </div>
          <div class="form-field">
            <label for="was-notes">{{ ar.fields.notesOptional }}</label>
            <input id="was-notes" v-model="form.notes" type="text" placeholder="مثال: احترق أثناء الخبز" />
          </div>
        </div>

        <div class="items-editor">
          <div class="items-editor-header">
            <strong>{{ ar.fields.items }} <span class="req">*</span></strong>
            <button type="button" class="btn btn-sm btn-outline" @click="addLine">
              <Icon name="plus" :size="15" />
              <span>{{ ar.wastageView.addLine }}</span>
            </button>
          </div>
          <div class="items-table-wrap">
            <table class="data-table items-table">
              <thead>
                <tr>
                  <th style="width: 44px">#</th>
                  <th style="min-width: 200px">الصنف / المنتج</th>
                  <th style="width: 140px">{{ ar.fields.unitName }}</th>
                  <th style="width: 130px">{{ ar.wastageView.wastedQuantity }}</th>
                  <th style="width: 170px">{{ ar.wastageView.unitCost }} / {{ ar.wastageView.estimatedUnitCost }}</th>
                  <th style="width: 165px">{{ ar.wastageView.lineCost }}</th>
                  <th style="width: 60px"></th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="(line, idx) in form.lines" :key="idx">
                  <td class="num text-muted">{{ idx + 1 }}</td>
                  <td>
                    <select v-model="line.inventory_item_id">
                      <option value="">{{ ar.wastageView.kindFinished }}</option>
                      <option v-for="inv in inventory" :key="inv.id" :value="String(inv.id)">
                        {{ inv.name }} — {{ ar.wastageView.available }}: {{ inv.quantity }}
                      </option>
                    </select>
                    <input
                      v-if="!line.inventory_item_id"
                      v-model="line.item_name"
                      type="text"
                      style="margin-top: 6px"
                      :placeholder="ar.wastageView.finishedItemPlaceholder"
                      required
                    />
                    <div v-if="!line.inventory_item_id" class="form-hint" style="margin-top: 4px">
                      {{ ar.wastageView.estimatedHint }}
                    </div>
                  </td>
                  <td>
                    <input v-model="line.unit_name" type="text" :placeholder="ar.fields.unitName" />
                  </td>
                  <td>
                    <input
                      :value="line.quantity"
                      type="text"
                      inputmode="decimal"
                      class="num"
                      dir="ltr"
                      placeholder="1"
                      required
                      @input="onQuantityInput(line, $event)"
                      @blur="onQuantityBlur(line, $event)"
                    />
                  </td>
                  <td>
                    <span v-if="line.inventory_item_id" class="num" dir="ltr">
                      {{ formatMoney(invOf(line)?.average_cost ?? 0) }}
                    </span>
                    <MoneyInput v-else v-model="line.estimated_unit_cost" />
                  </td>
                  <td class="num text-strong" dir="ltr">
                    {{ formatMoney(line.inventory_item_id ? lineCost(line) : lineEstimated(line)) }}
                  </td>
                  <td>
                    <button
                      type="button"
                      class="btn-icon btn-icon-danger"
                      :disabled="form.lines.length <= 1"
                      :title="ar.wastageView.removeLine"
                      @click="removeLine(idx)"
                    >
                      <Icon name="close" :size="16" />
                    </button>
                  </td>
                </tr>
              </tbody>
              <tfoot>
                <tr class="totals-row">
                  <td colspan="5" style="text-align: left">{{ ar.wastageView.totalCost }}</td>
                  <td colspan="2" class="num" dir="ltr">{{ formatMoney(totalCost) }}</td>
                </tr>
                <tr v-if="estimatedTotal" class="totals-row">
                  <td colspan="5" style="text-align: left">{{ ar.wastageView.estimatedTotal }}</td>
                  <td colspan="2" class="num" dir="ltr">{{ formatMoney(estimatedTotal) }}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>

        <div class="form-actions">
          <button type="submit" class="btn btn-primary" :disabled="saving">
            <Icon name="plus" :size="18" />
            <span>{{ saving ? ar.messages.loading : ar.wastageView.addEntry }}</span>
          </button>
        </div>
      </form>
    </div>

    <div class="card">
      <div class="card-header card-header-wrap no-print">
        <h3 class="card-title">{{ ar.wastageView.entriesTitle }}</h3>
        <div class="filters-inline">
          <label class="inline-field">
            <span>{{ ar.wastageView.category }}</span>
            <select v-model="categoryFilter" @change="loadEntries">
              <option value="">{{ ar.wastageView.allCategories }}</option>
              <option v-for="opt in categoryOptions" :key="opt.value" :value="opt.value">{{ opt.label }}</option>
            </select>
          </label>
        </div>
      </div>
      <div class="card-body card-body-flush">
        <div class="padded-filters no-print">
          <DateFilters :model-value="range" @update:model-value="range = $event" @change="onRangeChange" />
        </div>
        <DataTable
          :columns="columns"
          :rows="entries"
          :loading="loadingList || loadingInventory"
          :totals="{ total_cost: summary.total, estimated_total: summary.estimated }"
          :empty-text="ar.wastageView.noEntries"
        >
          <template #cell-category="{ row }">
            {{ ar.wastageCategories[row.category] || '—' }}
          </template>
          <template #cell-lines_summary="{ row }">{{ linesPreview(row) }}</template>
          <template #cell-actions="{ row }">
            <button type="button" class="btn btn-xs btn-danger-outline" @click="voidTarget = row">
              <Icon name="ban" :size="14" />
              <span>{{ ar.buttons.void }}</span>
            </button>
          </template>
        </DataTable>
      </div>
    </div>

    <ReasonModal
      :open="Boolean(voidTarget)"
      title="تأكيد إلغاء عملية الهالك"
      :message="ar.wastageView.voidConfirm"
      :loading="voiding"
      @close="voidTarget = null"
      @confirm="confirmVoid"
    />
  </section>
</template>
