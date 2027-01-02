<script setup>
import { ref, computed, onMounted } from 'vue';
import { call, createFormIntent } from '../api/bridge.js';
import { ar } from '../i18n/ar.js';
import {
  agorotsToNisInput,
  ensureDateInRange,
  formatMoney,
  normalizeNumericString,
  resolvePresetRange,
  sanitizeDecimalInput,
} from '../utils/format.js';
import { defaultEntryDate, isDateValidForEntry, isIdempotencyConflict, IDEMPOTENCY_ALREADY_SAVED_MESSAGE, notifyError, notifySuccess, positiveAmountAgorots, startDate } from '../stores/app.js';
import { groupPurchasesByItem, groupPurchasesBySupplier, sumBy } from '../utils/aggregate.js';
import PageHeader from '../components/PageHeader.vue';
import StatCard from '../components/StatCard.vue';
import DataTable from '../components/DataTable.vue';
import DateFilters from '../components/DateFilters.vue';
import MoneyInput from '../components/MoneyInput.vue';
import ReasonModal from '../components/ReasonModal.vue';
import Modal from '../components/Modal.vue';
import Icon from '../components/Icon.vue';

const activeTab = ref('history');

const loadingList = ref(false);
const loadingInventory = ref(false);
const loadingCogs = ref(false);
const saving = ref(false);
const savingCogs = ref(false);
const voiding = ref(false);
const editingId = ref(null);

const purchases = ref([]);
const inventory = ref([]);
const cogsEntries = ref([]);
const summaryApi = ref(null);

const purchaseIntent = createFormIntent();
const form = ref(emptyForm());
function emptyItem() {
  return { item_name: '', quantity: '1', unit_price: '' };
}
function emptyForm() {
  return {
    date: defaultEntryDate(),
    supplier: '',
    payment_method: 'cash',
    notes: '',
    items: [emptyItem()],
  };
}

const range = ref({ preset: 'month', ...resolvePresetRange('month') });
const supplierFilter = ref('');

// Quantities allow up to 3 decimals and reject non-numeric characters while typing.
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

function emptyCogsLine() {
  return { inventory_item_id: '', quantity: '1' };
}
const cogsIntent = createFormIntent();
const cogsForm = ref({
  date: defaultEntryDate(),
  notes: '',
  lines: [emptyCogsLine()],
});
const cogsLineCost = (line) => {
  const inv = inventory.value.find((i) => Number(i.id) === Number(line.inventory_item_id));
  const qty = Number(normalizeNumericString(line.quantity));
  if (!inv || !Number.isFinite(qty) || qty <= 0) return 0;
  return Math.min(Math.round(qty * Number(inv.average_cost)), Number(inv.total_value));
};
const cogsTotalCost = computed(() => cogsForm.value.lines.reduce((s, l) => s + cogsLineCost(l), 0));

const lineTotalAgorots = (item) => {
  const qty = Number(normalizeNumericString(item.quantity));
  const unitAgorots = positiveAmountAgorots(item.unit_price);
  if (!Number.isFinite(qty) || qty <= 0 || !Number.isFinite(unitAgorots) || unitAgorots <= 0) return 0;
  return Math.round(qty * unitAgorots);
};

const grandTotalAgorots = computed(() =>
  form.value.items.reduce((sum, item) => sum + lineTotalAgorots(item), 0),
);

const summaryTotals = computed(() => {
  if (summaryApi.value) return summaryApi.value;
  return {
    count: purchases.value.length,
    total: sumBy(purchases.value, 'total_amount'),
    cash_total: purchases.value.filter((p) => p.payment_method === 'cash').reduce((s, p) => s + Number(p.total_amount || 0), 0),
    credit_total: purchases.value.filter((p) => p.payment_method === 'credit').reduce((s, p) => s + Number(p.total_amount || 0), 0),
  };
});

const byItem = computed(() => groupPurchasesByItem(purchases.value));
const bySupplier = computed(() => groupPurchasesBySupplier(purchases.value));

const historyColumns = [
  { key: 'purchase_date', label: ar.fields.date, type: 'date', width: '120px' },
  { key: 'supplier', label: ar.fields.supplier, width: '140px' },
  { key: 'items_summary', label: 'الأصناف' },
  { key: 'total_amount', label: ar.fields.grandTotal, type: 'money', strong: true },
  { key: 'payment_method', label: ar.fields.paymentMethod, width: '105px' },
  { key: 'notes', label: ar.fields.notes },
  { key: 'actions', label: ar.fields.actions, align: 'center', width: '175px' },
];

const inventoryColumns = [
  { key: 'name', label: ar.fields.itemName },
  { key: 'quantity', label: ar.fields.quantity, type: 'number', maxDigits: 3 },
  { key: 'average_cost', label: 'متوسط تكلفة الوحدة', type: 'money' },
  { key: 'total_value', label: 'القيمة الإجمالية للمخزون', type: 'money', strong: true },
];

const itemModalColumns = [
  { key: 'item_name', label: ar.fields.itemName },
  { key: 'quantity', label: ar.fields.quantity, type: 'number', maxDigits: 3 },
  { key: 'unit_price', label: ar.fields.unitPrice, type: 'money' },
  { key: 'line_total', label: ar.fields.lineTotal, type: 'money', strong: true },
];

const cogsColumns = [
  { key: 'entry_date', label: ar.fields.date, type: 'date', width: '120px' },
  { key: 'lines_summary', label: ar.fields.items },
  { key: 'total_cost', label: ar.cogsView.totalCost, type: 'money', strong: true },
  { key: 'notes', label: ar.fields.notes },
  { key: 'actions', label: ar.fields.actions, align: 'center', width: '140px' },
];

async function loadPurchases() {
  loadingList.value = true;
  try {
    const list = await call('list_purchases', {
      from: range.value.from,
      to: range.value.to,
      supplier: supplierFilter.value.trim() || null,
    });
    purchases.value = list;
    summaryApi.value = null;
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

async function loadCogsEntries() {
  loadingCogs.value = true;
  try {
    cogsEntries.value = await call('list_cogs_entries');
  } catch (err) {
    notifyError(err);
  } finally {
    loadingCogs.value = false;
  }
}

async function refreshAll() {
  await Promise.all([loadPurchases(), loadInventory(), loadCogsEntries()]);
}

function addCogsLine() {
  cogsForm.value.lines.push(emptyCogsLine());
}

function removeCogsLine(index) {
  if (cogsForm.value.lines.length <= 1) return;
  cogsForm.value.lines.splice(index, 1);
}

async function submitCogs() {
  if (savingCogs.value) return;
  if (!isDateValidForEntry(cogsForm.value.date)) {
    notifyError(ar.messages.dateBeforeStart);
    return;
  }
  const lines = [];
  for (const line of cogsForm.value.lines) {
    const inv = inventory.value.find((i) => Number(i.id) === Number(line.inventory_item_id));
    if (!inv) {
      notifyError(ar.cogsView.selectItem);
      return;
    }
    const qty = Number(normalizeNumericString(line.quantity));
    if (!Number.isFinite(qty) || qty <= 0) {
      notifyError(ar.messages.quantityInvalid);
      return;
    }
    lines.push({ inventory_item_id: Number(inv.id), quantity: qty });
  }
  savingCogs.value = true;
  try {
    await call('create_cogs_entry', cogsIntent.withKey({
      date: cogsForm.value.date,
      notes: cogsForm.value.notes.trim(),
      items: lines,
    }));
    notifySuccess(ar.cogsView.saved);
    cogsForm.value = { date: defaultEntryDate(), notes: '', lines: [emptyCogsLine()] };
    cogsIntent.rotate();
    await refreshAll();
  } catch (err) {
    if (isIdempotencyConflict(err)) {
      notifySuccess(IDEMPOTENCY_ALREADY_SAVED_MESSAGE);
      cogsForm.value = { date: defaultEntryDate(), notes: '', lines: [emptyCogsLine()] };
      cogsIntent.rotate();
      await refreshAll();
    } else {
      notifyError(err);
    }
  } finally {
    savingCogs.value = false;
  }
}

const voidCogsTarget = ref(null);
async function confirmVoidCogs(reason) {
  if (!voidCogsTarget.value) return;
  voiding.value = true;
  try {
    await call('void_cogs_entry', { id: voidCogsTarget.value.id, reason });
    notifySuccess(ar.cogsView.voided);
    voidCogsTarget.value = null;
    await refreshAll();
  } catch (err) {
    notifyError(err);
  } finally {
    voiding.value = false;
  }
}

function cogsLinesPreview(row) {
  const lines = row.lines || [];
  if (!lines.length) return '—';
  const first = `${lines[0].item_name} (${lines[0].quantity})`;
  return lines.length > 1 ? `${first} + ${lines.length - 1} أصناف أخرى` : first;
}

function onRangeChange(next) {
  range.value = next;
  loadPurchases();
}

function addItemRow() {
  form.value.items.push(emptyItem());
}

function removeItemRow(index) {
  if (form.value.items.length <= 1) return;
  form.value.items.splice(index, 1);
}

function startEdit(row) {
  editingId.value = row.id;
  form.value = {
    date: row.purchase_date,
    supplier: row.supplier || '',
    payment_method: row.payment_method,
    notes: row.notes || '',
    items: (row.items && row.items.length ? row.items : [emptyItem()]).map((it) => ({
      item_name: it.item_name,
      quantity: String(it.quantity),
      unit_price: agorotsToNisInput(it.unit_price),
    })),
  };
  activeTab.value = 'history';
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function cancelEdit() {
  editingId.value = null;
  form.value = emptyForm();
  purchaseIntent.rotate();
}

function validateForm() {
  if (!isDateValidForEntry(form.value.date)) return ar.messages.dateBeforeStart;
  for (const item of form.value.items) {
    if (!String(item.item_name || '').trim()) return ar.messages.itemNameRequired;
    const qty = Number(normalizeNumericString(item.quantity));
    if (!Number.isFinite(qty) || qty <= 0) return ar.messages.quantityInvalid;
    const price = positiveAmountAgorots(item.unit_price);
    if (!Number.isFinite(price) || price <= 0) return ar.messages.amountInvalid;
  }
  return null;
}

async function submitForm() {
  if (saving.value) return;
  const errorMessage = validateForm();
  if (errorMessage) {
    notifyError(errorMessage);
    return;
  }
  const items = form.value.items.map((item) => ({
    item_name: String(item.item_name).trim(),
    quantity: Number(normalizeNumericString(item.quantity)),
    unit_price: positiveAmountAgorots(item.unit_price),
  }));
  saving.value = true;
  try {
    const payload = {
      date: form.value.date,
      supplier: form.value.supplier.trim(),
      payment_method: form.value.payment_method,
      notes: form.value.notes.trim(),
      items,
    };
    if (editingId.value) {
      await call('update_purchase', { id: editingId.value, ...payload });
      notifySuccess(ar.messages.purchaseUpdated);
    } else {
      await call('create_purchase', purchaseIntent.withKey(payload));
      notifySuccess(ar.messages.purchaseSaved);
    }
    const savedDate = form.value.date;
    cancelEdit();
    range.value = ensureDateInRange(range.value, savedDate);
    await refreshAll();
  } catch (err) {
    if (isIdempotencyConflict(err)) {
      notifySuccess(IDEMPOTENCY_ALREADY_SAVED_MESSAGE);
      cancelEdit();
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
    await call('void_purchase', { id: voidTarget.value.id, reason });
    notifySuccess(ar.messages.purchaseVoided);
    if (editingId.value === voidTarget.value.id) cancelEdit();
    voidTarget.value = null;
    await refreshAll();
  } catch (err) {
    notifyError(err);
  } finally {
    voiding.value = false;
  }
}

const detailPurchase = ref(null);

function itemsPreview(row) {
  const items = row.items || [];
  if (!items.length) return '—';
  const first = `${items[0].item_name} (${items[0].quantity})`;
  return items.length > 1 ? `${first} + ${items.length - 1} أصناف أخرى` : first;
}

onMounted(refreshAll);
</script>

<template>
  <section class="view-section">
    <PageHeader
      :title="ar.nav[2].label"
      subtitle="تسجيل فواتير المشتريات متعددة الأصناف ومتابعة المخزون بنظام المشتريات"
      icon="purchases"
      :loading="loadingList"
      @refresh="refreshAll"
    />

    <div class="card no-print">
      <div class="card-header">
        <h3 class="card-title">
          <span>{{ editingId ? 'تعديل فاتورة مشتريات' : 'تسجيل فاتورة مشتريات جديدة' }}</span>
          <span v-if="editingId" class="badge badge-info">رقم {{ editingId }}</span>
        </h3>
        <button v-if="editingId" type="button" class="btn btn-sm btn-outline" @click="cancelEdit">
          {{ ar.buttons.cancel }}
        </button>
      </div>
      <form class="card-body" @submit.prevent="submitForm">
        <div class="form-grid form-grid-4">
          <div class="form-field">
            <label for="pur-date">{{ ar.fields.date }} <span class="req">*</span></label>
            <input id="pur-date" v-model="form.date" type="date" dir="ltr" :min="startDate" required />
          </div>
          <div class="form-field">
            <label for="pur-supplier">{{ ar.fields.supplier }}</label>
            <input id="pur-supplier" v-model="form.supplier" type="text" :placeholder="ar.fields.supplierOptional" />
          </div>
          <div class="form-field">
            <label for="pur-method">{{ ar.fields.paymentMethod }} <span class="req">*</span></label>
            <select id="pur-method" v-model="form.payment_method">
              <option value="cash">{{ ar.paymentMethods.cash }}</option>
              <option value="credit">{{ ar.paymentMethods.credit }}</option>
            </select>
          </div>
          <div class="form-field">
            <label for="pur-notes">{{ ar.fields.notesOptional }}</label>
            <input id="pur-notes" v-model="form.notes" type="text" />
          </div>
        </div>

        <div class="items-editor">
          <div class="items-editor-header">
            <strong>{{ ar.fields.items }} <span class="req">*</span></strong>
            <button type="button" class="btn btn-sm btn-outline" @click="addItemRow">
              <Icon name="plus" :size="15" />
              <span>{{ ar.buttons.addRow }}</span>
            </button>
          </div>

          <div class="items-table-wrap">
            <table class="data-table items-table">
              <thead>
                <tr>
                  <th style="width: 44px">#</th>
                  <th>اسم الصنف</th>
                  <th style="width: 130px">الكمية</th>
                  <th style="width: 190px">سعر الوحدة (شيكل)</th>
                  <th style="width: 170px">إجمالي السطر</th>
                  <th style="width: 60px"></th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="(item, idx) in form.items" :key="idx">
                  <td class="num text-muted">{{ idx + 1 }}</td>
                  <td>
                    <input v-model="item.item_name" type="text" placeholder="اسم الصنف" />
                  </td>
                  <td>
                    <input
                      :value="item.quantity"
                      type="text"
                      inputmode="decimal"
                      class="num"
                      dir="ltr"
                      placeholder="1"
                      @input="onQuantityInput(item, $event)"
                      @blur="onQuantityBlur(item, $event)"
                    />
                  </td>
                  <td>
                    <MoneyInput v-model="item.unit_price" />
                  </td>
                  <td>
                    <span class="num text-strong" dir="ltr">{{ formatMoney(lineTotalAgorots(item)) }}</span>
                  </td>
                  <td>
                    <button
                      type="button"
                      class="btn-icon btn-icon-danger"
                      :disabled="form.items.length <= 1"
                      :title="ar.buttons.removeRow"
                      @click="removeItemRow(idx)"
                    >
                      <Icon name="close" :size="16" />
                    </button>
                  </td>
                </tr>
              </tbody>
              <tfoot>
                <tr class="totals-row">
                  <td colspan="4" style="text-align: left">{{ ar.fields.grandTotal }}</td>
                  <td colspan="2" class="num" dir="ltr">{{ formatMoney(grandTotalAgorots) }}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>

        <p class="form-hint">
          {{ form.payment_method === 'cash'
            ? 'المشتريات النقدية تزيد المخزون وتخصم من رصيد الصندوق.'
            : `المشتريات بالآجل تزيد المخزون وتُسجّل ديناً على المورد. ${ar.messages.supplierCreditHint}` }}
        </p>
        <div class="form-actions">
          <button type="submit" class="btn btn-primary" :disabled="saving">
            <Icon :name="editingId ? 'check' : 'plus'" :size="18" />
            <span>{{ saving ? ar.messages.loading : (editingId ? ar.buttons.saveChanges : ar.buttons.newPurchase) }}</span>
          </button>
          <button v-if="editingId" type="button" class="btn btn-outline" @click="cancelEdit">
            {{ ar.buttons.cancel }}
          </button>
        </div>
      </form>
    </div>

    <div class="card">
      <div class="card-header card-header-wrap no-print">
        <div class="tabs-bar">
          <button type="button" class="tab-btn" :class="{ active: activeTab === 'history' }" @click="activeTab = 'history'">
            سجل المشتريات
          </button>
          <button type="button" class="tab-btn" :class="{ active: activeTab === 'inventory' }" @click="activeTab = 'inventory'">
            المخزون الحالي
          </button>
          <button type="button" class="tab-btn" :class="{ active: activeTab === 'summary' }" @click="activeTab = 'summary'">
            الملخصات حسب الصنف والمورد
          </button>
          <button type="button" class="tab-btn" :class="{ active: activeTab === 'consumption' }" @click="activeTab = 'consumption'; loadCogsEntries()">
            {{ ar.cogsView.tabConsumption }}
          </button>
        </div>
        <button
          type="button"
          class="btn btn-sm btn-outline no-print"
          @click="activeTab === 'inventory' ? loadInventory() : activeTab === 'consumption' ? loadCogsEntries() : loadPurchases()"
        >
          <Icon name="refresh" :size="15" />
          <span>{{ ar.buttons.refresh }}</span>
        </button>
      </div>

      <div class="card-body card-body-flush">
        <template v-if="activeTab !== 'inventory' && activeTab !== 'consumption'">
          <div class="padded-filters no-print">
            <DateFilters :model-value="range" @update:model-value="range = $event" @change="onRangeChange" />
            <div class="filters-inline" style="margin-top: 10px">
              <label class="inline-field">
                <span>{{ ar.fields.supplier }}</span>
                <input
                  v-model="supplierFilter"
                  type="text"
                  placeholder="تصفية باسم المورد..."
                  @keydown.enter="loadPurchases"
                  @change="loadPurchases"
                />
              </label>
              <button type="button" class="btn btn-sm btn-primary" @click="loadPurchases">
                {{ ar.buttons.search }}
              </button>
            </div>
          </div>

          <div class="padded-stats">
            <div class="stats-grid stats-grid-4">
              <StatCard title="إجمالي مشتريات الفترة" :value="summaryTotals.total" tone="olive" icon="purchases" />
              <StatCard title="مشتريات نقدية" :value="summaryTotals.cash_total" icon="cash" />
              <StatCard title="مشتريات بالآجل" :value="summaryTotals.credit_total" tone="warning" icon="liabilities" />
              <StatCard title="عدد الفواتير" :value="purchases.length" type="number" icon="reports" />
            </div>
          </div>
        </template>

        <div v-if="activeTab === 'history'">
          <DataTable
            :columns="historyColumns"
            :rows="purchases"
            :loading="loadingList"
            :totals="{ total_amount: summaryTotals.total }"
            :empty-text="ar.messages.emptyFiltered"
          >
            <template #cell-supplier="{ value }">
              {{ value || 'مورد غير محدد' }}
            </template>
            <template #cell-items_summary="{ row }">
              <div class="items-cell">
                <span>{{ itemsPreview(row) }}</span>
                <button
                  v-if="row.items?.length"
                  type="button"
                  class="btn-link"
                  @click="detailPurchase = row"
                >
                  {{ ar.buttons.showItems }}
                </button>
              </div>
            </template>
            <template #cell-payment_method="{ row }">
              <span class="badge" :class="row.payment_method === 'cash' ? 'badge-success' : 'badge-warning'">
                {{ ar.paymentMethods[row.payment_method] || '—' }}
              </span>
            </template>
            <template #cell-actions="{ row }">
              <div class="row-actions">
                <button type="button" class="btn btn-xs btn-outline" @click="startEdit(row)">
                  <Icon name="edit" :size="14" />
                  <span>{{ ar.buttons.edit }}</span>
                </button>
                <button type="button" class="btn btn-xs btn-danger-outline" @click="voidTarget = row">
                  <Icon name="ban" :size="14" />
                  <span>{{ ar.buttons.void }}</span>
                </button>
              </div>
            </template>
          </DataTable>
        </div>

        <div v-else-if="activeTab === 'inventory'">
          <div class="padded-filters no-print">
            <div class="alert alert-info" style="margin-bottom: 0">
              <Icon name="info" :size="20" />
              <p>يُضاف المخزون من المشتريات، ويُخصم الاستهلاك يدوياً من تبويب «استهلاك المخزون (تكلفة البضاعة المباعة)» ليظهر في قائمة الدخل.</p>
            </div>
          </div>
          <DataTable
            :columns="inventoryColumns"
            :rows="inventory"
            row-key="id"
            :loading="loadingInventory"
            :totals="{ total_value: sumBy(inventory, 'total_value') }"
            empty-text="لا توجد أصناف مسجّلة في المخزون بعد"
          />
        </div>

        <div v-else-if="activeTab === 'consumption'">
          <form class="padded-filters no-print" @submit.prevent="submitCogs">
            <h4 class="sub-card-title">{{ ar.cogsView.title }}</h4>
            <p class="form-hint">{{ ar.cogsView.noteHint }}</p>
            <div class="form-grid form-grid-4">
              <div class="form-field">
                <label for="cogs-date">{{ ar.cogsView.entryDate }} <span class="req">*</span></label>
                <input id="cogs-date" v-model="cogsForm.date" type="date" dir="ltr" :min="startDate" required />
              </div>
              <div class="form-field">
                <label for="cogs-notes">{{ ar.fields.notesOptional }}</label>
                <input id="cogs-notes" v-model="cogsForm.notes" type="text" />
              </div>
            </div>
            <div class="items-editor">
              <div class="items-editor-header">
                <strong>{{ ar.fields.items }} <span class="req">*</span></strong>
                <button type="button" class="btn btn-sm btn-outline" @click="addCogsLine">
                  <Icon name="plus" :size="15" />
                  <span>{{ ar.cogsView.addLine }}</span>
                </button>
              </div>
              <div class="items-table-wrap">
                <table class="data-table items-table">
                  <thead>
                    <tr>
                      <th style="width: 44px">#</th>
                      <th>{{ ar.fields.itemName }}</th>
                      <th style="width: 130px">{{ ar.cogsView.available }}</th>
                      <th style="width: 150px">{{ ar.cogsView.consumedQuantity }}</th>
                      <th style="width: 170px">{{ ar.cogsView.unitCost }}</th>
                      <th style="width: 170px">{{ ar.cogsView.lineCost }}</th>
                      <th style="width: 60px"></th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="(line, idx) in cogsForm.lines" :key="idx">
                      <td class="num text-muted">{{ idx + 1 }}</td>
                      <td>
                        <select v-model="line.inventory_item_id" required>
                          <option value="">{{ ar.cogsView.selectItem }}</option>
                          <option v-for="inv in inventory" :key="inv.id" :value="String(inv.id)">
                            {{ inv.name }}
                          </option>
                        </select>
                      </td>
                      <td class="num">
                        {{ inventory.find((i) => Number(i.id) === Number(line.inventory_item_id))?.quantity ?? '—' }}
                      </td>
                      <td>
                        <input
                          :value="line.quantity"
                          type="text"
                          inputmode="decimal"
                          class="num"
                          dir="ltr"
                          placeholder="1"
                          @input="onQuantityInput(line, $event)"
                          @blur="onQuantityBlur(line, $event)"
                        />
                      </td>
                      <td class="num" dir="ltr">
                        {{ formatMoney(inventory.find((i) => Number(i.id) === Number(line.inventory_item_id))?.average_cost ?? 0) }}
                      </td>
                      <td class="num text-strong" dir="ltr">{{ formatMoney(cogsLineCost(line)) }}</td>
                      <td>
                        <button
                          type="button"
                          class="btn-icon btn-icon-danger"
                          :disabled="cogsForm.lines.length <= 1"
                          :title="ar.cogsView.removeLine"
                          @click="removeCogsLine(idx)"
                        >
                          <Icon name="close" :size="16" />
                        </button>
                      </td>
                    </tr>
                  </tbody>
                  <tfoot>
                    <tr class="totals-row">
                      <td colspan="5" style="text-align: left">{{ ar.cogsView.totalCost }}</td>
                      <td colspan="2" class="num" dir="ltr">{{ formatMoney(cogsTotalCost) }}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
            <div class="form-actions">
              <button type="submit" class="btn btn-primary" :disabled="savingCogs || !inventory.length">
                <Icon name="check" :size="18" />
                <span>{{ savingCogs ? ar.messages.loading : ar.cogsView.addEntry }}</span>
              </button>
            </div>
          </form>

          <h4 class="sub-card-title padded-filters">{{ ar.cogsView.entriesTitle }}</h4>
          <DataTable
            :columns="cogsColumns"
            :rows="cogsEntries"
            row-key="id"
            :loading="loadingCogs"
            :totals="{ total_cost: sumBy(cogsEntries, 'total_cost') }"
            :empty-text="ar.cogsView.noEntries"
          >
            <template #cell-lines_summary="{ row }">{{ cogsLinesPreview(row) }}</template>
            <template #cell-actions="{ row }">
              <button type="button" class="btn btn-xs btn-danger-outline" @click="voidCogsTarget = row">
                <Icon name="ban" :size="14" />
                <span>{{ ar.buttons.void }}</span>
              </button>
            </template>
          </DataTable>
        </div>

        <div v-else class="summary-two-col">
          <div class="sub-card">
            <h4 class="sub-card-title">إجمالي المشتريات حسب الصنف</h4>
            <DataTable
              compact
              :columns="[
                { key: 'name', label: ar.fields.itemName },
                { key: 'quantity', label: ar.fields.quantity, type: 'number', maxDigits: 3 },
                { key: 'total', label: ar.fields.total, type: 'money', strong: true },
              ]"
              :rows="byItem"
              row-key="name"
              :totals="{ total: sumBy(byItem, 'total') }"
              empty-text="لا توجد أصناف ضمن هذه الفترة"
            />
          </div>
          <div class="sub-card">
            <h4 class="sub-card-title">إجمالي المشتريات حسب المورد</h4>
            <DataTable
              compact
              :columns="[
                { key: 'supplier', label: ar.fields.supplier },
                { key: 'count', label: ar.fields.count, type: 'int' },
                { key: 'total', label: ar.fields.total, type: 'money', strong: true },
              ]"
              :rows="bySupplier"
              row-key="supplier"
              :totals="{ total: sumBy(bySupplier, 'total') }"
              empty-text="لا توجد مشتريات ضمن هذه الفترة"
            />
          </div>
        </div>
      </div>
    </div>

    <Modal
      :open="Boolean(detailPurchase)"
      title="تفاصيل أصناف الفاتورة"
      size="lg"
      @close="detailPurchase = null"
    >
      <div v-if="detailPurchase" class="kv-stack" style="margin-bottom: 14px">
        <div class="kv-row">
          <span>{{ ar.fields.supplier }}</span>
          <strong>{{ detailPurchase.supplier || 'مورد غير محدد' }}</strong>
        </div>
        <div class="kv-row">
          <span>{{ ar.fields.date }} / {{ ar.fields.paymentMethod }}</span>
          <span>{{ detailPurchase.purchase_date }} — {{ ar.paymentMethods[detailPurchase.payment_method] }}</span>
        </div>
      </div>
      <DataTable
        v-if="detailPurchase"
        :columns="itemModalColumns"
        :rows="detailPurchase.items || []"
        :totals="{ line_total: sumBy(detailPurchase.items || [], 'line_total') }"
      />
      <template #footer>
        <button type="button" class="btn btn-primary" @click="detailPurchase = null">{{ ar.buttons.close }}</button>
      </template>
    </Modal>

    <ReasonModal
      :open="Boolean(voidTarget)"
      title="تأكيد إلغاء فاتورة المشتريات"
      message="سيتم عكس قيد المشتريات وخصم الأصناف من حركات المخزون وإلغاء ذمة المورد المرتبطة (إن لم يتم سدادها). هل أنت متأكد؟"
      :loading="voiding"
      @close="voidTarget = null"
      @confirm="confirmVoid"
    />

    <ReasonModal
      :open="Boolean(voidCogsTarget)"
      title="تأكيد إلغاء قيد الاستهلاك"
      message="سيتم عكس قيد تكلفة البضاعة المباعة وإرجاع الكميات المستهلكة إلى المخزون. هل أنت متأكد؟"
      :loading="voiding"
      @close="voidCogsTarget = null"
      @confirm="confirmVoidCogs"
    />
  </section>
</template>
