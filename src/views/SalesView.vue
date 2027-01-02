<script setup>
import { ref, computed, onMounted } from 'vue';
import { call, createFormIntent } from '../api/bridge.js';
import { ar } from '../i18n/ar.js';
import { formatDate, formatMoney, ensureDateInRange, resolvePresetRange, effectiveTodayIso, monthStartIso, yearStartIso } from '../utils/format.js';
import { defaultEntryDate, isDateValidForEntry, isIdempotencyConflict, IDEMPOTENCY_ALREADY_SAVED_MESSAGE, notifyError, notifySuccess, positiveAmountAgorots, startDate } from '../stores/app.js';
import { sumBy, countByMethod } from '../utils/aggregate.js';
import PageHeader from '../components/PageHeader.vue';
import StatCard from '../components/StatCard.vue';
import DataTable from '../components/DataTable.vue';
import DateFilters from '../components/DateFilters.vue';
import MoneyInput from '../components/MoneyInput.vue';
import ReasonModal from '../components/ReasonModal.vue';
import Icon from '../components/Icon.vue';

const loadingList = ref(false);
const saving = ref(false);
const voiding = ref(false);
const editingId = ref(null);
const rows = ref([]);
const summaries = ref({ daily: null, monthly: null, annual: null });

const saleIntent = createFormIntent();
const form = ref(emptyForm());
function emptyForm() {
  return { date: defaultEntryDate(), product_name: '', amount: '', payment_method: 'cash', notes: '' };
}

const range = ref({ preset: 'month', ...resolvePresetRange('month') });
const paymentFilter = ref('');

const formTitle = computed(() => (editingId.value ? 'تعديل عملية بيع' : 'تسجيل عملية بيع جديدة'));

const tableTotals = computed(() => ({
  amount: sumBy(rows.value, 'amount'),
}));

const columns = [
  { key: 'sale_date', label: ar.fields.date, type: 'date', width: '150px' },
  { key: 'product_name', label: ar.fields.productName, minWidth: '170px' },
  { key: 'amount', label: ar.fields.amountNis, type: 'money', strong: true },
  { key: 'payment_method', label: ar.fields.paymentMethod },
  { key: 'notes', label: ar.fields.notes, minWidth: '150px' },
  { key: 'actions', label: ar.fields.actions, align: 'center', width: '180px' },
];

async function loadRows() {
  loadingList.value = true;
  try {
    rows.value = await call('list_sales', {
      from: range.value.from,
      to: range.value.to,
      paymentMethod: paymentFilter.value || null,
    });
  } catch (err) {
    notifyError(err);
  } finally {
    loadingList.value = false;
  }
}

async function loadSummaries() {
  const today = effectiveTodayIso();
  try {
    const [daily, monthly, annual] = await Promise.all([
      call('sales_summary', { from: today, to: today }),
      call('sales_summary', { from: monthStartIso(today), to: today }),
      call('sales_summary', { from: yearStartIso(today), to: today }),
    ]);
    summaries.value = { daily, monthly, annual };
  } catch {
    // Fall back to summing today's listed rows only when summary command is unavailable.
    const allToday = await call('list_sales', { from: today, to: today }).catch(() => []);
    const toSummary = (list) => ({
      count: list.length,
      total: sumBy(list, 'amount'),
      cash_total: countByMethod(list, 'cash'),
      credit_total: countByMethod(list, 'credit'),
    });
    const allMonth = await call('list_sales', { from: monthStartIso(today), to: today }).catch(() => []);
    const allYear = await call('list_sales', { from: yearStartIso(today), to: today }).catch(() => []);
    summaries.value = { daily: toSummary(allToday), monthly: toSummary(allMonth), annual: toSummary(allYear) };
  }
}

async function refreshAll() {
  await Promise.all([loadRows(), loadSummaries()]);
}

function onRangeChange(next) {
  range.value = next;
  loadRows();
}

function startEdit(row) {
  editingId.value = row.id;
  form.value = {
    date: row.sale_date,
    product_name: row.product_name || '',
    amount: String(Number((row.amount / 100).toFixed(2))),
    payment_method: row.payment_method,
    notes: row.notes || '',
  };
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function cancelEdit() {
  editingId.value = null;
  form.value = emptyForm();
  saleIntent.rotate();
}

async function submitForm() {
  if (saving.value) return;
  if (!isDateValidForEntry(form.value.date)) {
    notifyError(ar.messages.dateBeforeStart);
    return;
  }
  const amountAgorots = positiveAmountAgorots(form.value.amount);
  if (!Number.isFinite(amountAgorots)) {
    notifyError(ar.messages.amountInvalid);
    return;
  }
  saving.value = true;
  try {
    const payload = {
      date: form.value.date,
      product_name: form.value.product_name.trim(),
      amount: amountAgorots,
      payment_method: form.value.payment_method,
      notes: form.value.notes.trim(),
    };
    if (editingId.value) {
      await call('update_sale', { id: editingId.value, ...payload });
      notifySuccess(ar.messages.saleUpdated);
    } else {
      await call('create_sale', saleIntent.withKey(payload));
      notifySuccess(ar.messages.saleSaved);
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
function askVoid(row) {
  voidTarget.value = row;
}

async function confirmVoid(reason) {
  if (!voidTarget.value) return;
  voiding.value = true;
  try {
    await call('void_sale', { id: voidTarget.value.id, reason });
    notifySuccess(ar.messages.saleVoided);
    if (editingId.value === voidTarget.value.id) cancelEdit();
    voidTarget.value = null;
    await refreshAll();
  } catch (err) {
    notifyError(err);
  } finally {
    voiding.value = false;
  }
}

onMounted(refreshAll);
</script>

<template>
  <section class="view-section">
    <PageHeader
      :title="ar.nav[1].label"
      subtitle="تسجيل المبيعات النقدية وبالآجل ومتابعة الإجماليات اليومية والشهرية والسنوية"
      icon="sales"
      :loading="loadingList"
      @refresh="refreshAll"
    />

    <div class="stats-grid stats-grid-3">
      <StatCard
        :title="`مبيعات اليوم (${formatDate(effectiveTodayIso())})`"
        :value="summaries.daily?.total"
        icon="sales"
        tone="olive"
        :subtitle="`نقدي: ${formatMoney(summaries.daily?.cash_total)} • بالآجل: ${formatMoney(summaries.daily?.credit_total)}`"
      />
      <StatCard
        title="إجمالي مبيعات الشهر الحالي"
        :value="summaries.monthly?.total"
        icon="calendar"
        :subtitle="`نقدي: ${formatMoney(summaries.monthly?.cash_total)} • بالآجل: ${formatMoney(summaries.monthly?.credit_total)}`"
      />
      <StatCard
        title="إجمالي مبيعات السنة الحالية"
        :value="summaries.annual?.total"
        icon="reports"
        :subtitle="`نقدي: ${formatMoney(summaries.annual?.cash_total)} • بالآجل: ${formatMoney(summaries.annual?.credit_total)}`"
      />
    </div>

    <div class="card no-print">
      <div class="card-header">
        <h3 class="card-title">
          <span>{{ formTitle }}</span>
          <span v-if="editingId" class="badge badge-info">رقم {{ editingId }}</span>
        </h3>
        <button v-if="editingId" type="button" class="btn btn-sm btn-outline" @click="cancelEdit">
          {{ ar.buttons.cancel }}
        </button>
      </div>
      <form class="card-body" @submit.prevent="submitForm">
        <div class="form-grid form-grid-4">
          <div class="form-field">
            <label for="sale-date">{{ ar.fields.date }} <span class="req">*</span></label>
            <input id="sale-date" v-model="form.date" type="date" dir="ltr" :min="startDate" required />
          </div>
          <div class="form-field">
            <label for="sale-product">{{ ar.fields.productNameOptional }}</label>
            <input id="sale-product" v-model="form.product_name" type="text" maxlength="200" :placeholder="ar.fields.productNameOptional" />
          </div>
          <div class="form-field">
            <label for="sale-amount">{{ ar.fields.amountNis }} <span class="req">*</span></label>
            <MoneyInput id="sale-amount" v-model="form.amount" required />
          </div>
          <div class="form-field">
            <label for="sale-method">{{ ar.fields.paymentMethod }} <span class="req">*</span></label>
            <select id="sale-method" v-model="form.payment_method">
              <option value="cash">{{ ar.paymentMethods.cash }}</option>
              <option value="credit">{{ ar.paymentMethods.credit }}</option>
            </select>
          </div>
          <div class="form-field">
            <label for="sale-notes">{{ ar.fields.notesOptional }}</label>
            <input id="sale-notes" v-model="form.notes" type="text" :placeholder="ar.fields.notesOptional" />
          </div>
        </div>
        <p class="form-hint">
          {{ form.payment_method === 'cash'
            ? 'البيع النقدي يزيد رصيد الصندوق ويُسجّل كإيراد مبيعات.'
            : 'البيع بالآجل يزيد ذمم العملاء المدينة ولا يزيد رصيد الصندوق.' }}
        </p>
        <div class="form-actions">
          <button type="submit" class="btn btn-primary" :disabled="saving">
            <Icon :name="editingId ? 'check' : 'plus'" :size="18" />
            <span>{{ saving ? ar.messages.loading : (editingId ? ar.buttons.saveChanges : ar.buttons.newSale) }}</span>
          </button>
          <button v-if="editingId" type="button" class="btn btn-outline" @click="cancelEdit">
            {{ ar.buttons.cancel }}
          </button>
        </div>
      </form>
    </div>

    <div class="card sales-table-card">
      <div class="card-header card-header-wrap no-print">
        <h3 class="card-title">سجل المبيعات</h3>
        <div class="filters-inline">
          <label class="inline-field">
            <span>{{ ar.fields.paymentMethod }}</span>
            <select v-model="paymentFilter" @change="loadRows">
              <option value="">{{ ar.fields.allPaymentMethods }}</option>
              <option value="cash">{{ ar.paymentMethods.cash }}</option>
              <option value="credit">{{ ar.paymentMethods.credit }}</option>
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
          :rows="rows"
          :loading="loadingList"
          :totals="tableTotals"
          :empty-text="ar.messages.emptyFiltered"
        >
          <template #cell-product_name="{ row }">
            <span v-if="row.product_name" class="sale-product-chip" :title="row.product_name">
              <Icon name="purchases" :size="14" />
              <span>{{ row.product_name }}</span>
            </span>
            <span v-else class="sale-product-empty">{{ ar.messages.noProductName }}</span>
          </template>
          <template #cell-payment_method="{ row }">
            <span class="badge" :class="row.payment_method === 'cash' ? 'badge-success' : 'badge-warning'">
              {{ ar.paymentMethods[row.payment_method] || '-' }}
            </span>
          </template>
          <template #cell-notes="{ row }">
            <span v-if="row.notes" class="sale-notes" :title="row.notes">{{ row.notes }}</span>
            <span v-else class="cell-empty">—</span>
          </template>
          <template #cell-actions="{ row }">
            <div class="row-actions no-print">
              <button type="button" class="btn btn-xs btn-outline" @click="startEdit(row)">
                <Icon name="edit" :size="14" />
                <span>{{ ar.buttons.edit }}</span>
              </button>
              <button type="button" class="btn btn-xs btn-danger-outline" @click="askVoid(row)">
                <Icon name="ban" :size="14" />
                <span>{{ ar.buttons.void }}</span>
              </button>
            </div>
          </template>
        </DataTable>
      </div>
    </div>

    <ReasonModal
      :open="Boolean(voidTarget)"
      title="تأكيد إلغاء عملية البيع"
      :loading="voiding"
      @close="voidTarget = null"
      @confirm="confirmVoid"
    />
  </section>
</template>
