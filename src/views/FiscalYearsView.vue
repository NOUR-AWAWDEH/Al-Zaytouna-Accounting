<script setup>
import { ref, computed, onMounted } from 'vue';
import { call } from '../api/bridge.js';
import { ar } from '../i18n/ar.js';
import { authState } from '../auth/state.js';
import { formatDate, formatMoney } from '../utils/format.js';
import { notifyError, notifySuccess, setActiveModule } from '../stores/app.js';
import PageHeader from '../components/PageHeader.vue';
import DataTable from '../components/DataTable.vue';
import Modal from '../components/Modal.vue';
import Icon from '../components/Icon.vue';

const loading = ref(false);
const previewLoading = ref(false);
const closing = ref(false);
const loadingOpening = ref(false);
const loadError = ref('');

const fiscalData = ref({ years: [], pending_close_years: [], current_fiscal_year: null });
const preview = ref(null);
const checklist = ref(null);
const previewOpen = ref(false);
const reviewChecked = ref(false);
const notes = ref('');
const openingYear = ref('');
const opening = ref(null);

const isOwner = computed(() => authState.user?.role === 'owner');
const yearRows = computed(() => (fiscalData.value.years || []).map((row) => ({
  ...row,
  period: `${formatDate(row.year_start)} — ${formatDate(row.year_end)}`,
  status_label: row.status === 'closed' ? ar.fiscalYears.closedStatus : ar.fiscalYears.openStatus,
})));
const openingYearOptions = computed(() => fiscalData.value.years || []);
const canConfirmClose = computed(() => Boolean(
  isOwner.value
  && preview.value?.can_close
  && reviewChecked.value
  && !closing.value,
));

const yearColumns = [
  { key: 'year', label: ar.fiscalYears.year, type: 'code', width: '120px' },
  { key: 'period', label: ar.fiscalYears.period },
  { key: 'status_label', label: ar.fiscalYears.status, width: '120px', align: 'center' },
  { key: 'net_result', label: ar.fiscalYears.netResult, type: 'money', strong: true, negativeRed: true },
  { key: 'closed_at', label: ar.fiscalYears.closedAt, type: 'date', width: '120px' },
  { key: 'closed_by_display_name', label: ar.fiscalYears.closedBy, width: '150px' },
  { key: 'actions', label: ar.fiscalYears.actions, align: 'center', width: '180px' },
];

const closingColumns = [
  { key: 'accountCode', label: ar.fields.accountCode, type: 'code', width: '100px' },
  { key: 'accountName', label: ar.fiscalYears.account },
  { key: 'debit', label: ar.fiscalYears.debit, type: 'money' },
  { key: 'credit', label: ar.fiscalYears.credit, type: 'money' },
  { key: 'memo', label: ar.fields.notes },
];

const openingColumns = [
  { key: 'code', label: ar.fields.accountCode, type: 'code', width: '100px' },
  { key: 'name_ar', label: ar.fiscalYears.account },
  { key: 'type_label', label: ar.fields.accountType, width: '110px' },
  { key: 'debit', label: ar.fiscalYears.debit, type: 'money', strong: true },
  { key: 'credit', label: ar.fiscalYears.credit, type: 'money', strong: true },
];

const openingRows = computed(() => (opening.value?.rows || []).map((row) => ({
  ...row,
  type_label: ar.accountTypes[row.type] || row.type,
})));

const closingTotals = computed(() => {
  if (!preview.value?.closing_lines?.length) return null;
  return {
    debit: preview.value.totals?.debit || 0,
    credit: preview.value.totals?.credit || 0,
  };
});

function unclosedDatesText(days) {
  return (days || [])
    .map((day) => formatDate(typeof day === 'string' ? day : day?.date))
    .filter(Boolean)
    .join('، ');
}

async function loadYears() {
  loading.value = true;
  loadError.value = '';
  try {
    const data = await call('list_fiscal_years', {});
    fiscalData.value = data || { years: [], pending_close_years: [], current_fiscal_year: null };
    const preferred = data?.current_fiscal_year?.year ?? data?.years?.[data.years.length - 1]?.year;
    if (!openingYear.value && preferred) openingYear.value = String(preferred);
  } catch (err) {
    loadError.value = err.message;
    notifyError(err);
  } finally {
    loading.value = false;
  }
}

async function loadOpening() {
  if (!openingYear.value) return;
  loadingOpening.value = true;
  try {
    opening.value = await call('get_fiscal_year_opening_balances', { year: Number(openingYear.value) });
  } catch (err) {
    opening.value = null;
    notifyError(err);
  } finally {
    loadingOpening.value = false;
  }
}

async function openReview(year) {
  previewLoading.value = true;
  preview.value = null;
  checklist.value = null;
  reviewChecked.value = false;
  notes.value = '';
  previewOpen.value = true;
  try {
    const [previewData, checklistData] = await Promise.all([
      call('get_fiscal_year_close_preview', { year }),
      call('get_annual_report', { key: 'year_end_checklist', options: { fiscal_year: year } }).catch(() => null),
    ]);
    preview.value = previewData;
    checklist.value = checklistData;
  } catch (err) {
    previewOpen.value = false;
    notifyError(err);
  } finally {
    previewLoading.value = false;
  }
}

function closeReview() {
  if (closing.value) return;
  previewOpen.value = false;
  preview.value = null;
  checklist.value = null;
  reviewChecked.value = false;
  notes.value = '';
}

function goToCash() {
  closeReview();
  setActiveModule('cash');
}

async function showNextYearOpening(row) {
  openingYear.value = String(Number(row.year) + 1);
  await loadOpening();
}

async function confirmClose() {
  if (!canConfirmClose.value || !preview.value) return;
  closing.value = true;
  try {
    const result = await call('close_fiscal_year', {
      year: preview.value.year,
      notes: notes.value.trim(),
    });
    notifySuccess(result.zero_activity ? ar.fiscalYears.closeZeroSuccess : ar.fiscalYears.closeSuccess);
    previewOpen.value = false;
    preview.value = null;
    reviewChecked.value = false;
    notes.value = '';
    await loadYears();
    const nextYear = result.fiscal_year.year + 1;
    if (fiscalData.value.years?.some((y) => y.year === nextYear)) {
      openingYear.value = String(nextYear);
    }
    await loadOpening();
  } catch (err) {
    notifyError(err);
  } finally {
    closing.value = false;
  }
}

function refreshAll() {
  loadYears();
  loadOpening();
}

onMounted(async () => {
  await loadYears();
  await loadOpening();
});
</script>

<template>
  <section class="view-section fiscal-years-view">
    <PageHeader
      :title="ar.fiscalYears.title"
      :subtitle="ar.fiscalYears.subtitle"
      icon="calendar"
      :loading="loading || previewLoading"
      @refresh="refreshAll"
    />

    <div v-if="loadError" class="alert alert-danger no-print">
      <Icon name="alert" :size="20" />
      <p>{{ loadError }}</p>
      <button type="button" class="btn btn-sm btn-outline" @click="refreshAll">{{ ar.buttons.retry }}</button>
    </div>

    <div v-if="!isOwner" class="alert alert-info no-print">
      <Icon name="shield" :size="20" />
      <p>{{ ar.fiscalYears.ownerOnlyNote }}</p>
    </div>

    <div v-if="fiscalData.pending_close_years.length" class="alert alert-warning no-print">
      <Icon name="alert" :size="20" />
      <div>
        <strong>{{ ar.fiscalYears.dashboardEligible }}:</strong>
        <span>{{ fiscalData.pending_close_years.join('، ') }}</span>
      </div>
    </div>

    <div class="card">
      <div class="card-header">
        <h3 class="card-title">{{ ar.fiscalYears.title }}</h3>
        <span v-if="fiscalData.current_fiscal_year" class="muted-chip">
          {{ ar.fiscalYears.currentFiscalYear }}: {{ fiscalData.current_fiscal_year.year }}
          — {{ fiscalData.current_fiscal_year.status === 'closed' ? ar.fiscalYears.closedStatus : ar.fiscalYears.openStatus }}
        </span>
      </div>
      <div class="card-body card-body-flush">
        <DataTable
          :columns="yearColumns"
          :rows="yearRows"
          row-key="year"
          :loading="loading"
          :empty-text="ar.fiscalYears.noYears"
        >
          <template #cell-year="{ value }">{{ value }}</template>
          <template #cell-status_label="{ row }">
            <span class="badge" :class="row.status === 'closed' ? 'badge-success' : 'badge-warning'">
              {{ row.status_label }}
            </span>
          </template>
          <template #cell-net_result="{ row }">
            <span class="num" :class="{ 'text-danger': Number(row.net_result) < 0 }" dir="ltr">
              {{ formatMoney(row.net_result) }}
            </span>
          </template>
          <template #cell-actions="{ row }">
            <button
              v-if="row.status === 'open'"
              type="button"
              class="btn btn-xs btn-outline"
              :disabled="previewLoading"
              @click="openReview(row.year)"
            >
              {{ ar.fiscalYears.reviewClose }}
            </button>
            <button
              v-else
              type="button"
              class="btn btn-xs btn-outline"
              @click="showNextYearOpening(row)"
            >
              {{ ar.fiscalYears.showOpening }} ({{ Number(row.year) + 1 }})
            </button>
          </template>
        </DataTable>
      </div>
    </div>

    <div class="card">
      <div class="card-header card-header-wrap">
        <div>
          <h3 class="card-title">{{ ar.fiscalYears.openingTitle }}</h3>
          <p class="form-hint">{{ ar.fiscalYears.openingHint }}</p>
        </div>
        <div class="filters-inline">
          <label class="inline-field">
            <span>{{ ar.fiscalYears.year }}</span>
            <select v-model="openingYear" @change="loadOpening">
              <option v-for="row in openingYearOptions" :key="row.year" :value="String(row.year)">
                {{ row.year }}
              </option>
            </select>
          </label>
          <button type="button" class="btn btn-sm btn-outline" :disabled="loadingOpening" @click="loadOpening">
            {{ ar.fiscalYears.showOpening }}
          </button>
        </div>
      </div>
      <div class="card-body card-body-flush">
        <div v-if="opening" class="padded-filters">
          <span class="muted-chip">
            {{ ar.fiscalYears.openingAsOf }}: {{ formatDate(opening.as_of) }}
            | {{ formatDate(opening.year_start) }} — {{ formatDate(opening.year_end) }}
          </span>
        </div>
        <DataTable
          :columns="openingColumns"
          :rows="openingRows"
          row-key="code"
          :loading="loadingOpening"
          :totals="opening ? opening.totals : null"
          :empty-text="ar.fiscalYears.emptyOpening"
        />
      </div>
    </div>

    <Modal
      :open="previewOpen"
      :title="`${ar.fiscalYears.reviewTitle} ${preview?.year ?? ''}`"
      size="xl"
      :persistent="closing"
      @close="closeReview"
    >
      <div v-if="previewLoading" class="loading-panel">
        <span class="spinner" />
        <span>{{ ar.fiscalYears.loading }}</span>
      </div>

      <div v-else-if="preview">
        <div class="alert" :class="preview.already_closed ? 'alert-success' : (preview.can_close ? 'alert-success' : 'alert-warning')">
          <Icon :name="preview.can_close || preview.already_closed ? 'check' : 'alert'" :size="20" />
          <p>
            <template v-if="preview.already_closed">{{ ar.fiscalYears.closedStatus }}</template>
            <template v-else-if="preview.can_close">{{ ar.fiscalYears.eligible }} — {{ ar.fiscalYears.noBlockers }}</template>
            <template v-else>{{ ar.fiscalYears.blockersTitle }}</template>
          </p>
        </div>

        <div v-if="!preview.already_closed && !preview.eligible_to_close" class="alert alert-warning">
          <Icon name="alert" :size="20" />
          <p>{{ ar.fiscalYears.notEligible }} — {{ formatDate(preview.fiscal_year.year_end) }}</p>
        </div>

        <div v-if="!preview.already_closed && (preview.earlier_open_years.length || preview.unclosed_cash_days.length)" class="alert alert-warning">
          <Icon name="alert" :size="20" />
          <div style="flex: 1">
            <strong>{{ ar.fiscalYears.blockersTitle }}:</strong>
            <p v-if="preview.earlier_open_years.length">
              {{ ar.fiscalYears.earlierOpenBlockers }}: {{ preview.earlier_open_years.join('، ') }}
            </p>
            <p v-if="preview.unclosed_cash_days.length">
              {{ ar.fiscalYears.unclosedCashBlockers }}: {{ unclosedDatesText(preview.unclosed_cash_days) }}
            </p>
          </div>
          <button
            v-if="preview.unclosed_cash_days.length"
            type="button"
            class="btn btn-sm btn-primary"
            @click="goToCash"
          >
            {{ ar.buttons.goToCash }}
          </button>
        </div>

        <div class="kv-grid" style="margin-bottom: 16px">
          <div class="kv-item">
            <span class="kv-label">{{ ar.fiscalYears.period }}</span>
            <span class="kv-value">{{ formatDate(preview.fiscal_year.year_start) }} — {{ formatDate(preview.fiscal_year.year_end) }}</span>
          </div>
          <div class="kv-item">
            <span class="kv-label">{{ ar.fiscalYears.revenue }}</span>
            <span class="kv-value num" dir="ltr">{{ formatMoney(preview.total_revenue) }}</span>
          </div>
          <div class="kv-item">
            <span class="kv-label">{{ ar.fiscalYears.expenses }}</span>
            <span class="kv-value num" dir="ltr">{{ formatMoney(preview.total_expenses) }}</span>
          </div>
          <div class="kv-item">
            <span class="kv-label">{{ Number(preview.net_result) < 0 ? ar.fiscalYears.loss : ar.fiscalYears.profit }}</span>
            <span class="kv-value num" :class="{ 'text-danger': Number(preview.net_result) < 0 }" dir="ltr">
              {{ formatMoney(Math.abs(Number(preview.net_result))) }}
            </span>
          </div>
        </div>

        <div v-if="checklist" class="fy-checklist">
          <h4 class="section-subtitle">{{ ar.annual.checklistTitle }}</h4>
          <p class="form-hint">{{ ar.annual.checklistSummaryHint }}</p>
          <div class="kv-grid" style="margin-bottom: 12px">
            <div class="kv-item">
              <span class="kv-label">{{ ar.annual.checklistCanClose }}</span>
              <span class="kv-value">{{ checklist.totals.can_close ? ar.annual.yes : ar.annual.no }}</span>
            </div>
            <div class="kv-item">
              <span class="kv-label">{{ ar.annual.checklistWarnings }}</span>
              <span class="kv-value num" dir="ltr">{{ checklist.totals.warning_count }}</span>
            </div>
            <div class="kv-item">
              <span class="kv-label">{{ ar.annual.checklistBlockers }}</span>
              <span class="kv-value num" dir="ltr">{{ checklist.totals.blocker_count }}</span>
            </div>
          </div>
          <div v-if="checklist.warnings && checklist.warnings.length" class="alert alert-warning">
            <Icon name="alert" :size="20" />
            <div style="flex: 1">
              <strong>{{ ar.annual.checklistWarnings }}:</strong>
              <ul class="fy-checklist-list">
                <li v-for="(item, idx) in checklist.warnings" :key="idx">{{ item }}</li>
              </ul>
            </div>
          </div>
          <div v-if="checklist.system_blockers && checklist.system_blockers.length" class="alert alert-warning">
            <Icon name="alert" :size="20" />
            <div style="flex: 1">
              <strong>{{ ar.annual.checklistBlockers }}:</strong>
              <ul class="fy-checklist-list">
                <li v-for="(item, idx) in checklist.system_blockers" :key="idx">{{ item }}</li>
              </ul>
            </div>
          </div>
          <DataTable
            v-if="checklist.sections && checklist.sections.length"
            compact
            :columns="[
              { key: 'area', label: 'المجال', width: '140px' },
              { key: 'item', label: 'البند', width: '200px' },
              { key: 'status_ar', label: 'الحالة', width: '120px' },
              { key: 'details', label: 'التفاصيل' },
            ]"
            :rows="checklist.sections[0].rows || []"
            :row-key="(row, idx) => idx"
          />
        </div>

        <h4 class="section-subtitle">{{ ar.fiscalYears.closingJournalTitle }}</h4>
        <div v-if="!preview.closing_journal_required" class="alert alert-info">
          <Icon name="info" :size="20" />
          <p>{{ ar.fiscalYears.closingJournalNone }}</p>
        </div>
        <DataTable
          v-else
          compact
          :columns="closingColumns"
          :rows="preview.closing_lines"
          :row-key="(row, idx) => idx"
          :totals="closingTotals"
          :total-label="ar.fields.total"
        />

        <div class="alert alert-info" style="margin-top: 16px">
          <Icon name="info" :size="20" />
          <div>
            <strong>{{ ar.fiscalYears.effectTitle }}:</strong>
            <p>{{ ar.fiscalYears.effectLock }}</p>
            <p>{{ ar.fiscalYears.effectCarry }}</p>
            <p>{{ ar.fiscalYears.effectNoSideEffects }}</p>
          </div>
        </div>

        <p class="form-hint">{{ ar.fiscalYears.reviewHint }}</p>

        <template v-if="isOwner && preview.can_close">
          <div class="form-field">
            <label for="fy-close-notes">{{ ar.fiscalYears.notes }}</label>
            <textarea id="fy-close-notes" v-model="notes" rows="2" maxlength="500" />
          </div>
          <label class="checkbox-inline" style="margin-top: 12px">
            <input v-model="reviewChecked" type="checkbox" />
            <span>{{ ar.fiscalYears.confirmReview }}</span>
          </label>
        </template>
        <p v-else-if="!isOwner" class="form-hint">{{ ar.fiscalYears.ownerOnlyNote }}</p>
      </div>

      <template #footer>
        <button type="button" class="btn btn-outline" :disabled="closing" @click="closeReview">
          {{ ar.buttons.cancel }}
        </button>
        <button
          v-if="isOwner && preview?.can_close"
          type="button"
          class="btn btn-primary"
          :disabled="!canConfirmClose"
          @click="confirmClose"
        >
          <Icon name="lock" :size="17" />
          <span>{{ closing ? ar.messages.loading : ar.fiscalYears.confirmCloseBtn }}</span>
        </button>
      </template>
    </Modal>
  </section>
</template>
