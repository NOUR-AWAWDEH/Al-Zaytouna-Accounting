<script setup>
import { ref, computed, onMounted } from 'vue';
import { call, createFormIntent } from '../api/bridge.js';
import { ar } from '../i18n/ar.js';
import { agorotsToNisInput, ensureDateInRange, formatDate, formatMoney, resolvePresetRange } from '../utils/format.js';
import { printStatementOnly } from '../utils/print.js';
import { defaultEntryDate, isDateValidForEntry, isIdempotencyConflict, IDEMPOTENCY_ALREADY_SAVED_MESSAGE, notifyError, notifySuccess, positiveAmountAgorots, startDate } from '../stores/app.js';
import PageHeader from '../components/PageHeader.vue';
import StatCard from '../components/StatCard.vue';
import DataTable from '../components/DataTable.vue';
import DateFilters from '../components/DateFilters.vue';
import MoneyInput from '../components/MoneyInput.vue';
import ReasonModal from '../components/ReasonModal.vue';
import Modal from '../components/Modal.vue';
import Icon from '../components/Icon.vue';

const debtTypeOptions = Object.entries(ar.debtTypes).map(([value, label]) => ({ value, label }));

const activeTab = ref('debts');
const loadingList = ref(false);
const saving = ref(false);
const paying = ref(false);
const voiding = ref(false);
const editingId = ref(null);

const liabilities = ref([]);
const allLiabilities = ref([]);
const allPayments = ref([]);
const accounts = ref([]);

const range = ref({ preset: 'year', ...resolvePresetRange('year') });
const useDateFilter = ref(false);
const creditorFilter = ref('');
const debtTypeFilter = ref('');
const outstandingOnly = ref(true);

const liabilityIntent = createFormIntent();
const form = ref(emptyForm());
function emptyForm() {
  const defaults = ar.debtTypeDefaults.supplier;
  return {
    date: defaultEntryDate(),
    creditor_name: '',
    debt_type: 'supplier',
    original_amount: '',
    account_code: defaults.account_code,
    debit_account_code: defaults.debit_account_code,
    due_date: '',
    notes: '',
  };
}

const liabilityAccountOptions = computed(() =>
  accounts.value.filter((a) => a.type === 'liability' && a.is_active !== 0),
);

const summaryCards = computed(() => {
  let original = 0;
  let paid = 0;
  let remaining = 0;
  for (const l of allLiabilities.value) {
    original += Number(l.original_amount || 0);
    paid += Number(l.amount_paid || 0);
    remaining += Number(l.remaining_balance || 0);
  }
  return { original, paid, remaining };
});

const creditorsList = computed(() => {
  const set = new Set(allLiabilities.value.map((l) => l.creditor_name).filter(Boolean));
  return Array.from(set).sort();
});

const columns = [
  { key: 'debt_date', label: ar.fields.debtDate, type: 'date', width: '110px' },
  { key: 'creditor_name', label: ar.fields.creditor },
  { key: 'debt_type', label: ar.fields.debtType },
  { key: 'original_amount', label: ar.fields.originalAmount, type: 'money' },
  { key: 'amount_paid', label: ar.fields.amountPaid, type: 'money' },
  { key: 'remaining_balance', label: ar.fields.remainingBalance, type: 'money', strong: true },
  { key: 'due_date', label: ar.fields.dueDate, type: 'date', width: '110px' },
  { key: 'source_type', label: ar.fields.source, width: '115px' },
  { key: 'notes', label: ar.fields.notes },
  { key: 'actions', label: ar.fields.actions, align: 'center', width: '280px' },
];

const paymentColumns = [
  { key: 'payment_date', label: ar.fields.paymentDate, type: 'date', width: '120px' },
  { key: 'creditor_name', label: ar.fields.creditor },
  { key: 'amount', label: ar.fields.amountNis, type: 'money', strong: true },
  { key: 'payment_method', label: ar.fields.paymentMethod },
  { key: 'notes', label: ar.fields.notes },
  { key: 'actions', label: ar.fields.actions, align: 'center', width: '130px' },
];

function onDebtTypeChange() {
  const defaults = ar.debtTypeDefaults[form.value.debt_type] || ar.debtTypeDefaults.other;
  form.value.account_code = defaults.account_code;
  form.value.debit_account_code = defaults.debit_account_code;
}

async function loadAll() {
  loadingList.value = true;
  try {
    const listPayload = {
      creditor: creditorFilter.value.trim() || null,
      debtType: debtTypeFilter.value || null,
      outstandingOnly: outstandingOnly.value,
    };
    if (useDateFilter.value) {
      listPayload.from = range.value.from;
      listPayload.to = range.value.to;
    }

    const [filtered, all, payments, accs] = await Promise.all([
      call('list_liabilities', listPayload),
      call('list_liabilities', {}),
      call('list_liability_payments', {}),
      accounts.value.length ? Promise.resolve(accounts.value) : call('get_accounts', {}),
    ]);
    liabilities.value = filtered;
    allLiabilities.value = all;
    allPayments.value = payments;
    accounts.value = accs;
  } catch (err) {
    notifyError(err);
  } finally {
    loadingList.value = false;
  }
}

function onRangeChange(next) {
  range.value = next;
  loadAll();
}

function canModify(row) {
  return row.source_type === 'manual' && Number(row.amount_paid || 0) === 0;
}

function modifyBlockReason(row) {
  if (row.source_type !== 'manual') return ar.messages.linkedLiabilityEditHint;
  if (Number(row.amount_paid || 0) > 0) return ar.messages.paidLiabilityEditHint;
  return '';
}

function startEdit(row) {
  if (!canModify(row)) return;
  editingId.value = row.id;
  form.value = {
    date: row.debt_date,
    creditor_name: row.creditor_name || '',
    debt_type: row.debt_type,
    original_amount: agorotsToNisInput(row.original_amount),
    account_code: row.account_code,
    debit_account_code: row.debit_account_code,
    due_date: row.due_date || '',
    notes: row.notes || '',
  };
  activeTab.value = 'debts';
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function cancelEdit() {
  editingId.value = null;
  form.value = emptyForm();
  liabilityIntent.rotate();
}

async function submitForm() {
  if (saving.value) return;
  if (!isDateValidForEntry(form.value.date)) {
    notifyError(ar.messages.dateBeforeStart);
    return;
  }
  const originalAmount = positiveAmountAgorots(form.value.original_amount);
  if (!Number.isFinite(originalAmount)) {
    notifyError(ar.messages.amountInvalid);
    return;
  }
  saving.value = true;
  try {
    const payload = {
      date: form.value.date,
      creditor_name: form.value.creditor_name.trim(),
      debt_type: form.value.debt_type,
      original_amount: originalAmount,
      account_code: form.value.account_code,
      debit_account_code: form.value.debit_account_code,
      due_date: form.value.due_date || null,
      notes: form.value.notes.trim(),
    };
    if (editingId.value) {
      await call('update_liability', { id: editingId.value, ...payload });
      notifySuccess(ar.messages.liabilityUpdated);
    } else {
      await call('create_liability', liabilityIntent.withKey(payload));
      notifySuccess(ar.messages.liabilitySaved);
    }
    const savedDate = form.value.date;
    cancelEdit();
    if (useDateFilter.value) range.value = ensureDateInRange(range.value, savedDate);
    await loadAll();
  } catch (err) {
    if (isIdempotencyConflict(err)) {
      notifySuccess(IDEMPOTENCY_ALREADY_SAVED_MESSAGE);
      cancelEdit();
      await loadAll();
    } else {
      notifyError(err);
    }
  } finally {
    saving.value = false;
  }
}

// ---- Void liability ----
const voidTarget = ref(null);
async function confirmVoidLiability(reason) {
  if (!voidTarget.value) return;
  voiding.value = true;
  try {
    await call('void_liability', { id: voidTarget.value.id, reason });
    notifySuccess(ar.messages.liabilityVoided);
    if (editingId.value === voidTarget.value.id) cancelEdit();
    voidTarget.value = null;
    await loadAll();
  } catch (err) {
    notifyError(err);
  } finally {
    voiding.value = false;
  }
}

// ---- Record payment ----
const paymentTarget = ref(null);
const payForm = ref({ date: defaultEntryDate(), amount: '', payment_method: 'cash', notes: '' });
const paymentIntent = createFormIntent();

function openPaymentModal(row) {
  paymentIntent.rotate();
  paymentTarget.value = row;
  payForm.value = {
    date: defaultEntryDate(),
    amount: agorotsToNisInput(row.remaining_balance),
    payment_method: 'cash',
    notes: '',
  };
}

async function submitPayment() {
  if (!paymentTarget.value || paying.value) return;
  if (!isDateValidForEntry(payForm.value.date)) {
    notifyError(ar.messages.dateBeforeStart);
    return;
  }
  const amount = positiveAmountAgorots(payForm.value.amount);
  if (!Number.isFinite(amount)) {
    notifyError(ar.messages.amountInvalid);
    return;
  }
  if (amount > Number(paymentTarget.value.remaining_balance)) {
    notifyError(ar.messages.paymentExceedsRemaining);
    return;
  }
  paying.value = true;
  try {
    await call('record_liability_payment', paymentIntent.withKey({
      liability_id: paymentTarget.value.id,
      date: payForm.value.date,
      amount,
      payment_method: payForm.value.payment_method,
      notes: payForm.value.notes.trim(),
    }));
    notifySuccess(ar.messages.paymentSaved);
    paymentTarget.value = null;
    paymentIntent.rotate();
    await loadAll();
    if (paymentsModalLiab.value) {
      paymentsModalLiab.value = allLiabilities.value.find((l) => l.id === paymentsModalLiab.value.id) || null;
      if (paymentsModalLiab.value) await loadModalPayments(paymentsModalLiab.value.id);
    }
  } catch (err) {
    if (isIdempotencyConflict(err)) {
      notifySuccess(IDEMPOTENCY_ALREADY_SAVED_MESSAGE);
      paymentTarget.value = null;
      paymentIntent.rotate();
      await loadAll();
    } else {
      notifyError(err);
    }
  } finally {
    paying.value = false;
  }
}

// ---- Payment history (per liability & global) ----
const paymentsModalLiab = ref(null);
const modalPayments = ref([]);
const loadingModalPayments = ref(false);

async function loadModalPayments(liabilityId) {
  loadingModalPayments.value = true;
  try {
    modalPayments.value = await call('list_liability_payments', { liability_id: liabilityId });
  } catch (err) {
    notifyError(err);
  } finally {
    loadingModalPayments.value = false;
  }
}

function openPaymentsModal(row) {
  paymentsModalLiab.value = row;
  loadModalPayments(row.id);
}

// ---- Void payment ----
const voidPaymentTarget = ref(null);
async function confirmVoidPayment(reason) {
  if (!voidPaymentTarget.value) return;
  voiding.value = true;
  try {
    await call('void_liability_payment', { id: voidPaymentTarget.value.id, reason });
    notifySuccess(ar.messages.paymentVoided);
    voidPaymentTarget.value = null;
    await loadAll();
    if (paymentsModalLiab.value) {
      paymentsModalLiab.value = allLiabilities.value.find((l) => l.id === paymentsModalLiab.value.id) || null;
      if (paymentsModalLiab.value) await loadModalPayments(paymentsModalLiab.value.id);
    }
  } catch (err) {
    notifyError(err);
  } finally {
    voiding.value = false;
  }
}

// ---- Creditor statement ----
const statementData = ref(null);
const loadingStatement = ref(false);
const statementError = ref('');

async function openStatement(creditorName) {
  if (!creditorName) return;
  statementError.value = '';
  statementData.value = { creditor_name: creditorName, liabilities: [], payments: [], total_debt: 0, total_paid: 0, remaining_balance: 0 };
  loadingStatement.value = true;
  try {
    statementData.value = await call('creditor_statement', { creditor_name: creditorName });
  } catch (err) {
    statementData.value = null;
    statementError.value = err.message;
    notifyError(err);
  } finally {
    loadingStatement.value = false;
  }
}

const selectedStatementCreditor = ref('');

function onStatementCreditorSelect() {
  if (selectedStatementCreditor.value) openStatement(selectedStatementCreditor.value);
}

const statementLiabCols = [
  { key: 'debt_date', label: ar.fields.debtDate, type: 'date' },
  { key: 'debt_type', label: ar.fields.debtType },
  { key: 'original_amount', label: ar.fields.originalAmount, type: 'money' },
  { key: 'remaining_balance', label: ar.fields.remainingBalance, type: 'money', strong: true },
  { key: 'due_date', label: ar.fields.dueDate, type: 'date' },
];

const statementPayCols = [
  { key: 'payment_date', label: ar.fields.paymentDate, type: 'date' },
  { key: 'amount', label: ar.fields.amountNis, type: 'money', strong: true },
  { key: 'payment_method', label: ar.fields.paymentMethod },
  { key: 'notes', label: ar.fields.notes },
];

const modalPaymentColumns = [
  { key: 'payment_date', label: ar.fields.paymentDate, type: 'date', width: '120px' },
  { key: 'amount', label: ar.fields.amountNis, type: 'money', strong: true },
  { key: 'payment_method', label: ar.fields.paymentMethod, width: '150px' },
  { key: 'notes', label: ar.fields.notes },
  { key: 'actions', label: ar.fields.actions, align: 'center', width: '120px' },
];

function printPage() {
  printStatementOnly();
}

function closeStatementModal() {
  statementData.value = null;
  statementError.value = '';
  selectedStatementCreditor.value = '';
}

onMounted(loadAll);
</script>

<template>
  <section class="view-section">
    <PageHeader
      :title="ar.nav[7].label"
      subtitle="إدارة الالتزامات والديون والسداد وكشوف حساب الدائنين"
      icon="liabilities"
      :loading="loadingList"
      @refresh="loadAll"
    />

    <div class="stats-grid stats-grid-4">
      <StatCard title="إجمالي الديون الأصلية (القائمة)" :value="summaryCards.original" icon="liabilities" />
      <StatCard title="إجمالي المسدّد" :value="summaryCards.paid" tone="sage" icon="check" />
      <StatCard title="إجمالي الأرصدة المتبقية" :value="summaryCards.remaining" tone="danger" icon="liabilities" />
      <StatCard title="عدد الالتزامات المسجّلة" :value="allLiabilities.length" type="number" icon="reports" />
    </div>

    <div class="card no-print">
      <div class="card-header">
        <h3 class="card-title">
          <span>{{ editingId ? 'تعديل التزام' : 'تسجيل التزام جديد' }}</span>
          <span v-if="editingId" class="badge badge-info">رقم {{ editingId }}</span>
        </h3>
        <button v-if="editingId" type="button" class="btn btn-sm btn-outline" @click="cancelEdit">
          {{ ar.buttons.cancel }}
        </button>
      </div>
      <form class="card-body" @submit.prevent="submitForm">
        <div class="form-grid form-grid-3">
          <div class="form-field">
            <label for="liab-date">{{ ar.fields.debtDate }} <span class="req">*</span></label>
            <input id="liab-date" v-model="form.date" type="date" dir="ltr" :min="startDate" required />
          </div>
          <div class="form-field">
            <label for="liab-creditor">{{ ar.fields.creditorName }}</label>
            <input id="liab-creditor" v-model="form.creditor_name" type="text" :placeholder="ar.fields.creditorName" />
          </div>
          <div class="form-field">
            <label for="liab-type">{{ ar.fields.debtType }} <span class="req">*</span></label>
            <select id="liab-type" v-model="form.debt_type" @change="onDebtTypeChange">
              <option v-for="opt in debtTypeOptions" :key="opt.value" :value="opt.value">{{ opt.label }}</option>
            </select>
          </div>
          <div class="form-field">
            <label for="liab-amount">{{ ar.fields.originalAmount }} (شيكل) <span class="req">*</span></label>
            <MoneyInput id="liab-amount" v-model="form.original_amount" required />
          </div>
          <div class="form-field">
            <label for="liab-due">{{ ar.fields.dueDate }} (اختياري)</label>
            <input id="liab-due" v-model="form.due_date" type="date" dir="ltr" :min="startDate" />
          </div>
          <div class="form-field">
            <label for="liab-notes">{{ ar.fields.notesOptional }}</label>
            <input id="liab-notes" v-model="form.notes" type="text" />
          </div>
        </div>

        <details class="advanced-details">
          <summary>الحسابات المحاسبية المرتبطة (تُحدّد تلقائياً حسب نوع الالتزام)</summary>
          <div class="form-grid form-grid-2" style="margin-top: 10px">
            <div class="form-field">
              <label>حساب الالتزام (دائن)</label>
              <select v-model="form.account_code">
                <option v-for="acc in liabilityAccountOptions" :key="acc.code" :value="acc.code">
                  {{ acc.code }} — {{ acc.name_ar }}
                </option>
              </select>
            </div>
            <div class="form-field">
              <label>الحساب المقابل (مدين — أصل / مصروف / نقدية)</label>
              <select v-model="form.debit_account_code">
                <option v-for="acc in accounts" :key="acc.code" :value="acc.code">
                  {{ acc.code }} — {{ acc.name_ar }}
                </option>
              </select>
            </div>
          </div>
        </details>

        <p class="form-hint">
          ملاحظة: الديون الناتجة عن مشتريات بالآجل أو مصروفات بالآجل أو تمويل قابل للرد تُسجّل تلقائياً من شاشاتها وتظهر هنا تلقائياً.
        </p>
        <div class="form-actions">
          <button type="submit" class="btn btn-primary" :disabled="saving">
            <Icon :name="editingId ? 'check' : 'plus'" :size="18" />
            <span>{{ saving ? ar.messages.loading : (editingId ? ar.buttons.saveChanges : ar.buttons.newLiability) }}</span>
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
          <button type="button" class="tab-btn" :class="{ active: activeTab === 'debts' }" @click="activeTab = 'debts'">
            الالتزامات والأرصدة
          </button>
          <button type="button" class="tab-btn" :class="{ active: activeTab === 'payments' }" @click="activeTab = 'payments'">
            سجل المدفوعات ({{ allPayments.length }})
          </button>
        </div>
        <div class="filters-inline" v-if="activeTab === 'debts'">
          <label class="inline-field">
            <span>كشف حساب دائن:</span>
            <select v-model="selectedStatementCreditor" @change="onStatementCreditorSelect">
              <option value="">اختر الدائن...</option>
              <option v-for="name in creditorsList" :key="name" :value="name">{{ name }}</option>
            </select>
          </label>
        </div>
      </div>

      <div class="card-body card-body-flush">
        <template v-if="activeTab === 'debts'">
          <div class="padded-filters no-print">
            <div class="filters-inline filters-wrap">
              <label class="inline-field">
                <span>{{ ar.fields.creditor }}</span>
                <input v-model="creditorFilter" type="text" placeholder="بحث باسم الدائن..." @change="loadAll" />
              </label>
              <label class="inline-field">
                <span>{{ ar.fields.debtType }}</span>
                <select v-model="debtTypeFilter" @change="loadAll">
                  <option value="">{{ ar.fields.allTypes }}</option>
                  <option v-for="opt in debtTypeOptions" :key="opt.value" :value="opt.value">{{ opt.label }}</option>
                </select>
              </label>
              <label class="checkbox-inline">
                <input v-model="outstandingOnly" type="checkbox" @change="loadAll" />
                <span>المتبقي عليه رصيد فقط</span>
              </label>
              <label class="checkbox-inline">
                <input v-model="useDateFilter" type="checkbox" @change="loadAll" />
                <span>تقييد بتاريخ الدين</span>
              </label>
              <button type="button" class="btn btn-sm btn-primary" @click="loadAll">{{ ar.buttons.search }}</button>
            </div>
            <div v-if="useDateFilter" style="margin-top: 10px">
              <DateFilters :model-value="range" @update:model-value="range = $event" @change="onRangeChange" />
            </div>
          </div>

          <DataTable
            :columns="columns"
            :rows="liabilities"
            :loading="loadingList"
            :totals="{
              original_amount: liabilities.reduce((s, l) => s + Number(l.original_amount || 0), 0),
              amount_paid: liabilities.reduce((s, l) => s + Number(l.amount_paid || 0), 0),
              remaining_balance: liabilities.reduce((s, l) => s + Number(l.remaining_balance || 0), 0),
            }"
            :empty-text="ar.messages.emptyFiltered"
          >
            <template #cell-debt_type="{ row }">
              {{ ar.debtTypes[row.debt_type] || '—' }}
            </template>
            <template #cell-source_type="{ value }">
              {{ ar.liabilitySources[value] || ar.liabilitySources.manual }}
            </template>
            <template #cell-actions="{ row }">
              <div class="row-actions">
                <button
                  v-if="Number(row.remaining_balance) > 0"
                  type="button"
                  class="btn btn-xs btn-primary-soft"
                  @click="openPaymentModal(row)"
                >
                  <Icon name="cash" :size="14" />
                  <span>{{ ar.buttons.recordPayment }}</span>
                </button>
                <button type="button" class="btn btn-xs btn-outline" title="كشف حساب الدائن" @click="openStatement(row.creditor_name)">
                  {{ ar.buttons.statement }}
                </button>
                <button type="button" class="btn btn-xs btn-outline" title="سجل دفعات هذا الالتزام" @click="openPaymentsModal(row)">
                  {{ ar.buttons.payments }}
                </button>
                <button
                  type="button"
                  class="btn btn-xs btn-outline"
                  :disabled="!canModify(row)"
                  :title="canModify(row) ? ar.buttons.edit : modifyBlockReason(row)"
                  @click="startEdit(row)"
                >
                  <Icon name="edit" :size="14" />
                </button>
                <button
                  type="button"
                  class="btn btn-xs btn-danger-outline"
                  :disabled="!canModify(row)"
                  :title="canModify(row) ? ar.buttons.void : modifyBlockReason(row)"
                  @click="voidTarget = row"
                >
                  <Icon name="ban" :size="14" />
                </button>
              </div>
            </template>
          </DataTable>
        </template>

        <template v-else>
          <DataTable
            :columns="paymentColumns"
            :rows="allPayments"
            :loading="loadingList"
            :totals="{ amount: allPayments.reduce((s, p) => s + Number(p.amount || 0), 0) }"
            empty-text="لا توجد دفعات سداد مسجّلة بعد"
          >
            <template #cell-payment_method="{ value }">
              {{ ar.liabilityPaymentMethods[value] || '—' }}
            </template>
            <template #cell-actions="{ row }">
              <button type="button" class="btn btn-xs btn-danger-outline" @click="voidPaymentTarget = row">
                <Icon name="ban" :size="14" />
                <span>إلغاء السداد</span>
              </button>
            </template>
          </DataTable>
        </template>
      </div>
    </div>

    <!-- Record payment modal -->
    <Modal
      :open="Boolean(paymentTarget)"
      title="تسجيل دفعة سداد"
      size="sm"
      :persistent="paying"
      @close="paymentTarget = null"
    >
      <div v-if="paymentTarget" class="kv-stack">
        <div class="kv-row">
          <span>{{ ar.fields.creditor }}</span>
          <strong>{{ paymentTarget.creditor_name }}</strong>
        </div>
        <div class="kv-row">
          <span>{{ ar.fields.debtType }}</span>
          <span>{{ ar.debtTypes[paymentTarget.debt_type] }}</span>
        </div>
        <div class="kv-row highlight">
          <span>{{ ar.fields.remainingBalance }}</span>
          <strong class="num" dir="ltr">{{ formatMoney(paymentTarget.remaining_balance) }}</strong>
        </div>
      </div>
      <div class="form-grid">
        <div class="form-field">
          <label>{{ ar.fields.paymentDate }} <span class="req">*</span></label>
          <input v-model="payForm.date" type="date" dir="ltr" :min="startDate" required />
        </div>
        <div class="form-field">
          <label>{{ ar.fields.amountNis }} <span class="req">*</span></label>
          <MoneyInput v-model="payForm.amount" required />
        </div>
        <div class="form-field">
          <label>{{ ar.fields.paymentMethod }} <span class="req">*</span></label>
          <select v-model="payForm.payment_method">
            <option value="cash">{{ ar.liabilityPaymentMethods.cash }}</option>
            <option value="bank">{{ ar.liabilityPaymentMethods.bank }}</option>
          </select>
        </div>
        <div class="form-field">
          <label>{{ ar.fields.notesOptional }}</label>
          <input v-model="payForm.notes" type="text" />
        </div>
      </div>
      <p class="form-hint">
        {{ payForm.payment_method === 'cash' ? 'السداد نقداً يخصم من رصيد الصندوق ويقلل الالتزام.' : 'السداد عبر البنك يخصم من حساب البنك ويقلل الالتزام.' }}
      </p>
      <template #footer>
        <button type="button" class="btn btn-outline" :disabled="paying" @click="paymentTarget = null">
          {{ ar.buttons.cancel }}
        </button>
        <button type="button" class="btn btn-primary" :disabled="paying" @click="submitPayment">
          {{ paying ? ar.messages.loading : ar.buttons.recordPayment }}
        </button>
      </template>
    </Modal>

    <!-- Per-liability payment history modal -->
    <Modal
      :open="Boolean(paymentsModalLiab)"
      :title="`سجل السداد — ${paymentsModalLiab?.creditor_name || ''}`"
      size="lg"
      @close="paymentsModalLiab = null"
    >
      <DataTable
        :columns="modalPaymentColumns"
        :rows="modalPayments"
        :loading="loadingModalPayments"
        :totals="{ amount: modalPayments.reduce((s, p) => s + Number(p.amount || 0), 0) }"
        empty-text="لا توجد دفعات مسجّلة لهذا الالتزام"
      >
        <template #cell-payment_method="{ value }">
          {{ ar.liabilityPaymentMethods[value] || '—' }}
        </template>
        <template #cell-actions="{ row }">
          <button type="button" class="btn btn-xs btn-danger-outline" @click="voidPaymentTarget = row">
            إلغاء السداد
          </button>
        </template>
      </DataTable>
      <template #footer>
        <button type="button" class="btn btn-outline" @click="paymentsModalLiab = null">{{ ar.buttons.close }}</button>
      </template>
    </Modal>

    <!-- Creditor statement modal -->
    <Modal
      :open="Boolean(statementData) || Boolean(statementError)"
      :title="`كشف حساب دائن — ${statementData?.creditor_name || ''}`"
      size="xl"
      backdrop-class="statement-modal-backdrop"
      @close="closeStatementModal"
    >
      <div v-if="loadingStatement" class="table-loading">
        <span class="spinner" />
        <span>{{ ar.messages.loading }}</span>
      </div>
      <div v-else-if="statementError" class="alert alert-danger">
        <p>{{ statementError }}</p>
      </div>
      <div v-else-if="statementData" class="statement-print-area">
        <div class="report-head">
          <h3>كشف حساب دائن</h3>
          <p>{{ statementData.creditor_name }}</p>
        </div>
        <div class="stats-grid stats-grid-3" style="margin-bottom: 14px">
          <StatCard title="إجمالي الديون" :value="statementData.total_debt" />
          <StatCard title="إجمالي المدفوع" :value="statementData.total_paid" tone="sage" />
          <StatCard title="الرصيد المتبقي" :value="statementData.remaining_balance" tone="warning" />
        </div>
        <h4 class="section-subtitle">الالتزامات المسجّلة</h4>
        <DataTable
          compact
          :columns="statementLiabCols"
          :rows="statementData.liabilities || []"
          :totals="{ original_amount: statementData.total_debt, remaining_balance: statementData.remaining_balance }"
        >
          <template #cell-debt_type="{ value }">{{ ar.debtTypes[value] || '—' }}</template>
        </DataTable>
        <h4 class="section-subtitle" style="margin-top: 16px">دفعات السداد</h4>
        <DataTable
          compact
          :columns="statementPayCols"
          :rows="statementData.payments || []"
          :totals="{ amount: statementData.total_paid }"
        >
          <template #cell-payment_method="{ value }">{{ ar.liabilityPaymentMethods[value] || '—' }}</template>
        </DataTable>
      </div>
      <template #footer>
        <button type="button" class="btn btn-outline" @click="closeStatementModal">
          {{ ar.buttons.close }}
        </button>
        <button type="button" class="btn btn-primary" :disabled="!statementData || loadingStatement" @click="printPage">
          <Icon name="print" :size="16" />
          <span>{{ ar.buttons.print }}</span>
        </button>
      </template>
    </Modal>

    <ReasonModal
      :open="Boolean(voidTarget)"
      title="تأكيد إلغاء الالتزام"
      :loading="voiding"
      @close="voidTarget = null"
      @confirm="confirmVoidLiability"
    />

    <ReasonModal
      :open="Boolean(voidPaymentTarget)"
      title="تأكيد إلغاء دفعة السداد"
      message="سيتم عكس قيد السداد وإعادة المبلغ إلى الرصيد المتبقي للالتزام (وإعادته إلى الصندوق أو البنك بحسب طريقة السداد). هل أنت متأكد؟"
      confirm-label="تأكيد إلغاء السداد"
      :loading="voiding"
      @close="voidPaymentTarget = null"
      @confirm="confirmVoidPayment"
    />
  </section>
</template>
