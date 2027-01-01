<script setup>
import { ref, computed, onMounted, watch } from 'vue';
import { call } from '../api/bridge.js';
import { ar } from '../i18n/ar.js';
import { downloadCsv, formatDate, formatMoney, formatNumber, resolvePresetRange, todayIso } from '../utils/format.js';
import {
  buildReportCsv,
  formatReportCell,
  isReportLtrColumn,
  isReportMoneyColumn,
  reportScalarTotals,
} from '../utils/reportUtils.js';
import { printReportOnly } from '../utils/print.js';
import { appState, businessName, notifyError, notifySuccess } from '../stores/app.js';
import PageHeader from '../components/PageHeader.vue';
import DataTable from '../components/DataTable.vue';
import DateFilters from '../components/DateFilters.vue';
import Icon from '../components/Icon.vue';
import AnnualReportsView from './AnnualReportsView.vue';

const activeTab = ref('periodic');

const REPORT_GROUPS = [
  {
    label: 'المبيعات والمشتريات',
    keys: ['daily_sales', 'monthly_sales', 'sales_breakdown', 'purchases', 'supplier_purchases', 'inventory_purchases', 'wastage'],
  },
  {
    label: 'المصروفات والسحوبات والتمويل',
    keys: ['expenses', 'owner_withdrawals', 'family_withdrawals', 'funding'],
  },
  {
    label: 'الالتزامات والنقدية',
    keys: ['liabilities', 'creditor_statement', 'cash_flow', 'cash_reconciliation'],
  },
  {
    label: 'القوائم المالية',
    keys: ['profit_and_loss', 'financial_position'],
  },
];

const FALLBACK_LIST = [
  { key: 'daily_sales', title_ar: 'تقرير المبيعات اليومي' },
  { key: 'monthly_sales', title_ar: 'تقرير المبيعات الشهري' },
  { key: 'sales_breakdown', title_ar: 'تفصيل المبيعات' },
  { key: 'purchases', title_ar: 'تقرير المشتريات' },
  { key: 'supplier_purchases', title_ar: 'ملخص مشتريات الموردين' },
  { key: 'expenses', title_ar: 'تقرير المصروفات' },
  { key: 'owner_withdrawals', title_ar: 'تقرير سحوبات المالك' },
  { key: 'family_withdrawals', title_ar: 'تقرير سحوبات العائلة' },
  { key: 'funding', title_ar: 'تقرير التمويل والدعم' },
  { key: 'liabilities', title_ar: 'تقرير الالتزامات والديون' },
  { key: 'creditor_statement', title_ar: 'كشف حساب دائن' },
  { key: 'cash_flow', title_ar: 'تقرير تدفق النقدية' },
  { key: 'cash_reconciliation', title_ar: 'تقرير التسوية النقدية' },
  { key: 'profit_and_loss', title_ar: 'قائمة الدخل والأرباح والخسائر' },
  { key: 'financial_position', title_ar: 'المركز المالي' },
  { key: 'inventory_purchases', title_ar: 'تقرير المخزون والمشتريات' },
  { key: 'wastage', title_ar: 'تقرير الهالك والفاقد' },
];

const reportList = ref(FALLBACK_LIST);
const selectedKey = ref('daily_sales');
const range = ref({ preset: 'month', ...resolvePresetRange('month') });
const rangeTouched = ref(false);
const creditors = ref([]);
const selectedCreditor = ref('');
const fiscalYears = ref([]);
const selectedFiscalYear = ref('');

const loading = ref(false);
const report = ref(null);
const reportError = ref('');

const groups = computed(() => {
  const byKey = new Map(reportList.value.map((r) => [r.key, r]));
  const grouped = REPORT_GROUPS.map((g) => ({
    label: g.label,
    items: g.keys.map((k) => byKey.get(k)).filter(Boolean),
  })).filter((g) => g.items.length);
  const knownKeys = new Set(REPORT_GROUPS.flatMap((g) => g.keys));
  const extra = reportList.value.filter((r) => !knownKeys.has(r.key));
  if (extra.length) grouped.push({ label: 'تقارير أخرى', items: extra });
  return grouped;
});

const selectedMeta = computed(() => reportList.value.find((r) => r.key === selectedKey.value));

const tableColumns = computed(() => {
  if (!report.value) return [];
  return report.value.columns.map((col) => {
    const ltr = isReportLtrColumn(report.value.key, col.key);
    return {
      key: col.key,
      label: col.label,
      numeric: ltr,
      type: isReportMoneyColumn(col.key) ? 'money' : undefined,
      align: ltr ? 'left' : 'right',
      minWidth: ['description', 'notes', 'party'].includes(col.key) ? '160px' : undefined,
      format: (value) => formatReportCell(report.value.key, col.key, value),
    };
  });
});

const matchingTotals = computed(() => {
  if (!report.value?.totals) return null;
  const result = {};
  let hasAny = false;
  for (const col of report.value.columns) {
    if (report.value.totals[col.key] !== undefined && report.value.totals[col.key] !== null) {
      result[col.key] = report.value.totals[col.key];
      hasAny = true;
    }
  }
  return hasAny ? result : null;
});

const scalarTotals = computed(() => reportScalarTotals(report.value));

const TOTAL_TONES = {
  revenue: 'tone-positive',
  gross_profit: 'tone-positive',
  cogs: 'tone-warning',
  expenses: 'tone-warning',
  net: 'tone-accent',
  net_income: 'tone-accent',
};

function totalTone(item) {
  if (item.isFlag) return 'tone-flag';
  if ((item.key === 'net' || item.key === 'net_income') && Number(item.value) < 0) return 'tone-negative';
  return TOTAL_TONES[item.key] || 'tone-default';
}

const purchasedDuringPeriod = computed(() => {
  const list = report.value?.totals?.purchased_during_period;
  return Array.isArray(list) ? list : [];
});

const purchasedTotalAmount = computed(() =>
  purchasedDuringPeriod.value.reduce((s, item) => s + Number(item.amount || 0), 0),
);

const rangeLabel = computed(() => {
  const from = report.value?.period?.from || range.value.from;
  const to = report.value?.period?.to || range.value.to;
  return `${formatDate(from)} — ${formatDate(to)}`;
});

async function loadReportList() {
  try {
    const list = await call('get_report_list');
    if (Array.isArray(list) && list.length) reportList.value = list;
  } catch {
    // Use built-in report titles fallback.
  }
}

async function loadFiscalYears() {
  try {
    const data = await call('list_fiscal_years', {});
    fiscalYears.value = Array.isArray(data?.years) ? data.years : [];
  } catch {
    fiscalYears.value = [];
  }
}

async function loadReport() {
  if (!range.value.from || !range.value.to || range.value.from > range.value.to) {
    notifyError(ar.messages.dateRangeInvalid);
    return;
  }
  loading.value = true;
  reportError.value = '';
  try {
    const options = {
      preset: range.value.preset,
      from: range.value.from,
      to: range.value.to,
      range: { from: range.value.from, to: range.value.to },
    };
    if (selectedFiscalYear.value) {
      options.fiscal_year = Number(selectedFiscalYear.value);
    }
    if (selectedKey.value === 'creditor_statement') {
      options.creditor_name = selectedCreditor.value;
    }
    report.value = await call('get_report', { key: selectedKey.value, options });
    if (Array.isArray(report.value?.meta?.creditors)) {
      creditors.value = report.value.meta.creditors;
    }
  } catch (err) {
    report.value = null;
    reportError.value = err.message;
    notifyError(err);
  } finally {
    loading.value = false;
  }
}

function selectReport(key) {
  if (selectedKey.value === key && report.value) return;
  selectedKey.value = key;
  if (key !== 'creditor_statement') selectedCreditor.value = '';
  loadReport();
}

function onCreditorChange() {
  loadReport();
}

function onRangeChange(next) {
  rangeTouched.value = true;
  selectedFiscalYear.value = '';
  range.value = next;
  loadReport();
}

function onFiscalYearChange() {
  if (!selectedFiscalYear.value) {
    loadReport();
    return;
  }
  const fy = fiscalYears.value.find((row) => String(row.year) === String(selectedFiscalYear.value));
  if (!fy) return;
  rangeTouched.value = true;
  range.value = { preset: 'custom', from: fy.year_start, to: fy.year_end };
  loadReport();
}

// The range is computed before settings finish loading; re-anchor the default
// month preset once the real accounting start date is known.
watch(
  () => appState.settingsLoaded,
  (loaded) => {
    if (!loaded || rangeTouched.value || range.value.preset !== 'month') return;
    range.value = { preset: 'month', ...resolvePresetRange('month') };
    loadReport();
  },
);

function printReport() {
  printReportOnly();
}

function exportCsv() {
  if (!report.value) return;
  const filename = `${report.value.key}-${range.value.from}-${range.value.to}.csv`;
  const csv = buildReportCsv(report.value, businessName.value, rangeLabel.value);
  downloadCsv(filename, csv);
  notifySuccess('تم تصدير التقرير بصيغة ملف جدول بيانات يدعم العربية');
}

onMounted(async () => {
  await Promise.all([loadReportList(), loadFiscalYears()]);
  await loadReport();
});
</script>

<template>
  <section class="view-section reports-view">
    <PageHeader
      :title="activeTab === 'annual' ? ar.annual.packageTitle : ar.reports.title"
      :subtitle="activeTab === 'annual' ? ar.annual.packageSubtitle : ar.reports.subtitle"
      icon="reports"
      :loading="loading"
      @refresh="loadReport"
    />

    <div class="reports-tabs no-print">
      <button
        type="button"
        class="reports-tab"
        :class="{ active: activeTab === 'periodic' }"
        @click="activeTab = 'periodic'"
      >
        {{ ar.annual.tabPeriodic }}
      </button>
      <button
        type="button"
        class="reports-tab"
        :class="{ active: activeTab === 'annual' }"
        @click="activeTab = 'annual'"
      >
        {{ ar.annual.tabAnnual }}
      </button>
    </div>

    <template v-if="activeTab === 'periodic'">
    <div class="reports-picker card no-print">
      <div class="card-body">
        <div class="report-groups">
          <div v-for="group in groups" :key="group.label" class="report-group">
            <h4 class="report-group-title">{{ group.label }}</h4>
            <div class="report-group-btns">
              <button
                v-for="item in group.items"
                :key="item.key"
                type="button"
                class="report-chip"
                :class="{ active: selectedKey === item.key }"
                @click="selectReport(item.key)"
              >
                {{ item.title_ar }}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>

    <div class="card no-print">
      <div class="card-body">
        <div class="filters-between">
          <div class="filters-inline">
            <DateFilters :model-value="range" @update:model-value="range = $event" @change="onRangeChange" />
            <label class="inline-field">
              <span>{{ ar.reports.fiscalYear }}:</span>
              <select v-model="selectedFiscalYear" @change="onFiscalYearChange">
                <option value="">{{ ar.reports.allYears }}</option>
                <option v-for="fy in fiscalYears" :key="fy.year" :value="String(fy.year)">
                  {{ fy.year }} — {{ fy.status === 'closed' ? ar.fiscalYears.closedStatus : ar.fiscalYears.openStatus }}
                </option>
              </select>
            </label>
            <label v-if="selectedKey === 'creditor_statement'" class="inline-field">
              <span>{{ ar.reports.selectCreditor }}:</span>
              <select v-model="selectedCreditor" @change="onCreditorChange">
                <option value="">{{ ar.reports.allCreditors }}</option>
                <option v-for="name in creditors" :key="name" :value="name">{{ name }}</option>
              </select>
            </label>
          </div>
          <div class="report-actions">
            <button type="button" class="btn btn-outline" :disabled="!report || loading" @click="exportCsv">
              <Icon name="download" :size="17" />
              <span>{{ ar.buttons.exportCsv }}</span>
            </button>
            <button type="button" class="btn btn-primary" :disabled="!report || loading" @click="printReport">
              <Icon name="print" :size="17" />
              <span>{{ ar.buttons.print }}</span>
            </button>
          </div>
        </div>
      </div>
    </div>

    <div v-if="reportError" class="alert alert-danger no-print">
      <Icon name="alert" :size="20" />
      <p>{{ reportError }}</p>
      <button type="button" class="btn btn-sm btn-outline" @click="loadReport">{{ ar.buttons.retry }}</button>
    </div>

    <div v-if="loading && !report" class="loading-panel no-print">
      <span class="spinner" />
      <span>{{ ar.messages.loading }}</span>
    </div>

    <div v-if="report" class="report-print-area card" :class="{ 'is-refreshing': loading }">
      <div class="report-head">
        <div class="report-head-brand">
          <strong>{{ businessName }}</strong>
          <span>{{ ar.app.name }}</span>
        </div>
        <h2 class="report-title">{{ report.title_ar || selectedMeta?.title_ar }}</h2>
        <div class="report-meta">
          <span>الفترة: من {{ formatDate(report.period?.from || range.from) }} إلى {{ formatDate(report.period?.to || range.to) }}</span>
          <span v-if="report.fiscal_year">{{ ar.reports.fiscalYear }}: {{ report.fiscal_year }}</span>
          <span>{{ ar.reports.printDate }}: {{ formatDate(todayIso()) }}</span>
          <span>العملة: الشيكل ({{ ar.app.currencySymbol }})</span>
        </div>
      </div>

      <div v-if="report.notes_ar" class="report-notes">
        <Icon name="info" :size="18" />
        <p>{{ report.notes_ar }}</p>
      </div>

      <div v-if="scalarTotals.length" class="report-totals-grid">
        <div
          v-for="item in scalarTotals"
          :key="item.key"
          class="report-total-tile"
          :class="[totalTone(item), { 'is-flag': item.isFlag }]"
        >
          <span class="report-total-label">{{ item.label }}</span>
          <span
            v-if="item.isFlag"
            class="badge"
            :class="item.key === 'equation_balanced' && report.totals.equation_balanced ? 'badge-success' : 'badge-danger'"
          >{{ item.text }}</span>
          <strong v-else class="report-total-value num" dir="ltr">{{ item.text }}</strong>
        </div>
      </div>

      <DataTable
        :columns="tableColumns"
        :rows="report.rows"
        :row-key="(row, idx) => idx"
        :totals="matchingTotals"
        total-label="الإجمالي"
        :empty-text="ar.messages.emptyFiltered"
      />

      <div v-if="purchasedDuringPeriod.length" class="report-sub-table">
        <h3 class="section-subtitle">{{ ar.reports.purchasedByItemTitle }}</h3>
        <DataTable
          compact
          :columns="[
            { key: 'party', label: ar.fields.itemName },
            { key: 'quantity', label: ar.fields.quantity, type: 'number', maxDigits: 3 },
            { key: 'amount', label: ar.fields.total, type: 'money', strong: true },
          ]"
          :rows="purchasedDuringPeriod"
          :row-key="(row, idx) => idx"
          :totals="{ quantity: purchasedDuringPeriod.reduce((s, r) => s + Number(r.quantity || 0), 0), amount: purchasedTotalAmount }"
        />
      </div>

      <div class="report-footer">
        <span>أُنشئ هذا التقرير تلقائياً من السجلات المحاسبية المعتمدة في قاعدة البيانات المحلية.</span>
        <span class="num" dir="ltr">{{ formatNumber(report.rows.length, 0) }}</span>
      </div>
    </div>
    </template>
    <AnnualReportsView v-else />
  </section>
</template>
