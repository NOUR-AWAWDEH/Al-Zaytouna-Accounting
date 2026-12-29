<script setup>
import { ref, computed, onMounted } from 'vue';
import { call } from '../api/bridge.js';
import { ar } from '../i18n/ar.js';
import { addDaysIso, formatDate, formatMoney, referenceTypeLabel } from '../utils/format.js';
import { defaultEntryDate, notifyError, notifySuccess, positiveAmountAgorots, startDate } from '../stores/app.js';
import PageHeader from '../components/PageHeader.vue';
import StatCard from '../components/StatCard.vue';
import DataTable from '../components/DataTable.vue';
import MoneyInput from '../components/MoneyInput.vue';
import Modal from '../components/Modal.vue';
import Icon from '../components/Icon.vue';

const loading = ref(false);
const loadingSessions = ref(false);
const closing = ref(false);

const selectedDate = ref(defaultEntryDate());
const preview = ref(null);
const previewError = ref('');
const status = ref(null);
const sessions = ref([]);

const actualInput = ref('');
const differenceNote = ref('');
const reviewedChecked = ref(false);
const confirmModalOpen = ref(false);

const actualAgorots = computed(() => {
  if (String(actualInput.value ?? '').trim() === '') return null;
  const value = positiveAmountAgorots(actualInput.value, true);
  return Number.isFinite(value) ? value : null;
});

// Matches core semantics: difference = expected - actual (positive = shortage, negative = overage).
const computedDifference = computed(() => {
  if (!preview.value || preview.value.already_closed || actualAgorots.value === null) return null;
  return Number(preview.value.expected_closing_balance) - actualAgorots.value;
});

const reconciliationState = computed(() => {
  if (!preview.value || preview.value.already_closed) return 'closed';
  if (actualAgorots.value === null) return 'pending';
  if (computedDifference.value === 0) return 'matched';
  return computedDifference.value > 0 ? 'shortage' : 'overage';
});

const canSubmitClose = computed(() => {
  if (!preview.value || preview.value.already_closed || closing.value) return false;
  if (actualAgorots.value === null) return false;
  if (computedDifference.value !== 0 && !differenceNote.value.trim()) return false;
  return reviewedChecked.value;
});

const closeBlockedReason = computed(() => {
  if (!preview.value || preview.value.already_closed) return '';
  if (actualAgorots.value === null) return ar.cash.actualRequired;
  if (computedDifference.value !== 0 && !differenceNote.value.trim()) return ar.cash.differenceNoteRequired;
  if (!reviewedChecked.value) return 'يرجى تأكيد مراجعة نتيجة التسوية المعروضة أعلاه قبل الإقفال';
  return '';
});

const minCloseDate = computed(() => {
  const statusMin = status.value?.can_edit_from;
  return statusMin && statusMin > startDate.value ? statusMin : startDate.value;
});

const movementTotals = computed(() => {
  const list = preview.value?.movements || [];
  let inTotal = 0;
  let outTotal = 0;
  for (const m of list) {
    if (m.direction === 'in') inTotal += Number(m.amount || 0);
    else outTotal += Number(m.amount || 0);
  }
  return { in_total: inTotal, out_total: outTotal, net: inTotal - outTotal };
});

const movementColumns = [
  { key: 'entry_date', label: ar.fields.date, type: 'date', width: '120px' },
  { key: 'reference_type', label: ar.fields.reference, width: '150px' },
  { key: 'description', label: ar.fields.description },
  { key: 'direction', label: ar.fields.direction, width: '90px', align: 'center' },
  { key: 'amount', label: ar.fields.amountNis, type: 'money', strong: true },
  { key: 'memo', label: ar.fields.notes },
];

const sessionColumns = [
  { key: 'session_date', label: ar.fields.date, type: 'date', width: '115px' },
  { key: 'opening_balance', label: ar.fields.openingBalance, type: 'money' },
  { key: 'cash_receipts', label: ar.fields.cashReceipts, type: 'money' },
  { key: 'cash_payments', label: ar.fields.cashPayments, type: 'money' },
  { key: 'withdrawals', label: ar.fields.withdrawals, type: 'money' },
  { key: 'expected_closing_balance', label: ar.fields.expectedBalance, type: 'money' },
  { key: 'actual_closing_balance', label: ar.fields.actualBalance, type: 'money', strong: true },
  { key: 'difference', label: ar.fields.difference, type: 'money' },
  { key: 'difference_note', label: ar.fields.differenceNote },
  { key: 'actions', label: ar.fields.actions, align: 'center', width: '130px' },
];

function differenceBadgeText(diff) {
  const d = Number(diff || 0);
  if (d === 0) return ar.cash.matched;
  return d > 0 ? `${ar.cash.shortageLabel} ${formatMoney(d)}` : `${ar.cash.overageLabel} ${formatMoney(Math.abs(d))}`;
}

function resetCloseForm() {
  actualInput.value = '';
  differenceNote.value = '';
  reviewedChecked.value = false;
}

async function loadSessions() {
  loadingSessions.value = true;
  try {
    sessions.value = await call('list_cash_sessions', {});
  } catch (err) {
    notifyError(err);
  } finally {
    loadingSessions.value = false;
  }
}

async function loadPreview() {
  if (!selectedDate.value || selectedDate.value < startDate.value) {
    previewError.value = ar.messages.dateBeforeStart;
    preview.value = null;
    return;
  }
  loading.value = true;
  previewError.value = '';
  try {
    const [pRes, sRes] = await Promise.allSettled([
      call('get_cash_preview', { date: selectedDate.value }),
      call('get_cash_status', { date: selectedDate.value }),
    ]);
    if (sRes.status === 'fulfilled') status.value = sRes.value;
    if (pRes.status === 'fulfilled') {
      preview.value = pRes.value;
      resetCloseForm();
    } else {
      preview.value = null;
      previewError.value = pRes.reason?.message || ar.messages.unexpectedError;
    }
  } finally {
    loading.value = false;
  }
}

async function refreshAll() {
  await Promise.all([loadPreview(), loadSessions()]);
}

function openConfirmClose() {
  if (!canSubmitClose.value) {
    if (closeBlockedReason.value) notifyError(closeBlockedReason.value);
    return;
  }
  confirmModalOpen.value = true;
}

async function submitClose() {
  if (!preview.value || preview.value.already_closed) return;
  closing.value = true;
  try {
    await call('close_cash_session', {
      date: selectedDate.value,
      actual_balance: actualAgorots.value,
      difference_note: differenceNote.value.trim(),
    });
    notifySuccess(ar.cash.closeSuccess);
    confirmModalOpen.value = false;
    await refreshAll();
  } catch (err) {
    notifyError(err);
    confirmModalOpen.value = false;
    await loadPreview();
  } finally {
    closing.value = false;
  }
}

// Past session details modal
const detailSession = ref(null);
const detailMovements = ref([]);
const loadingDetailMovements = ref(false);

async function openSessionDetail(row) {
  detailSession.value = row;
  detailMovements.value = [];
  loadingDetailMovements.value = true;
  try {
    const asc = [...sessions.value].sort((a, b) => a.session_date.localeCompare(b.session_date));
    const idx = asc.findIndex((s) => s.session_date === row.session_date);
    const prev = idx > 0 ? asc[idx - 1] : null;
    const payload = { to: row.session_date };
    if (prev) payload.from = addDaysIso(prev.session_date, 1);
    detailMovements.value = await call('list_cash_movements', payload);
  } catch (err) {
    notifyError(err);
  } finally {
    loadingDetailMovements.value = false;
  }
}

onMounted(refreshAll);
</script>

<template>
  <section class="view-section">
    <PageHeader
      :title="ar.cash.title"
      :subtitle="ar.cash.subtitle"
      icon="cash"
      :loading="loading || loadingSessions"
      @refresh="refreshAll"
    />

    <div class="card no-print">
      <div class="card-body">
        <div class="filters-inline filters-wrap">
          <label class="inline-field">
            <span>{{ ar.cash.closingDate }}</span>
            <input v-model="selectedDate" type="date" dir="ltr" :min="startDate" @change="loadPreview" />
          </label>
          <button type="button" class="btn btn-primary btn-sm" :disabled="loading" @click="loadPreview">
            {{ ar.cash.loadPreview }}
          </button>
          <span v-if="status?.can_edit_from" class="muted-text">
            يمكن الإقفال لأي تاريخ ابتداءً من {{ formatDate(minCloseDate) }}
          </span>
        </div>
      </div>
    </div>

    <div v-if="status" class="stats-grid stats-grid-3">
      <StatCard
        title="الرصيد النقدي الدفتري المتوقع حالياً"
        :value="status.expected_balance"
        icon="cash"
        tone="olive"
        :subtitle="`حتى تاريخ ${formatDate(status.as_of)}`"
      />
      <StatCard
        title="آخر إقفال نقدي مسجّل"
        :value="status.last_session_date ? formatDate(status.last_session_date) : 'لا يوجد إقفال سابق'"
        type="text"
        icon="calendar"
        :subtitle="status.last_actual_balance !== null ? `الرصيد الفعلي المسجّل: ${formatMoney(status.last_actual_balance)}` : 'ابدأ بإقفال يومية أول يوم عمل'"
      />
      <StatCard
        title="الفرق منذ آخر إقفال فعلي"
        :value="status.unreconciled_difference !== null ? status.unreconciled_difference : '—'"
        :type="status.unreconciled_difference !== null ? 'money' : 'text'"
        icon="reports"
        negative-red
        subtitle="الرصيد الدفتري الحالي ناقص الرصيد الفعلي لآخر جلسة مقفلة"
      />
    </div>

    <div v-if="previewError" class="alert alert-danger no-print">
      <Icon name="alert" :size="20" />
      <p>{{ previewError }}</p>
      <button type="button" class="btn btn-sm btn-outline" @click="loadPreview">{{ ar.buttons.retry }}</button>
    </div>

    <div v-if="loading && !preview" class="loading-panel">
      <span class="spinner" />
      <span>{{ ar.messages.loading }}</span>
    </div>

    <template v-if="preview">
      <div v-if="preview.already_closed" class="alert alert-info">
        <Icon name="check" :size="20" />
        <p style="flex: 1">{{ ar.cash.alreadyClosed }}</p>
        <button type="button" class="btn btn-sm btn-outline no-print" @click="openSessionDetail(preview)">
          عرض حركات الفترة
        </button>
      </div>

      <div class="card">
        <div class="card-header">
          <h3 class="card-title">{{ ar.cash.previewTitle }} — {{ formatDate(preview.session_date) }}</h3>
          <span class="muted-chip">{{ ar.cash.formulaNote }}</span>
        </div>
        <div class="card-body">
          <div class="cash-formula-grid">
            <div class="cash-step">
              <span class="cash-step-label">{{ ar.fields.openingBalance }}</span>
              <strong class="cash-step-value num" dir="ltr">{{ formatMoney(preview.opening_balance) }}</strong>
              <small>الرصيد بعد آخر إقفال سابق</small>
            </div>
            <div class="cash-op">+</div>
            <div class="cash-step tone-in">
              <span class="cash-step-label">{{ ar.fields.cashReceipts }}</span>
              <strong class="cash-step-value num" dir="ltr">{{ formatMoney(preview.cash_receipts) }}</strong>
              <small>المبالغ النقدية الداخلة للصندوق</small>
            </div>
            <div class="cash-op">−</div>
            <div class="cash-step tone-out">
              <span class="cash-step-label">{{ ar.fields.cashPayments }}</span>
              <strong class="cash-step-value num" dir="ltr">{{ formatMoney(preview.cash_payments) }}</strong>
              <small>مشتريات ومصروفات وسداد نقدي</small>
            </div>
            <div class="cash-op">−</div>
            <div class="cash-step tone-out">
              <span class="cash-step-label">{{ ar.fields.withdrawals }}</span>
              <strong class="cash-step-value num" dir="ltr">{{ formatMoney(preview.withdrawals) }}</strong>
              <small>سحوبات وسحب سلف من الصندوق</small>
            </div>
            <div class="cash-op">=</div>
            <div class="cash-step tone-expected">
              <span class="cash-step-label">{{ ar.fields.expectedBalance }}</span>
              <strong class="cash-step-value num" dir="ltr">{{ formatMoney(preview.expected_closing_balance) }}</strong>
              <small>الرصيد المتوقع في الصندوق</small>
            </div>
          </div>
        </div>
      </div>

      <!-- Saved closed session view -->
      <div v-if="preview.already_closed" class="card">
        <div class="card-header">
          <h3 class="card-title">{{ ar.cash.reconciliationTitle }} (إقفال محفوظ)</h3>
          <span class="badge" :class="Number(preview.difference) === 0 ? 'badge-success' : 'badge-warning'">
            {{ differenceBadgeText(preview.difference) }}
          </span>
        </div>
        <div class="card-body">
          <div class="kv-grid">
            <div class="kv-item">
              <span class="kv-label">{{ ar.fields.expectedBalance }}</span>
              <span class="kv-value num" dir="ltr">{{ formatMoney(preview.expected_closing_balance) }}</span>
            </div>
            <div class="kv-item">
              <span class="kv-label">{{ ar.fields.actualBalance }}</span>
              <span class="kv-value num" dir="ltr">{{ formatMoney(preview.actual_closing_balance) }}</span>
            </div>
            <div class="kv-item">
              <span class="kv-label">{{ ar.fields.difference }}</span>
              <span class="kv-value num" dir="ltr" :class="{ 'text-danger': Number(preview.difference) !== 0 }">
                {{ formatMoney(preview.difference) }}
              </span>
            </div>
            <div class="kv-item">
              <span class="kv-label">{{ ar.fields.differenceNote }}</span>
              <span>{{ preview.difference_note || 'لا يوجد' }}</span>
            </div>
          </div>
        </div>
      </div>

      <!-- Closing & reconciliation form: result is always shown BEFORE saving -->
      <div v-else class="card no-print">
        <div class="card-header">
          <h3 class="card-title">{{ ar.cash.closingTitle }}</h3>
          <span class="badge badge-olive">إقفال يومية تاريخ {{ formatDate(selectedDate) }}</span>
        </div>
        <form class="card-body" @submit.prevent="openConfirmClose">
          <p class="form-hint" style="margin-top: 0">{{ ar.cash.confirmCloseMsg }}</p>
          <div class="form-grid form-grid-2">
            <div class="form-field">
              <label for="cash-actual">{{ ar.fields.actualCashInput }} <span class="req">*</span></label>
              <MoneyInput id="cash-actual" v-model="actualInput" />
              <small class="field-help">عدّد النقود الموجودة فعلياً في الصندوق وأدخل المجموع هنا قبل الضغط على حفظ الإقفال.</small>
            </div>
            <div class="form-field">
              <label for="cash-note">
                {{ computedDifference !== null && computedDifference !== 0 ? ar.fields.differenceNote : ar.fields.differenceNoteOptional }}
                <span v-if="computedDifference !== null && computedDifference !== 0" class="req">*</span>
              </label>
              <textarea
                id="cash-note"
                v-model="differenceNote"
                rows="3"
                :placeholder="computedDifference !== null && computedDifference !== 0
                  ? 'اكتب سبب العجز أو الزيادة (مثال: فائض مشتريات غير مسجل أو مصروف صغير نقدي)...'
                  : ar.fields.differenceNoteOptional"
              />
            </div>
          </div>

          <div class="reconciliation-result" :class="`recon-${reconciliationState}`">
            <div class="recon-header">
              <Icon :name="reconciliationState === 'matched' ? 'check' : reconciliationState === 'pending' ? 'info' : 'alert'" :size="20" />
              <strong>{{ ar.cash.reconciliationTitle }}</strong>
            </div>
            <div class="recon-grid">
              <div class="recon-cell">
                <span>{{ ar.fields.expectedBalance }}</span>
                <strong class="num" dir="ltr">{{ formatMoney(preview.expected_closing_balance) }}</strong>
              </div>
              <div class="recon-cell">
                <span>{{ ar.fields.actualBalance }}</span>
                <strong class="num" dir="ltr">{{ actualAgorots !== null ? formatMoney(actualAgorots) : '—' }}</strong>
              </div>
              <div class="recon-cell">
                <span>{{ ar.fields.difference }}</span>
                <strong class="num" dir="ltr">{{ computedDifference !== null ? formatMoney(computedDifference) : '—' }}</strong>
              </div>
            </div>
            <p class="recon-status-text">
              <template v-if="reconciliationState === 'pending'">{{ ar.cash.enterActualFirst }}</template>
              <template v-else-if="reconciliationState === 'matched'">{{ ar.cash.matched }}</template>
              <template v-else-if="reconciliationState === 'shortage'">
                {{ ar.cash.shortage }} — {{ ar.cash.shortageLabel }} {{ formatMoney(Math.abs(computedDifference)) }}
              </template>
              <template v-else>
                {{ ar.cash.overage }} — {{ ar.cash.overageLabel }} {{ formatMoney(Math.abs(computedDifference)) }}
              </template>
            </p>
          </div>

          <label class="checkbox-field highlight-check">
            <input v-model="reviewedChecked" type="checkbox" />
            <span>
              <strong>أؤكد مراجعة نتيجة التسوية النقدية المعروضة أعلاه</strong>
              <small>سيتم قفل اليومية حتى هذا التاريخ ولن يمكن تعديل أو إضافة قيود بتاريخ {{ formatDate(selectedDate) }} أو قبله</small>
            </span>
          </label>

          <div class="form-actions">
            <button type="submit" class="btn btn-primary btn-lg" :disabled="!canSubmitClose">
              <Icon name="shield" :size="18" />
              <span>{{ ar.cash.reviewAndConfirm }}</span>
            </button>
            <span v-if="closeBlockedReason" class="field-error">{{ closeBlockedReason }}</span>
          </div>
        </form>
      </div>

      <div v-if="preview.movements?.length" class="card">
        <div class="card-header card-header-wrap">
          <h3 class="card-title">{{ ar.cash.movementsTitle }}</h3>
          <div class="movement-summary-chips">
            <span class="chip chip-success">وارد: <b class="num" dir="ltr">{{ formatMoney(movementTotals.in_total) }}</b></span>
            <span class="chip chip-danger">صادر: <b class="num" dir="ltr">{{ formatMoney(movementTotals.out_total) }}</b></span>
          </div>
        </div>
        <div class="card-body card-body-flush">
          <DataTable
            compact
            :columns="movementColumns"
            :rows="preview.movements"
            row-key="entry_id"
            :totals="{ amount: movementTotals.in_total - movementTotals.out_total }"
          >
            <template #cell-reference_type="{ value }">{{ referenceTypeLabel(value) }}</template>
            <template #cell-direction="{ value }">
              <span class="badge" :class="value === 'in' ? 'badge-success' : 'badge-danger'">
                {{ ar.direction[value] || '—' }}
              </span>
            </template>
          </DataTable>
          <p class="muted-text padded-note">صافي حركة الصندوق ضمن المعاينة (الوارد − الصادر): <strong class="num" dir="ltr">{{ formatMoney(movementTotals.net) }}</strong></p>
        </div>
      </div>
    </template>

    <div class="card">
      <div class="card-header">
        <h3 class="card-title">{{ ar.cash.pastSessions }}</h3>
        <span class="muted-chip">{{ sessions.length }} جلسة إقفال</span>
      </div>
      <div class="card-body card-body-flush">
        <DataTable
          :columns="sessionColumns"
          :rows="sessions"
          row-key="id"
          :loading="loadingSessions"
          empty-text="لم يتم إقفال أي يومية نقدية بعد"
        >
          <template #cell-difference="{ row }">
            <span class="num" dir="ltr" :class="{ 'text-danger': Number(row.difference) > 0 }">
              {{ formatMoney(row.difference) }}
            </span>
          </template>
          <template #cell-difference_note="{ value }">{{ value || '—' }}</template>
          <template #cell-actions="{ row }">
            <button type="button" class="btn btn-xs btn-outline no-print" @click="openSessionDetail(row)">
              <Icon name="eye" :size="14" />
              <span>تفاصيل</span>
            </button>
          </template>
        </DataTable>
      </div>
    </div>

    <!-- Final confirmation modal showing reconciliation result again -->
    <Modal
      :open="confirmModalOpen"
      title="تأكيد حفظ إقفال اليومية النقدية"
      size="md"
      :persistent="closing"
      @close="confirmModalOpen = false"
    >
      <div v-if="preview" class="kv-stack">
        <div class="kv-row">
          <span>{{ ar.fields.date }}</span>
          <strong>{{ formatDate(selectedDate) }}</strong>
        </div>
        <div class="kv-row">
          <span>{{ ar.fields.expectedBalance }}</span>
          <strong class="num" dir="ltr">{{ formatMoney(preview.expected_closing_balance) }}</strong>
        </div>
        <div class="kv-row">
          <span>{{ ar.fields.actualBalance }}</span>
          <strong class="num" dir="ltr">{{ formatMoney(actualAgorots) }}</strong>
        </div>
        <div class="kv-row highlight">
          <span>{{ ar.fields.difference }}</span>
          <strong class="num" dir="ltr">{{ formatMoney(computedDifference) }}</strong>
        </div>
      </div>
      <div class="alert" :class="computedDifference === 0 ? 'alert-success' : 'alert-warning'" style="margin-top: 12px">
        <Icon :name="computedDifference === 0 ? 'check' : 'alert'" :size="20" />
        <div>
          <p>{{ differenceBadgeText(computedDifference) }}</p>
          <p v-if="differenceNote.trim()">التوضيح: {{ differenceNote.trim() }}</p>
        </div>
      </div>
      <template #footer>
        <button type="button" class="btn btn-outline" :disabled="closing" @click="confirmModalOpen = false">
          {{ ar.buttons.cancel }}
        </button>
        <button type="button" class="btn btn-primary" :disabled="closing || !canSubmitClose" @click="submitClose">
          {{ closing ? ar.messages.loading : ar.buttons.confirmCloseCash }}
        </button>
      </template>
    </Modal>

    <!-- Past session detail modal -->
    <Modal
      :open="Boolean(detailSession)"
      :title="`تفاصيل جلسة الإقفال — ${detailSession ? formatDate(detailSession.session_date) : ''}`"
      size="xl"
      @close="detailSession = null"
    >
      <template v-if="detailSession">
        <div class="kv-grid" style="margin-bottom: 16px">
          <div class="kv-item">
            <span class="kv-label">{{ ar.fields.openingBalance }}</span>
            <span class="kv-value num" dir="ltr">{{ formatMoney(detailSession.opening_balance) }}</span>
          </div>
          <div class="kv-item">
            <span class="kv-label">{{ ar.fields.cashReceipts }}</span>
            <span class="kv-value num" dir="ltr">{{ formatMoney(detailSession.cash_receipts) }}</span>
          </div>
          <div class="kv-item">
            <span class="kv-label">{{ ar.fields.cashPayments }}</span>
            <span class="kv-value num" dir="ltr">{{ formatMoney(detailSession.cash_payments) }}</span>
          </div>
          <div class="kv-item">
            <span class="kv-label">{{ ar.fields.withdrawals }}</span>
            <span class="kv-value num" dir="ltr">{{ formatMoney(detailSession.withdrawals) }}</span>
          </div>
          <div class="kv-item">
            <span class="kv-label">{{ ar.fields.expectedBalance }}</span>
            <span class="kv-value num" dir="ltr">{{ formatMoney(detailSession.expected_closing_balance) }}</span>
          </div>
          <div class="kv-item">
            <span class="kv-label">{{ ar.fields.actualBalance }}</span>
            <span class="kv-value num" dir="ltr">{{ formatMoney(detailSession.actual_closing_balance) }}</span>
          </div>
        </div>
        <div class="alert" :class="Number(detailSession.difference) === 0 ? 'alert-success' : 'alert-warning'">
          <Icon name="info" :size="20" />
          <div>
            <p>{{ differenceBadgeText(detailSession.difference) }}</p>
            <p v-if="detailSession.difference_note">{{ ar.fields.differenceNote }}: {{ detailSession.difference_note }}</p>
          </div>
        </div>
        <h4 class="section-subtitle">حركات النقدية المشمولة في هذه الجلسة</h4>
        <DataTable
          compact
          :columns="movementColumns"
          :rows="detailMovements"
          row-key="entry_id"
          :loading="loadingDetailMovements"
          empty-text="لا توجد حركات نقدية في هذه الفترة"
        >
          <template #cell-reference_type="{ value }">{{ referenceTypeLabel(value) }}</template>
          <template #cell-direction="{ value }">
            <span class="badge" :class="value === 'in' ? 'badge-success' : 'badge-danger'">
              {{ ar.direction[value] || '—' }}
            </span>
          </template>
        </DataTable>
      </template>
      <template #footer>
        <button type="button" class="btn btn-outline" @click="detailSession = null">{{ ar.buttons.close }}</button>
      </template>
    </Modal>
  </section>
</template>
