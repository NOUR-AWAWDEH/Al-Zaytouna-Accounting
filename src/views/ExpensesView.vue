<script setup>
import { ref, computed, onMounted } from 'vue';
import { call, createFormIntent } from '../api/bridge.js';
import { ar } from '../i18n/ar.js';
import { agorotsToNisInput, formatMoney, ensureDateInRange, resolvePresetRange } from '../utils/format.js';
import { defaultEntryDate, isDateValidForEntry, isIdempotencyConflict, IDEMPOTENCY_ALREADY_SAVED_MESSAGE, notifyError, notifySuccess, positiveAmountAgorots, startDate } from '../stores/app.js';
import { countByMethod, groupExpensesByCategory, sumBy } from '../utils/aggregate.js';
import PageHeader from '../components/PageHeader.vue';
import StatCard from '../components/StatCard.vue';
import DataTable from '../components/DataTable.vue';
import DateFilters from '../components/DateFilters.vue';
import MoneyInput from '../components/MoneyInput.vue';
import ReasonModal from '../components/ReasonModal.vue';
import Icon from '../components/Icon.vue';

const categoryOptions = Object.entries(ar.expenseCategories).map(([value, label]) => ({ value, label }));

const loadingList = ref(false);
const saving = ref(false);
const voiding = ref(false);
const editingId = ref(null);
const rows = ref([]);

const expenseIntent = createFormIntent();
const form = ref(emptyForm());
function emptyForm() {
  return {
    date: defaultEntryDate(),
    category: 'electricity',
    amount: '',
    payment_method: 'cash',
    description: '',
    notes: '',
  };
}

const range = ref({ preset: 'month', ...resolvePresetRange('month') });
const categoryFilter = ref('');

const columns = [
  { key: 'expense_date', label: ar.fields.date, type: 'date', width: '130px' },
  { key: 'category', label: ar.fields.category, width: '130px' },
  { key: 'description', label: ar.fields.description },
  { key: 'amount', label: ar.fields.amountNis, type: 'money', strong: true },
  { key: 'payment_method', label: ar.fields.paymentMethod, width: '110px' },
  { key: 'notes', label: ar.fields.notes },
  { key: 'actions', label: ar.fields.actions, align: 'center', width: '175px' },
];

const summary = computed(() => ({
  total: sumBy(rows.value, 'amount'),
  cash: countByMethod(rows.value, 'cash'),
  credit: countByMethod(rows.value, 'credit'),
}));

const tableTotals = computed(() => ({ amount: summary.value.total }));
const categoryBreakdown = computed(() => groupExpensesByCategory(rows.value, ar.expenseCategories));

async function loadRows() {
  loadingList.value = true;
  try {
    rows.value = await call('list_expenses', {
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

function onRangeChange(next) {
  range.value = next;
  loadRows();
}

function startEdit(row) {
  editingId.value = row.id;
  form.value = {
    date: row.expense_date,
    category: row.category,
    amount: agorotsToNisInput(row.amount),
    payment_method: row.payment_method,
    description: row.description || '',
    notes: row.notes || '',
  };
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function cancelEdit() {
  editingId.value = null;
  form.value = emptyForm();
  expenseIntent.rotate();
}

async function submitForm() {
  if (saving.value) return;
  if (!isDateValidForEntry(form.value.date)) {
    notifyError(ar.messages.dateBeforeStart);
    return;
  }
  const amount = positiveAmountAgorots(form.value.amount);
  if (!Number.isFinite(amount)) {
    notifyError(ar.messages.amountInvalid);
    return;
  }
  if (!ar.expenseCategories[form.value.category]) {
    notifyError('يرجى اختيار تصنيف مصروف صالح');
    return;
  }
  saving.value = true;
  try {
    const payload = {
      date: form.value.date,
      category: form.value.category,
      amount,
      payment_method: form.value.payment_method,
      description: form.value.description.trim(),
      notes: form.value.notes.trim(),
    };
    if (editingId.value) {
      await call('update_expense', { id: editingId.value, ...payload });
      notifySuccess(ar.messages.expenseUpdated);
    } else {
      await call('create_expense', expenseIntent.withKey(payload));
      notifySuccess(ar.messages.expenseSaved);
    }
    const savedDate = form.value.date;
    cancelEdit();
    range.value = ensureDateInRange(range.value, savedDate);
    await loadRows();
  } catch (err) {
    if (isIdempotencyConflict(err)) {
      notifySuccess(IDEMPOTENCY_ALREADY_SAVED_MESSAGE);
      cancelEdit();
      await loadRows();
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
    await call('void_expense', { id: voidTarget.value.id, reason });
    notifySuccess(ar.messages.expenseVoided);
    if (editingId.value === voidTarget.value.id) cancelEdit();
    voidTarget.value = null;
    await loadRows();
  } catch (err) {
    notifyError(err);
  } finally {
    voiding.value = false;
  }
}

onMounted(loadRows);
</script>

<template>
  <section class="view-section">
    <PageHeader
      :title="ar.nav[4].label"
      subtitle="تسجيل المصروفات التشغيلية ومتابعتها بشكل مستقل عن مشتريات المخزون"
      icon="expenses"
      :loading="loadingList"
      @refresh="loadRows"
    />

    <div class="stats-grid stats-grid-4">
      <StatCard title="إجمالي مصروفات الفترة المحددة" :value="summary.total" icon="expenses" tone="warning" />
      <StatCard title="المصروفات النقدية" :value="summary.cash" icon="cash" />
      <StatCard title="المصروفات بالآجل (التزامات)" :value="summary.credit" icon="liabilities" tone="info" />
      <StatCard title="عدد عمليات المصروفات" :value="rows.length" type="number" icon="reports" />
    </div>

    <div class="card no-print">
      <div class="card-header">
        <h3 class="card-title">
          <span>{{ editingId ? 'تعديل مصروف' : 'تسجيل مصروف جديد' }}</span>
          <span v-if="editingId" class="badge badge-info">رقم {{ editingId }}</span>
        </h3>
        <button v-if="editingId" type="button" class="btn btn-sm btn-outline" @click="cancelEdit">
          {{ ar.buttons.cancel }}
        </button>
      </div>
      <form class="card-body" @submit.prevent="submitForm">
        <div class="form-grid form-grid-3">
          <div class="form-field">
            <label for="exp-date">{{ ar.fields.date }} <span class="req">*</span></label>
            <input id="exp-date" v-model="form.date" type="date" dir="ltr" :min="startDate" required />
          </div>
          <div class="form-field">
            <label for="exp-category">{{ ar.fields.category }} <span class="req">*</span></label>
            <select id="exp-category" v-model="form.category">
              <option v-for="opt in categoryOptions" :key="opt.value" :value="opt.value">{{ opt.label }}</option>
            </select>
          </div>
          <div class="form-field">
            <label for="exp-amount">{{ ar.fields.amountNis }} <span class="req">*</span></label>
            <MoneyInput id="exp-amount" v-model="form.amount" required />
          </div>
          <div class="form-field">
            <label for="exp-method">{{ ar.fields.paymentMethod }} <span class="req">*</span></label>
            <select id="exp-method" v-model="form.payment_method">
              <option value="cash">{{ ar.paymentMethods.cash }}</option>
              <option value="credit">{{ ar.paymentMethods.credit }}</option>
            </select>
          </div>
          <div class="form-field">
            <label for="exp-desc">{{ ar.fields.description }}</label>
            <input id="exp-desc" v-model="form.description" type="text" />
          </div>
          <div class="form-field">
            <label for="exp-notes">{{ ar.fields.notesOptional }}</label>
            <input id="exp-notes" v-model="form.notes" type="text" />
          </div>
        </div>
        <p class="form-hint">
          {{ form.payment_method === 'cash'
            ? 'المصروف النقدي يخصم من رصيد الصندوق ويُسجّل في حساب المصروف المختار.'
            : ar.messages.expenseCreditHint }}
        </p>
        <div class="form-actions">
          <button type="submit" class="btn btn-primary" :disabled="saving">
            <Icon :name="editingId ? 'check' : 'plus'" :size="18" />
            <span>{{ saving ? ar.messages.loading : (editingId ? ar.buttons.saveChanges : ar.buttons.newExpense) }}</span>
          </button>
          <button v-if="editingId" type="button" class="btn btn-outline" @click="cancelEdit">
            {{ ar.buttons.cancel }}
          </button>
        </div>
      </form>
    </div>

    <div class="card">
      <div class="card-header card-header-wrap no-print">
        <h3 class="card-title">سجل المصروفات</h3>
        <div class="filters-inline">
          <label class="inline-field">
            <span>{{ ar.fields.category }}</span>
            <select v-model="categoryFilter" @change="loadRows">
              <option value="">{{ ar.fields.allCategories }}</option>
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
          :rows="rows"
          :loading="loadingList"
          :totals="tableTotals"
          :empty-text="ar.messages.emptyFiltered"
        >
          <template #cell-category="{ row }">
            {{ ar.expenseCategories[row.category] || '—' }}
          </template>
          <template #cell-payment_method="{ row }">
            <span class="badge" :class="row.payment_method === 'cash' ? 'badge-success' : 'badge-warning'">
              {{ ar.paymentMethods[row.payment_method] || '—' }}
            </span>
          </template>
          <template #cell-actions="{ row }">
            <div class="row-actions no-print">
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
    </div>

    <div v-if="categoryBreakdown.length" class="card no-print">
      <div class="card-header">
        <h3 class="card-title">توزيع المصروفات حسب التصنيف (ضمن الفترة المحددة)</h3>
      </div>
      <div class="card-body card-body-flush">
        <DataTable
          compact
          :columns="[
            { key: 'label', label: ar.fields.category },
            { key: 'count', label: ar.fields.count, type: 'int' },
            { key: 'total', label: ar.fields.total, type: 'money', strong: true },
          ]"
          :rows="categoryBreakdown"
          row-key="category"
          :totals="{ total: summary.total }"
        />
      </div>
    </div>

    <ReasonModal
      :open="Boolean(voidTarget)"
      title="تأكيد إلغاء المصروف"
      :loading="voiding"
      @close="voidTarget = null"
      @confirm="confirmVoid"
    />
  </section>
</template>
