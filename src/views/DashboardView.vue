<script setup>
import { ref, computed, onMounted } from 'vue';
import { call } from '../api/bridge.js';
import { ar } from '../i18n/ar.js';
import { formatDate, formatMoney, todayIso } from '../utils/format.js';
import { setActiveModule, notifyError, defaultEntryDate, startDate } from '../stores/app.js';
import PageHeader from '../components/PageHeader.vue';
import StatCard from '../components/StatCard.vue';
import Icon from '../components/Icon.vue';

const loading = ref(false);
const data = ref(null);
const selectedDate = ref(defaultEntryDate());
const loadError = ref('');

async function loadDashboard() {
  loading.value = true;
  loadError.value = '';
  try {
    data.value = await call('get_dashboard', { date: selectedDate.value });
  } catch (err) {
    loadError.value = err.message;
    notifyError(err);
  } finally {
    loading.value = false;
  }
}

const cashDifference = computed(() => {
  if (!data.value || data.value.actual_cash_balance === null || data.value.actual_cash_balance === undefined) return null;
  return Number(data.value.expected_cash_balance) - Number(data.value.actual_cash_balance);
});

const actualCashCardValue = computed(() => {
  if (!data.value || data.value.actual_cash_balance === null || data.value.actual_cash_balance === undefined) {
    return ar.dashboard.actualNotClosed;
  }
  return data.value.actual_cash_balance;
});

const actualCashSubtitle = computed(() => {
  if (!data.value) return '';
  if (data.value.actual_cash_as_of) {
    return `${ar.dashboard.lastCloseAsOf} ${formatDate(data.value.actual_cash_as_of)}`;
  }
  if (data.value.last_cash_close_date && data.value.last_closing_method === 'derived') {
    return `${ar.dashboard.lastDerivedCloseAsOf} ${formatDate(data.value.last_cash_close_date)}`;
  }
  return ar.dashboard.noClosedSession;
});

const unclosedCashDays = computed(() => data.value?.unclosed_cash_days || []);
function unclosedDatesText(days) {
  return (days || []).map((d) => formatDate(typeof d === 'string' ? d : d?.date)).filter(Boolean).join('، ');
}

const fiscalYearsPending = computed(() => data.value?.fiscal_years_pending_close || []);
function fiscalStatusLabel(fy) {
  if (!fy) return '';
  return fy.status === 'closed' ? ar.fiscalYears.closedStatus : ar.fiscalYears.openStatus;
}

onMounted(loadDashboard);
</script>

<template>
  <section class="view-section">
    <PageHeader
      :title="ar.dashboard.title"
      :subtitle="ar.dashboard.subtitle"
      icon="dashboard"
      :loading="loading"
      :on-refresh="loadDashboard"
      @refresh="loadDashboard"
    >
      <template #actions>
        <label class="inline-field">
          <span>{{ ar.dashboard.asOfDate }}</span>
          <input v-model="selectedDate" type="date" dir="ltr" :min="startDate" @change="loadDashboard" />
        </label>
      </template>
    </PageHeader>

    <div v-if="loadError" class="alert alert-danger no-print">
      <Icon name="alert" :size="20" />
      <p>{{ loadError }}</p>
      <button type="button" class="btn btn-sm btn-outline" @click="loadDashboard">{{ ar.buttons.retry }}</button>
    </div>

    <div v-if="!data && loading" class="loading-panel">
      <span class="spinner" />
      <span>{{ ar.messages.loading }}</span>
    </div>

    <template v-if="data">
      <div v-if="data.unclosed_cash_count > 0" class="alert alert-warning no-print">
        <Icon name="alert" :size="20" />
        <div style="flex: 1">
          <strong>{{ ar.cash.unclosedTitle }}:</strong>
          <p>
            {{ ar.cash.dashboardUnclosed }} {{ formatDate(data.earliest_unclosed_cash_date) }}
            ({{ data.unclosed_cash_count }}) - {{ unclosedDatesText(unclosedCashDays) }}
          </p>
        </div>
        <button type="button" class="btn btn-sm btn-primary" @click="setActiveModule('cash')">
          {{ ar.cash.closeEarliestUnclosed }}
        </button>
      </div>

      <div v-if="fiscalYearsPending.length > 0" class="alert alert-warning no-print">
        <Icon name="alert" :size="20" />
        <div style="flex: 1">
          <strong>{{ ar.fiscalYears.dashboardEligible }}:</strong>
          <p>{{ fiscalYearsPending.join('، ') }}</p>
        </div>
        <button type="button" class="btn btn-sm btn-primary" @click="setActiveModule('fiscalYears')">
          {{ ar.fiscalYears.dashboardGo }}
        </button>
      </div>

      <div v-if="data.current_fiscal_year || data.fiscal_year" class="alert alert-info no-print">
        <Icon name="calendar" :size="20" />
        <div>
          <p>
            <strong>{{ ar.fiscalYears.currentFiscalYear }}:</strong>
            {{ data.current_fiscal_year?.year }} — {{ fiscalStatusLabel(data.current_fiscal_year) }}
            <span v-if="data.fiscal_year && data.fiscal_year.year !== data.current_fiscal_year?.year">
              | <strong>{{ ar.fiscalYears.selectedFiscalYear }}:</strong>
              {{ data.fiscal_year.year }} — {{ fiscalStatusLabel(data.fiscal_year) }}
            </span>
          </p>
        </div>
      </div>

      <div v-if="data.profit_accuracy_note_ar" class="alert alert-warning">
        <Icon name="alert" :size="20" />
        <div>
          <strong>تنبيه دقة الربح:</strong>
          <p>{{ data.profit_accuracy_note_ar }}</p>
        </div>
      </div>

      <div class="stats-grid stats-grid-4">
        <StatCard
          :title="ar.dashboard.todaySales"
          :value="data.today_sales"
          icon="sales"
          tone="olive"
          :subtitle="`نقدي: ${formatMoney(data.today_cash_sales)} • بالآجل: ${formatMoney(data.today_credit_sales)}`"
        />
        <StatCard
          :title="ar.dashboard.todayPurchases"
          :value="data.today_purchases"
          icon="purchases"
          :subtitle="`تاريخ العرض: ${formatDate(data.date)}`"
        />
        <StatCard
          :title="ar.dashboard.todayExpenses"
          :value="data.today_expenses"
          icon="expenses"
          tone="warning"
        />
        <StatCard
          :title="ar.dashboard.todayWastage"
          :value="data.today_wastage"
          icon="wastage"
          tone="danger"
          :subtitle="`${ar.dashboard.totalWastage}: ${formatMoney(data.total_wastage)}`"
        />
        <StatCard
          :title="ar.dashboard.todayNetCash"
          :value="data.today_net_cash_movement"
          icon="cash"
          negative-red
          :subtitle="`الوارد: ${formatMoney(data.today_cash_receipts)} • الصادر: ${formatMoney(data.today_cash_payments)}`"
        />

        <StatCard
          :title="ar.dashboard.expectedCash"
          :value="data.expected_cash_balance"
          icon="cash"
          tone="sage"
        />
        <StatCard
          :title="ar.dashboard.actualCash"
          :value="actualCashCardValue"
          :type="typeof actualCashCardValue === 'string' ? 'text' : 'money'"
          icon="shield"
          :subtitle="actualCashSubtitle"
        />
        <StatCard
          :title="ar.dashboard.todayWithdrawals"
          :value="data.today_withdrawals"
          icon="withdrawals"
          :subtitle="`السلف المتبقية للاسترداد: ${formatMoney(data.outstanding_advances)}`"
        />
        <StatCard
          :title="ar.dashboard.profitLoss"
          :value="data.profit_and_loss?.net"
          icon="reports"
          negative-red
          :subtitle="`الإيرادات: ${formatMoney(data.profit_and_loss?.revenue)} • المصروفات: ${formatMoney(data.profit_and_loss?.expenses)}`"
        />

        <StatCard
          :title="ar.dashboard.ownerWithdrawals"
          :value="data.total_personal_withdrawals"
          icon="withdrawals"
        />
        <StatCard
          :title="ar.dashboard.familyWithdrawals"
          :value="data.total_family_withdrawals"
          icon="withdrawals"
          :subtitle="`سحوبات أخرى: ${formatMoney(data.total_other_withdrawals)}`"
        />
        <StatCard
          :title="ar.dashboard.totalFunding"
          :value="data.total_funding"
          icon="funding"
          :subtitle="`قروض قابلة للرد منها: ${formatMoney(data.repayable_funding)}`"
        />
        <StatCard
          :title="ar.dashboard.totalLiabilities"
          :value="data.total_liabilities"
          icon="liabilities"
          tone="danger"
        />
      </div>

      <div class="dashboard-bottom-grid">
        <div class="card">
          <div class="card-header">
            <h3 class="card-title">{{ ar.dashboard.monthSummary }}</h3>
            <span class="muted-chip">
              {{ formatDate(data.current_month?.from) }} — {{ formatDate(data.current_month?.to) }}
            </span>
          </div>
          <div class="card-body">
            <div class="kv-grid">
              <div class="kv-item">
                <span class="kv-label">{{ ar.dashboard.monthSales }}</span>
                <span class="kv-value num" dir="ltr">{{ formatMoney(data.current_month?.sales?.total) }}</span>
              </div>
              <div class="kv-item">
                <span class="kv-label">{{ ar.dashboard.monthPurchases }}</span>
                <span class="kv-value num" dir="ltr">{{ formatMoney(data.current_month?.purchases?.total) }}</span>
              </div>
              <div class="kv-item">
                <span class="kv-label">{{ ar.dashboard.monthExpenses }}</span>
                <span class="kv-value num" dir="ltr">{{ formatMoney(data.current_month?.expenses?.total) }}</span>
              </div>
              <div class="kv-item">
                <span class="kv-label">{{ ar.dashboard.monthWastage }}</span>
                <span class="kv-value num" dir="ltr">{{ formatMoney(data.current_month?.wastage?.total_cost) }}</span>
              </div>
              <div class="kv-item">
                <span class="kv-label">{{ ar.dashboard.monthWithdrawals }}</span>
                <span class="kv-value num" dir="ltr">{{ formatMoney(data.current_month?.withdrawals?.total) }}</span>
              </div>
              <div class="kv-item">
                <span class="kv-label">{{ ar.dashboard.monthFunding }}</span>
                <span class="kv-value num" dir="ltr">{{ formatMoney(data.current_month?.funding?.total) }}</span>
              </div>
              <div class="kv-item">
                <span class="kv-label">{{ ar.dashboard.monthNetCash }}</span>
                <span class="kv-value num" :class="{ 'text-danger': data.current_month?.net_cash_movement < 0 }" dir="ltr">
                  {{ formatMoney(data.current_month?.net_cash_movement) }}
                </span>
              </div>
            </div>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <h3 class="card-title">{{ ar.dashboard.cashComparison }}</h3>
            <button type="button" class="btn btn-sm btn-outline no-print" @click="setActiveModule('cash')">
              {{ ar.buttons.goToCash }}
            </button>
          </div>
          <div class="card-body">
            <div class="kv-stack">
              <div class="kv-row">
                <span>{{ ar.dashboard.expectedCash }}</span>
                <strong class="num" dir="ltr">{{ formatMoney(data.expected_cash_balance) }}</strong>
              </div>
              <div class="kv-row">
                <span>{{ ar.dashboard.actualCash }}</span>
                <strong v-if="data.actual_cash_balance !== null && data.actual_cash_balance !== undefined" class="num" dir="ltr">
                  {{ formatMoney(data.actual_cash_balance) }}
                </strong>
                <span v-else class="text-muted">{{ ar.dashboard.actualNotClosed }}</span>
              </div>
              <div v-if="cashDifference !== null" class="kv-row highlight">
                <span>{{ ar.fields.difference }}</span>
                <strong class="num" dir="ltr" :class="{ 'text-danger': cashDifference !== 0 }">
                  {{ formatMoney(cashDifference) }}
                </strong>
              </div>
              <p class="muted-text">{{ actualCashSubtitle }}</p>
            </div>
          </div>
        </div>
      </div>
    </template>
  </section>
</template>
