<script setup>
import { ref, computed, onMounted } from 'vue';
import { call, createFormIntent } from '../api/bridge.js';
import { ar } from '../i18n/ar.js';
import { agorotsToNisInput, ensureDateInRange, formatMoney, resolvePresetRange } from '../utils/format.js';
import { defaultEntryDate, isDateValidForEntry, isIdempotencyConflict, IDEMPOTENCY_ALREADY_SAVED_MESSAGE, notifyError, notifySuccess, positiveAmountAgorots, startDate } from '../stores/app.js';
import PageHeader from '../components/PageHeader.vue';
import StatCard from '../components/StatCard.vue';
import DataTable from '../components/DataTable.vue';
import DateFilters from '../components/DateFilters.vue';
import MoneyInput from '../components/MoneyInput.vue';
import ReasonModal from '../components/ReasonModal.vue';
import Modal from '../components/Modal.vue';
import Icon from '../components/Icon.vue';

const typeOptions = Object.entries(ar.withdrawalTypes).map(([value, label]) => ({ value, label }));

const loadingList = ref(false);
const saving = ref(false);
const voiding = ref(false);
const settling = ref(false);
const editingId = ref(null);
const rows = ref([]);

const withdrawalIntent = createFormIntent();
const form = ref(emptyForm());
function emptyForm() {
  return {
    date: defaultEntryDate(),
    withdrawal_type: 'owner_personal',
    amount: '',
    beneficiary: '',
    recoverable: false,
    description: '',
    notes: '',
  };
}

const range = ref({ preset: 'month', ...resolvePresetRange('month') });
const typeTab = ref('');
const recoverableFilter = ref('');

const summary = computed(() => {
  let total = 0;
  let owner = 0;
  let family = 0;
  let outstandingAdvances = 0;
  for (const r of rows.value) {
    const amt = Number(r.amount || 0);
    total += amt;
    if (r.withdrawal_type === 'owner_personal') owner += amt;
    else if (r.withdrawal_type === 'family') family += amt;
    if (Number(r.recoverable) === 1) {
      outstandingAdvances += Math.max(0, amt - Number(r.settled_amount || 0));
    }
  }
  return { total, owner, family, outstandingAdvances };
});

const tableTotals = computed(() => ({
  amount: summary.value.total,
  remaining_advance: summary.value.outstandingAdvances,
}));

const columns = [
  { key: 'withdrawal_date', label: ar.fields.date, type: 'date', width: '115px' },
  { key: 'withdrawal_type', label: ar.fields.withdrawalType },
  { key: 'beneficiary', label: ar.fields.beneficiary },
  { key: 'amount', label: ar.fields.amountNis, type: 'money', strong: true },
  { key: 'recoverable', label: 'طبيعة السحب' },
  { key: 'settled_amount', label: ar.fields.settledAmount, type: 'money' },
  { key: 'remaining_advance', label: ar.fields.remainingAdvance, type: 'money' },
  { key: 'description', label: ar.fields.description },
  { key: 'actions', label: ar.fields.actions, align: 'center', width: '250px' },
];

function remainingOf(row) {
  return Number(row.amount || 0) - Number(row.settled_amount || 0);
}

function canModify(row) {
  return Number(row.settled_amount || 0) === 0;
}

async function loadRows() {
  loadingList.value = true;
  try {
    rows.value = await call('list_withdrawals', {
      from: range.value.from,
      to: range.value.to,
      withdrawalType: typeTab.value || null,
      recoverable: recoverableFilter.value === '' ? null : Number(recoverableFilter.value),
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

function selectTypeTab(tab) {
  typeTab.value = tab;
  loadRows();
}

function startEdit(row) {
  if (!canModify(row)) return;
  editingId.value = row.id;
  form.value = {
    date: row.withdrawal_date,
    withdrawal_type: row.withdrawal_type,
    amount: agorotsToNisInput(row.amount),
    beneficiary: row.beneficiary || '',
    recoverable: Number(row.recoverable) === 1,
    description: row.description || '',
    notes: row.notes || '',
  };
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function cancelEdit() {
  editingId.value = null;
  form.value = emptyForm();
  withdrawalIntent.rotate();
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
  saving.value = true;
  try {
    const payload = {
      date: form.value.date,
      withdrawal_type: form.value.withdrawal_type,
      amount,
      beneficiary: form.value.beneficiary.trim(),
      recoverable: form.value.recoverable ? 1 : 0,
      description: form.value.description.trim(),
      notes: form.value.notes.trim(),
    };
    if (editingId.value) {
      await call('update_withdrawal', { id: editingId.value, ...payload });
      notifySuccess(ar.messages.withdrawalUpdated);
    } else {
      await call('create_withdrawal', withdrawalIntent.withKey(payload));
      notifySuccess(ar.messages.withdrawalSaved);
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
    await call('void_withdrawal', { id: voidTarget.value.id, reason });
    notifySuccess(ar.messages.withdrawalVoided);
    if (editingId.value === voidTarget.value.id) cancelEdit();
    voidTarget.value = null;
    await loadRows();
  } catch (err) {
    notifyError(err);
  } finally {
    voiding.value = false;
  }
}

const settleTarget = ref(null);
const settleForm = ref({ date: defaultEntryDate(), amount: '', notes: '' });
const settleIntent = createFormIntent();

function openSettle(row) {
  settleIntent.rotate();
  settleTarget.value = row;
  settleForm.value = {
    date: defaultEntryDate(),
    amount: agorotsToNisInput(remainingOf(row)),
    notes: '',
  };
}

async function submitSettle() {
  if (!settleTarget.value || settling.value) return;
  if (!isDateValidForEntry(settleForm.value.date)) {
    notifyError(ar.messages.dateBeforeStart);
    return;
  }
  const amount = positiveAmountAgorots(settleForm.value.amount);
  if (!Number.isFinite(amount)) {
    notifyError(ar.messages.amountInvalid);
    return;
  }
  if (amount > remainingOf(settleTarget.value)) {
    notifyError(ar.messages.settlementExceedsRemaining);
    return;
  }
  settling.value = true;
  try {
    await call('settle_withdrawal', settleIntent.withKey({
      id: settleTarget.value.id,
      date: settleForm.value.date,
      amount,
      notes: settleForm.value.notes.trim(),
    }));
    notifySuccess(ar.messages.settleSuccess);
    settleTarget.value = null;
    settleIntent.rotate();
    await loadRows();
  } catch (err) {
    if (isIdempotencyConflict(err)) {
      notifySuccess(IDEMPOTENCY_ALREADY_SAVED_MESSAGE);
      settleTarget.value = null;
      settleIntent.rotate();
      await loadRows();
    } else {
      notifyError(err);
    }
  } finally {
    settling.value = false;
  }
}

onMounted(loadRows);
</script>

<template>
  <section class="view-section">
    <PageHeader
      :title="ar.nav[6].label"
      subtitle="فصل مسحوبات المالك والعائلة عن المصروفات التشغيلية وتمييز السلف القابلة للاسترداد"
      icon="withdrawals"
      :loading="loadingList"
      @refresh="loadRows"
    />

    <div class="stats-grid stats-grid-4">
      <StatCard title="إجمالي السحوبات (الفترة)" :value="summary.total" icon="withdrawals" />
      <StatCard title="سحوبات المالك الشخصية" :value="summary.owner" icon="withdrawals" tone="warning" />
      <StatCard title="سحوبات العائلة" :value="summary.family" icon="withdrawals" tone="info" />
      <StatCard title="سلف متبقية قابلة للاسترداد (ذمم مدينة)" :value="summary.outstandingAdvances" icon="cash" tone="sage" />
    </div>

    <div class="card no-print">
      <div class="card-header">
        <h3 class="card-title">
          <span>{{ editingId ? 'تعديل عملية سحب' : 'تسجيل سحب جديد' }}</span>
          <span v-if="editingId" class="badge badge-info">رقم {{ editingId }}</span>
        </h3>
        <button v-if="editingId" type="button" class="btn btn-sm btn-outline" @click="cancelEdit">
          {{ ar.buttons.cancel }}
        </button>
      </div>
      <form class="card-body" @submit.prevent="submitForm">
        <div class="form-grid form-grid-3">
          <div class="form-field">
            <label for="wd-date">{{ ar.fields.date }} <span class="req">*</span></label>
            <input id="wd-date" v-model="form.date" type="date" dir="ltr" :min="startDate" required />
          </div>
          <div class="form-field">
            <label for="wd-type">{{ ar.fields.withdrawalType }} <span class="req">*</span></label>
            <select id="wd-type" v-model="form.withdrawal_type">
              <option v-for="opt in typeOptions" :key="opt.value" :value="opt.value">{{ opt.label }}</option>
            </select>
          </div>
          <div class="form-field">
            <label for="wd-amount">{{ ar.fields.amountNis }} <span class="req">*</span></label>
            <MoneyInput id="wd-amount" v-model="form.amount" required />
          </div>
          <div class="form-field">
            <label for="wd-benef">{{ ar.fields.beneficiary }}</label>
            <input id="wd-benef" v-model="form.beneficiary" type="text" :placeholder="ar.fields.beneficiary" />
          </div>
          <div class="form-field">
            <label for="wd-desc">{{ ar.fields.description }}</label>
            <input id="wd-desc" v-model="form.description" type="text" />
          </div>
          <div class="form-field">
            <label for="wd-notes">{{ ar.fields.notesOptional }}</label>
            <input id="wd-notes" v-model="form.notes" type="text" />
          </div>
        </div>

        <label class="checkbox-field highlight-check">
          <input v-model="form.recoverable" type="checkbox" />
          <span>
            <strong>تسجيل كسلفة قابلة للاسترداد</strong>
            <small>يُخصم من الصندوق الآن ويُسجّل كذمة مدينة على المستفيد إلى حين ردّها</small>
          </span>
        </label>

        <div class="alert" :class="form.recoverable ? 'alert-info' : 'alert-warning'">
          <Icon :name="form.recoverable ? 'info' : 'alert'" :size="20" />
          <p>{{ form.recoverable ? ar.messages.recoverableExplanation : ar.messages.nonRecoverableExplanation }}</p>
        </div>

        <div class="form-actions">
          <button type="submit" class="btn btn-primary" :disabled="saving">
            <Icon :name="editingId ? 'check' : 'plus'" :size="18" />
            <span>{{ saving ? ar.messages.loading : (editingId ? ar.buttons.saveChanges : ar.buttons.newWithdrawal) }}</span>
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
          <button
            type="button"
            class="tab-btn"
            :class="{ active: typeTab === '' }"
            @click="selectTypeTab('')"
          >
            كل السحوبات
          </button>
          <button
            v-for="opt in typeOptions"
            :key="opt.value"
            type="button"
            class="tab-btn"
            :class="{ active: typeTab === opt.value }"
            @click="selectTypeTab(opt.value)"
          >
            {{ opt.label }}
          </button>
        </div>
        <div class="filters-inline">
          <label class="inline-field">
            <span>طبيعة السحب</span>
            <select v-model="recoverableFilter" @change="loadRows">
              <option value="">{{ ar.fields.allTypes }}</option>
              <option value="0">سحوبات نهائية</option>
              <option value="1">سلف قابلة للاسترداد</option>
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
          <template #cell-withdrawal_type="{ row }">
            {{ ar.withdrawalTypes[row.withdrawal_type] || '—' }}
          </template>
          <template #cell-beneficiary="{ value }">
            {{ value || '—' }}
          </template>
          <template #cell-recoverable="{ row }">
            <span class="badge" :class="Number(row.recoverable) === 1 ? 'badge-info' : 'badge-muted'">
              {{ Number(row.recoverable) === 1 ? 'سلفة قابلة للاسترداد' : 'سحب نهائي' }}
            </span>
          </template>
          <template #cell-remaining_advance="{ row }">
            <span class="num" dir="ltr">{{ Number(row.recoverable) === 1 ? formatMoney(remainingOf(row)) : '—' }}</span>
          </template>
          <template #cell-actions="{ row }">
            <div class="row-actions">
              <button
                v-if="Number(row.recoverable) === 1 && remainingOf(row) > 0"
                type="button"
                class="btn btn-xs btn-primary-soft"
                @click="openSettle(row)"
              >
                <Icon name="cash" :size="14" />
                <span>{{ ar.buttons.settle }}</span>
              </button>
              <button
                type="button"
                class="btn btn-xs btn-outline"
                :disabled="!canModify(row)"
                :title="!canModify(row) ? ar.messages.settledWithdrawalEditHint : ar.buttons.edit"
                @click="startEdit(row)"
              >
                <Icon name="edit" :size="14" />
                <span>{{ ar.buttons.edit }}</span>
              </button>
              <button
                type="button"
                class="btn btn-xs btn-danger-outline"
                :disabled="!canModify(row)"
                :title="!canModify(row) ? ar.messages.settledWithdrawalEditHint : ar.buttons.void"
                @click="voidTarget = row"
              >
                <Icon name="ban" :size="14" />
                <span>{{ ar.buttons.void }}</span>
              </button>
            </div>
          </template>
        </DataTable>
      </div>
    </div>

    <Modal
      :open="Boolean(settleTarget)"
      :title="ar.messages.settleModalTitle"
      size="sm"
      :persistent="settling"
      @close="settleTarget = null"
    >
      <div v-if="settleTarget" class="kv-stack">
        <div class="kv-row">
          <span>{{ ar.fields.beneficiary }}</span>
          <strong>{{ settleTarget.beneficiary || ar.withdrawalTypes[settleTarget.withdrawal_type] || '—' }}</strong>
        </div>
        <div class="kv-row">
          <span>{{ ar.messages.advanceRemainingLabel }}</span>
          <strong class="num" dir="ltr">{{ formatMoney(remainingOf(settleTarget)) }}</strong>
        </div>
      </div>
      <div class="form-grid">
        <div class="form-field">
          <label>{{ ar.fields.date }} <span class="req">*</span></label>
          <input v-model="settleForm.date" type="date" dir="ltr" :min="startDate" required />
        </div>
        <div class="form-field">
          <label>{{ ar.fields.amountNis }} <span class="req">*</span></label>
          <MoneyInput v-model="settleForm.amount" required />
        </div>
        <div class="form-field">
          <label>{{ ar.fields.notesOptional }}</label>
          <input v-model="settleForm.notes" type="text" />
        </div>
      </div>
      <template #footer>
        <button type="button" class="btn btn-outline" :disabled="settling" @click="settleTarget = null">
          {{ ar.buttons.cancel }}
        </button>
        <button type="button" class="btn btn-primary" :disabled="settling" @click="submitSettle">
          {{ settling ? ar.messages.loading : ar.buttons.settle }}
        </button>
      </template>
    </Modal>

    <ReasonModal
      :open="Boolean(voidTarget)"
      title="تأكيد إلغاء السحب"
      :loading="voiding"
      @close="voidTarget = null"
      @confirm="confirmVoid"
    />
  </section>
</template>
