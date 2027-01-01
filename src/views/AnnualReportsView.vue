<script setup>
import { computed, nextTick, onMounted, ref } from 'vue';
import { call } from '../api/bridge.js';
import { ar } from '../i18n/ar.js';
import { downloadCsv, formatDate, formatMoney, formatNumber, todayIso } from '../utils/format.js';
import { buildAnnualReportCsv, formatAnnualCell } from '../utils/reportUtils.js';
import { printReportOnly } from '../utils/print.js';
import { businessName, notifyError, notifySuccess } from '../stores/app.js';
import DataTable from '../components/DataTable.vue';
import Icon from '../components/Icon.vue';

const registry = ref({ landing: null, reports: [], groups: [] });
const fiscalYears = ref([]);
const selectedYear = ref('');
const selectedKey = ref('annual_summary');
const selectedAccount = ref('');
const accounts = ref([]);

const loading = ref(false);
const report = ref(null);
const reportError = ref('');
const packageReports = ref(null);
const packageMode = ref(false);
const loadingPackage = ref(false);

const groups = computed(() => {
  const reports = registry.value.reports || [];
  return (registry.value.groups || []).map((group) => ({
    ...group,
    items: reports.filter((item) => item.group === group.key),
  })).filter((group) => group.items.length);
});

const selectedMeta = computed(() => {
  if (selectedKey.value === 'annual_summary') return registry.value.landing;
  return (registry.value.reports || []).find((item) => item.key === selectedKey.value) || null;
});

const displayReports = computed(() => {
  if (packageMode.value && packageReports.value) {
    return [packageReports.value.summary, ...(packageReports.value.reports || [])].filter(Boolean);
  }
  return report.value ? [report.value] : [];
});

const reportRangeLabel = computed(() => {
  const period = report.value?.period;
  if (!period) return '';
  return `${formatDate(period.from)} — ${formatDate(period.to)}`;
});

async function loadRegistry() {
  try {
    const data = await call('get_annual_report_list');
    if (data) registry.value = data;
  } catch {
    // Keep the built-in fallback empty; report request will show an error.
  }
}

async function loadFiscalYears() {
  try {
    const data = await call('list_fiscal_years', {});
    fiscalYears.value = Array.isArray(data?.years) ? data.years : [];
    if (!selectedYear.value) {
      const preferred = data?.current_fiscal_year?.year ?? fiscalYears.value[fiscalYears.value.length - 1]?.year;
      if (preferred) selectedYear.value = String(preferred);
    }
  } catch {
    fiscalYears.value = [];
  }
}

async function loadAccounts() {
  try {
    const list = await call('get_accounts', {});
    accounts.value = Array.isArray(list) ? list.map((a) => ({ code: a.code, name_ar: a.name_ar })) : [];
  } catch {
    accounts.value = [];
  }
}

async function loadReport() {
  if (!selectedYear.value) return;
  loading.value = true;
  reportError.value = '';
  try {
    const options = { fiscal_year: Number(selectedYear.value) };
    if (selectedKey.value === 'general_ledger' && selectedAccount.value) {
      options.account_code = selectedAccount.value;
    }
    report.value = await call('get_annual_report', { key: selectedKey.value, options });
  } catch (err) {
    report.value = null;
    reportError.value = err.message;
    notifyError(err);
  } finally {
    loading.value = false;
  }
}

function selectReport(key) {
  packageMode.value = false;
  packageReports.value = null;
  selectedKey.value = key;
  selectedAccount.value = '';
  loadReport();
}

function goSummary() {
  selectReport('annual_summary');
}

function onYearChange() {
  packageMode.value = false;
  packageReports.value = null;
  loadReport();
}

function onAccountChange() {
  loadReport();
}

function kpiText(item) {
  if (item.kind === 'money') return formatMoney(item.value);
  if (item.kind === 'number') return formatNumber(item.value, 2);
  if (item.kind === 'percent') return `${formatNumber(item.value, 2)}%`;
  return item.value ?? '—';
}

function kpiNumeric(item) {
  return ['money', 'number', 'percent'].includes(item.kind);
}

function sectionColumns(sec) {
  return (sec.columns || []).map((col) => {
    const numeric = ['money', 'number', 'percent'].includes(col.kind);
    const longText = ['formula', 'sources', 'explanation', 'warning', 'details', 'notes', 'description', 'check'].includes(col.key)
      || col.label.length > 18;
    return {
      key: col.key,
      label: col.label,
      numeric,
      align: numeric ? 'left' : 'right',
      negativeRed: col.kind === 'money',
      minWidth: longText ? '220px' : undefined,
      format: (value) => formatAnnualCell(col, value),
    };
  });
}

function sectionTotals(sec) {
  if (!sec.totals || typeof sec.totals !== 'object') return null;
  const totals = {};
  let hasAny = false;
  for (const col of sec.columns || []) {
    if (sec.totals[col.key] !== undefined && sec.totals[col.key] !== null) {
      totals[col.key] = sec.totals[col.key];
      hasAny = true;
    }
  }
  return hasAny ? totals : null;
}

function chartBars(sec) {
  if (!sec.chart || !Array.isArray(sec.rows) || !sec.rows.length) return [];
  const chart = sec.chart;
  const labelCol = (sec.columns || []).find((c) => c.key === chart.labelKey);
  const valueCol = (sec.columns || []).find((c) => c.key === chart.valueKey);
  const values = sec.rows.map((row) => Number(row[chart.valueKey] ?? 0));
  const max = Math.max(1, ...values.map((v) => Math.abs(v)));
  return sec.rows.map((row, index) => {
    const value = values[index];
    return {
      id: `${sec.key}-${chart.valueKey}-${index}`,
      label: labelCol ? formatAnnualCell(labelCol, row[chart.labelKey]) : String(row[chart.labelKey] ?? ''),
      text: valueCol?.kind === 'money' ? formatMoney(value) : formatNumber(value, 2),
      width: Math.max(2, (Math.abs(value) / max) * 100),
      negative: value < 0,
    };
  });
}

function exportCsv() {
  if (!report.value) return;
  const filename = `${report.value.key}-${report.value.fiscal_year}.csv`;
  const csv = buildAnnualReportCsv(report.value, businessName.value, reportRangeLabel.value);
  downloadCsv(filename, csv);
  notifySuccess(ar.annual.csvExported);
}

function printReport() {
  printReportOnly();
}

async function printPackage() {
  if (!selectedYear.value || loadingPackage.value) return;
  loadingPackage.value = true;
  try {
    const data = await call('get_annual_package', { fiscal_year: Number(selectedYear.value) });
    packageReports.value = data;
    packageMode.value = true;
    await nextTick();
    window.addEventListener('afterprint', () => { packageMode.value = false; }, { once: true });
    printReportOnly();
  } catch (err) {
    notifyError(err);
  } finally {
    loadingPackage.value = false;
  }
}

onMounted(async () => {
  await Promise.all([loadRegistry(), loadFiscalYears(), loadAccounts()]);
  await loadReport();
});
</script>

<template>
  <div class="annual-toolbar card no-print">
    <div class="card-body">
      <div class="filters-between">
        <div class="filters-inline">
          <label class="inline-field">
            <span>{{ ar.annual.fiscalYear }}:</span>
            <select v-model="selectedYear" @change="onYearChange">
              <option v-for="fy in fiscalYears" :key="fy.year" :value="String(fy.year)">
                {{ fy.year }} — {{ fy.status === 'closed' ? ar.fiscalYears.closedStatus : ar.fiscalYears.openStatus }}
              </option>
            </select>
          </label>
          <label v-if="selectedKey === 'general_ledger'" class="inline-field">
            <span>{{ ar.annual.selectAccount }}:</span>
            <select v-model="selectedAccount" @change="onAccountChange">
              <option value="">{{ ar.annual.allAccounts }}</option>
              <option v-for="acc in accounts" :key="acc.code" :value="acc.code">{{ acc.code }} — {{ acc.name_ar }}</option>
            </select>
          </label>
        </div>
        <div class="report-actions">
          <button v-if="packageMode" type="button" class="btn btn-outline" @click="packageMode = false">
            <span>{{ ar.annual.backToReport }}</span>
          </button>
          <button type="button" class="btn btn-outline" :disabled="!report || loading || packageMode" @click="exportCsv">
            <Icon name="download" :size="17" />
            <span>{{ ar.annual.exportCsv }}</span>
          </button>
          <button type="button" class="btn btn-outline" :disabled="loadingPackage || loading" @click="printPackage">
            <Icon name="print" :size="17" />
            <span>{{ loadingPackage ? ar.annual.loadingPackage : ar.annual.printPackage }}</span>
          </button>
          <button type="button" class="btn btn-primary" :disabled="!report || loading || packageMode" @click="printReport">
            <Icon name="print" :size="17" />
            <span>{{ ar.annual.printReport }}</span>
          </button>
        </div>
      </div>

      <div class="annual-picker">
        <button
          type="button"
          class="report-chip"
          :class="{ active: selectedKey === 'annual_summary' }"
          @click="goSummary"
        >
          {{ registry.landing?.title_ar || ar.annual.packageTitle }}
        </button>
        <div v-for="group in groups" :key="group.key" class="report-group">
          <h4 class="report-group-title">{{ group.title_ar }}</h4>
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

  <div v-if="reportError" class="alert alert-danger no-print">
    <Icon name="alert" :size="20" />
    <p>{{ reportError }}</p>
    <button type="button" class="btn btn-sm btn-outline" @click="loadReport">{{ ar.buttons.retry }}</button>
  </div>

  <div v-if="loading && !packageMode" class="loading-panel no-print">
    <span class="spinner" />
    <span>{{ ar.annual.loading }}</span>
  </div>

  <div v-if="displayReports.length" class="report-print-area annual-report-print">
    <article v-for="(rep, repIndex) in displayReports" :key="`${rep.key}-${repIndex}`" class="annual-report-paper">
      <div class="report-head">
        <div class="report-head-brand">
          <strong>{{ businessName }}</strong>
          <span>{{ ar.app.name }}</span>
        </div>
        <h2 class="report-title">{{ rep.title_ar }}</h2>
        <div class="report-meta">
          <span>{{ ar.annual.periodLabel }}: {{ formatDate(rep.period?.from) }} — {{ formatDate(rep.period?.to) }}</span>
          <span>{{ ar.annual.fiscalYear }}: {{ rep.fiscal_year }}</span>
          <span>{{ rep.status_ar }}</span>
          <span>{{ rep.is_partial ? ar.annual.periodPartial : ar.annual.periodFull }}</span>
          <span>{{ ar.annual.printDateLabel }}: {{ formatDate(todayIso()) }}</span>
          <span>{{ ar.annual.currencyLabel }}: {{ ar.app.currencySymbol }}</span>
        </div>
      </div>

      <div v-if="rep.warnings && rep.warnings.length" class="annual-warnings">
        <div class="annual-warnings-head">
          <Icon name="alert" :size="18" />
          <strong>{{ ar.annual.warningsTitle }}</strong>
        </div>
        <ul>
          <li v-for="(warning, wIdx) in rep.warnings" :key="wIdx">{{ warning }}</li>
        </ul>
      </div>

      <div v-if="rep.key === 'annual_summary' && !packageMode" class="annual-report-cards no-print">
        <button
          v-for="item in registry.reports || []"
          :key="item.key"
          type="button"
          class="annual-report-card"
          @click="selectReport(item.key)"
        >
          <span>{{ item.title_ar }}</span>
        </button>
      </div>

      <div v-if="rep.kpis && rep.kpis.length" class="report-totals-grid annual-kpis">
        <div v-for="item in rep.kpis" :key="item.key" class="report-total-tile">
          <span class="report-total-label">{{ item.label }}</span>
          <strong v-if="kpiNumeric(item)" class="report-total-value num" dir="ltr">{{ kpiText(item) }}</strong>
          <span v-else class="annual-kpi-text">{{ kpiText(item) }}</span>
        </div>
      </div>

      <div v-if="rep.ratios && rep.ratios.length && rep.key !== 'annual_summary'" class="annual-ratios-block">
        <h3 class="section-subtitle">{{ ar.annual.ratiosTitle }}</h3>
        <div class="annual-ratios-grid">
          <div
            v-for="ratio in rep.ratios"
            :key="ratio.key"
            class="annual-ratio-card"
            :class="{ 'is-unavailable': !ratio.available }"
          >
            <div class="annual-ratio-head">
              <strong>{{ ratio.name_ar }}</strong>
              <span class="badge" :class="ratio.available ? 'badge-success' : 'badge-warning'">{{ ratio.status_ar }}</span>
            </div>
            <div class="annual-ratio-result num" :class="{ 'text-danger': ratio.available && Number(ratio.result) < 0 }" dir="ltr">
              {{ ratio.available ? ratio.result_text : ar.annual.ratiosStatusUnavailable }}
            </div>
            <div class="annual-ratio-row">
              <span class="annual-ratio-label">{{ ar.annual.ratiosFormula }}</span>
              <span>{{ ratio.formula_ar }}</span>
            </div>
            <div class="annual-ratio-row">
              <span class="annual-ratio-label">{{ ar.annual.ratiosSources }}</span>
              <span>{{ ratio.sources_ar }}</span>
            </div>
            <div class="annual-ratio-row">
              <span class="annual-ratio-label">{{ ar.annual.ratiosExplanation }}</span>
              <span>{{ ratio.explanation_ar }}</span>
            </div>
            <div v-if="!ratio.available" class="annual-ratio-row">
              <span class="annual-ratio-label">سبب عدم الإتاحة</span>
              <span>{{ ratio.unavailable_reason_ar }}</span>
            </div>
            <div class="annual-ratio-warning">
              <Icon name="alert" :size="16" />
              <span>{{ ratio.warning_ar }}</span>
            </div>
          </div>
        </div>

        <div v-if="rep.auxiliary_proxy" class="annual-proxy-card">
          <h4>{{ ar.annual.auxiliaryProxyTitle }}</h4>
          <div class="annual-ratio-result num" dir="ltr">
            {{ rep.auxiliary_proxy.available ? rep.auxiliary_proxy.result_text : ar.annual.ratiosStatusUnavailable }}
          </div>
          <p><strong>{{ ar.annual.ratiosFormula }}:</strong> {{ rep.auxiliary_proxy.formula_ar }}</p>
          <p><strong>{{ ar.annual.ratiosSources }}:</strong> {{ rep.auxiliary_proxy.sources_ar }}</p>
          <p v-if="rep.auxiliary_proxy.unavailable_reason_ar">{{ rep.auxiliary_proxy.unavailable_reason_ar }}</p>
          <p class="annual-ratio-warning"><strong>{{ ar.annual.ratiosWarning }}:</strong> {{ rep.auxiliary_proxy.warning_ar }}</p>
          <p class="form-hint">{{ ar.annual.auxiliaryProxyNote }}</p>
        </div>
      </div>

      <div
        v-for="sec in rep.sections || []"
        :key="sec.key"
        class="annual-section"
        :class="{ 'annual-ratios-table': rep.ratios && rep.ratios.length && sec.key === 'annual_ratios' }"
      >
        <h3 class="section-subtitle">{{ sec.title_ar }}</h3>
        <p v-if="sec.notes_ar" class="annual-section-note">{{ sec.notes_ar }}</p>

        <template v-if="!(rep.ratios && rep.ratios.length && sec.key === 'annual_ratios')">
          <div v-if="sec.chart && chartBars(sec).length" class="annual-chart">
            <div v-for="bar in chartBars(sec)" :key="bar.id" class="annual-chart-row">
              <span class="annual-chart-label">{{ bar.label }}</span>
              <div class="annual-chart-track">
                <div
                  class="annual-chart-bar"
                  :class="{ 'is-negative': bar.negative }"
                  :style="{ width: `${bar.width}%` }"
                />
              </div>
              <span class="annual-chart-value num" dir="ltr">{{ bar.text }}</span>
            </div>
          </div>

          <DataTable
            :columns="sectionColumns(sec)"
            :rows="sec.rows || []"
            :row-key="(row, idx) => `${sec.key}-${idx}`"
            :totals="sectionTotals(sec)"
            :total-label="ar.annual.totalRow"
            :empty-text="ar.annual.emptySections"
            compact
          />
        </template>
      </div>

      <div v-if="rep.notes_ar" class="report-notes annual-report-notes">
        <Icon name="info" :size="18" />
        <p>{{ rep.notes_ar }}</p>
      </div>

      <div class="report-footer">
        <span>{{ ar.annual.reportFooter }}</span>
        <span class="num" dir="ltr">{{ rep.fiscal_year }}</span>
      </div>
    </article>
  </div>
</template>
