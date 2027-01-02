<script setup>
import { ref, computed, onMounted } from 'vue';
import { call, createFormIntent } from '../api/bridge.js';
import { ar } from '../i18n/ar.js';
import { agorotsToNisInput, ensureDateInRange, resolvePresetRange } from '../utils/format.js';
import { defaultEntryDate, isDateValidForEntry, isIdempotencyConflict, IDEMPOTENCY_ALREADY_SAVED_MESSAGE, notifyError, notifySuccess, positiveAmountAgorots, startDate } from '../stores/app.js';
import PageHeader from '../components/PageHeader.vue';
import StatCard from '../components/StatCard.vue';
import DataTable from '../components/DataTable.vue';
import DateFilters from '../components/DateFilters.vue';
import MoneyInput from '../components/MoneyInput.vue';
import ReasonModal from '../components/ReasonModal.vue';
import Icon from '../components/Icon.vue';

const fundingOptions = Object.entries(ar.fundingTypes).map(([value, label]) => ({ value, label }));
const isLoanType = (type) => type === 'family_loan' || type === 'other_loan';

const loadingList = ref(false);
const saving = ref(false);
const voiding = ref(false);
const editingId = ref(null);
const rows = ref([]);

const fundingIntent = createFormIntent();
const form = ref(emptyForm());
function emptyForm() {
  return {
    date: defaultEntryDate(),
    source_name: '',
    amount: '',
    funding_type: 'family_loan',
    notes: '',
  };
}

const derivedRepayable = computed(() => (isLoanType(form.value.funding_type) ? 1 : 0));
const derivedHint = computed(() => ar.fundingTypeHints[form.value.funding_type] || '');

const range = ref({ preset: 'month', ...resolvePresetRange('month') });
const repayableFilter = ref('');

const columns = [
  { key: 'funding_date', label: ar.fields.date, type: 'date', width: '125px' },
  { key: 'source_name', label: ar.fields.sourceName },
  { key: 'funding_type', label: ar.fields.fundingType },
  { key: 'repayable', label: ar.fields.classification },
  { key: 'amount', label: ar.fields.amountNis, type: 'money', strong: true },
  { key: 'notes', label: ar.fields.notes },
  { key: 'actions', label: ar.fields.actions, align: 'center', width: '175px' },
];

const summary = computed(() => ({
  total: rows.value.reduce((s, r) => s + Number(r.amount || 0), 0),
  repayable: rows.value.filter((r) => Number(r.repayable) === 1).reduce((s, r) => s + Number(r.amount || 0), 0),
  nonRepayable: rows.value.filter((r) => Number(r.repayable) === 0).reduce((s, r) => s + Number(r.amount || 0), 0),
}));

const tableTotals = computed(() => ({ amount: summary.value.total }));

async function loadRows() {
  loadingList.value = true;
  try {
    rows.value = await call('list_funding', {
      from: range.value.from,
      to: range.value.to,
      repayable: repayableFilter.value === '' ? null : Number(repayableFilter.value),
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
    date: row.funding_date,
    source_name: row.source_name || '',
    amount: agorotsToNisInput(row.amount),
    funding_type: row.funding_type,
    notes: row.notes || '',
  };
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function cancelEdit() {
  editingId.value = null;
  form.value = emptyForm();
  fundingIntent.rotate();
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
  if (!ar.fundingTypes[form.value.funding_type]) {
    notifyError('يرجى اختيار نوع تمويل صالح');
    return;
  }
  saving.value = true;
  try {
    const payload = {
      date: form.value.date,
      source_name: form.value.source_name.trim(),
      amount,
      funding_type: form.value.funding_type,
      repayable: derivedRepayable.value,
      notes: form.value.notes.trim(),
    };
    if (editingId.value) {
      await call('update_funding', { id: editingId.value, ...payload });
      notifySuccess(ar.messages.fundingUpdated);
    } else {
      await call('create_funding', fundingIntent.withKey(payload));
      notifySuccess(ar.messages.fundingSaved);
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
    await call('void_funding', { id: voidTarget.value.id, reason });
    notifySuccess(ar.messages.fundingVoided);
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
      :title="ar.nav[5].label"
      subtitle="تسجيل القروض ومساهمات رأس المال والدعم المالي بحسب طبيعتها المحاسبية الصحيحة"
      icon="funding"
      :loading="loadingList"
      @refresh="loadRows"
    />

    <div class="alert alert-info">
      <Icon name="info" :size="20" />
      <p>{{ ar.messages.loanLiabilityWarning }}</p>
    </div>

    <div class="stats-grid stats-grid-3">
      <StatCard title="إجمالي التمويل والدعم (الفترة المحددة)" :value="summary.total" icon="funding" tone="olive" />
      <StatCard title="قروض قابلة للرد (التزامات)" :value="summary.repayable" icon="liabilities" tone="danger" />
      <StatCard title="مساهمات ودعم غير قابل للرد" :value="summary.nonRepayable" icon="shield" tone="sage" />
    </div>

    <div class="card no-print">
      <div class="card-header">
        <h3 class="card-title">
          <span>{{ editingId ? 'تعديل عملية تمويل' : 'تسجيل تمويل أو دعم جديد' }}</span>
          <span v-if="editingId" class="badge badge-info">رقم {{ editingId }}</span>
        </h3>
        <button v-if="editingId" type="button" class="btn btn-sm btn-outline" @click="cancelEdit">
          {{ ar.buttons.cancel }}
        </button>
      </div>
      <form class="card-body" @submit.prevent="submitForm">
        <div class="form-grid form-grid-4">
          <div class="form-field">
            <label for="fnd-date">{{ ar.fields.date }} <span class="req">*</span></label>
            <input id="fnd-date" v-model="form.date" type="date" dir="ltr" :min="startDate" required />
          </div>
          <div class="form-field">
            <label for="fnd-source">{{ ar.fields.sourceName }} <span class="req">*</span></label>
            <input id="fnd-source" v-model="form.source_name" type="text" required :placeholder="ar.fields.sourceName" />
          </div>
          <div class="form-field">
            <label for="fnd-amount">{{ ar.fields.amountNis }} <span class="req">*</span></label>
            <MoneyInput id="fnd-amount" v-model="form.amount" required />
          </div>
          <div class="form-field">
            <label for="fnd-type">{{ ar.fields.fundingType }} <span class="req">*</span></label>
            <select id="fnd-type" v-model="form.funding_type">
              <option v-for="opt in fundingOptions" :key="opt.value" :value="opt.value">{{ opt.label }}</option>
            </select>
          </div>
          <div class="form-field">
            <label>{{ ar.fields.repayable }} (يُحدّد تلقائياً)</label>
            <div class="readonly-pill" :class="derivedRepayable === 1 ? 'pill-warning' : 'pill-success'">
              <span v-if="derivedRepayable === 1">قابل للرد — قرض / التزام مالي</span>
              <span v-else>غير قابل للرد</span>
            </div>
          </div>
          <div class="form-field span-3">
            <label for="fnd-notes">{{ ar.fields.notesOptional }}</label>
            <input id="fnd-notes" v-model="form.notes" type="text" />
          </div>
        </div>

        <div class="alert" :class="derivedRepayable === 1 ? 'alert-warning' : 'alert-info'">
          <Icon :name="derivedRepayable === 1 ? 'alert' : 'info'" :size="20" />
          <p>{{ derivedHint }}</p>
        </div>

        <div class="form-actions">
          <button type="submit" class="btn btn-primary" :disabled="saving">
            <Icon :name="editingId ? 'check' : 'plus'" :size="18" />
            <span>{{ saving ? ar.messages.loading : (editingId ? ar.buttons.saveChanges : ar.buttons.newFunding) }}</span>
          </button>
          <button v-if="editingId" type="button" class="btn btn-outline" @click="cancelEdit">
            {{ ar.buttons.cancel }}
          </button>
        </div>
      </form>
    </div>

    <div class="card">
      <div class="card-header card-header-wrap no-print">
        <h3 class="card-title">سجل التمويل والدعم</h3>
        <div class="filters-inline">
          <label class="inline-field">
            <span>{{ ar.fields.classification }}</span>
            <select v-model="repayableFilter" @change="loadRows">
              <option value="">{{ ar.fields.allTypes }}</option>
              <option value="1">قابل للرد (قروض)</option>
              <option value="0">غير قابل للرد</option>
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
          <template #cell-funding_type="{ row }">
            {{ ar.fundingTypes[row.funding_type] || '—' }}
          </template>
          <template #cell-repayable="{ row }">
            <span class="badge" :class="Number(row.repayable) === 1 ? 'badge-warning' : 'badge-success'">
              {{ Number(row.repayable) === 1 ? 'قابل للرد — التزام' : 'غير قابل للرد' }}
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

    <ReasonModal
      :open="Boolean(voidTarget)"
      title="تأكيد إلغاء عملية التمويل"
      :loading="voiding"
      @close="voidTarget = null"
      @confirm="confirmVoid"
    />
  </section>
</template>
