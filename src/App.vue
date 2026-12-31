<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { ar } from './i18n/ar.js';
import { formatDate, formatFullDate, todayIso } from './utils/format.js';
import { call } from './api/bridge.js';
import { appState, businessName, loadSettings, notifyInfo, setActiveModule, syncModuleFromHash } from './stores/app.js';
import Sidebar from './components/Sidebar.vue';
import Icon from './components/Icon.vue';
import Toast from './components/Toast.vue';
import DashboardView from './views/DashboardView.vue';
import SalesView from './views/SalesView.vue';
import PurchasesView from './views/PurchasesView.vue';
import WastageView from './views/WastageView.vue';
import ExpensesView from './views/ExpensesView.vue';
import FundingView from './views/FundingView.vue';
import WithdrawalsView from './views/WithdrawalsView.vue';
import LiabilitiesView from './views/LiabilitiesView.vue';
import CashView from './views/CashView.vue';
import ReportsView from './views/ReportsView.vue';
import AccountsView from './views/AccountsView.vue';
import SettingsView from './views/SettingsView.vue';

const VIEW_COMPONENTS = {
  dashboard: DashboardView,
  sales: SalesView,
  purchases: PurchasesView,
  wastage: WastageView,
  expenses: ExpensesView,
  funding: FundingView,
  withdrawals: WithdrawalsView,
  liabilities: LiabilitiesView,
  cash: CashView,
  reports: ReportsView,
  accounts: AccountsView,
  settings: SettingsView,
};

const viewNonce = ref(0);
const reconnecting = ref(false);
const todayFormatted = computed(() => formatFullDate(todayIso()));

const currentView = computed(() => VIEW_COMPONENTS[appState.activeModule] || DashboardView);
const activeNavItem = computed(() => ar.nav.find((item) => item.key === appState.activeModule) || ar.nav[0]);

watch(
  activeNavItem,
  (item) => {
    document.title = `${item.label} | ${ar.app.name}`;
  },
  { immediate: true },
);

function onHashChange() {
  syncModuleFromHash();
}

async function retryConnection() {
  if (reconnecting.value) return;
  reconnecting.value = true;
  try {
    await loadSettings();
    viewNonce.value += 1;
  } catch {
    // connectionError banner stays visible with latest message.
  } finally {
    reconnecting.value = false;
  }
}

onMounted(async () => {
  window.addEventListener('hashchange', onHashChange);
  try {
    await loadSettings();
    // Scheduled daily backup catch-up: creates today's 13:00 backup if it
    // is due and missing (e.g. the PC was off at 13:00). Failures are
    // recorded in the database settings and shown in Settings; they must
    // never block startup.
    const result = await call('run_scheduled_backup', {});
    if (result?.created) {
      notifyInfo(ar.settingsView.autoBackupCreatedMsg);
      await loadSettings().catch(() => {});
    }
    // Forgotten daily cash close: warn at startup when an earlier day with
    // cash movements is still unclosed. Non-blocking, like the backup catch-up.
    try {
      const cashStatus = await call('get_cash_status', { date: todayIso() });
      const earliestUnclosed = cashStatus?.earliest_unclosed_date;
      if (earliestUnclosed && earliestUnclosed < todayIso()) {
        notifyInfo(`${ar.cash.startupMissed} ${formatDate(earliestUnclosed)} — ${ar.cash.unclosedWarning}`);
      }
    } catch {
      // The dashboard banner still surfaces unclosed days; never block startup.
    }
  } catch {
    // The connection-error banner from loadSettings stays visible.
  }
});

onBeforeUnmount(() => {
  window.removeEventListener('hashchange', onHashChange);
});
</script>

<template>
  <div class="app-layout" dir="rtl">
    <Sidebar :active="appState.activeModule" @navigate="setActiveModule" />

    <div class="app-main">
      <header class="topbar no-print">
        <div class="topbar-section-info">
          <h2 class="topbar-view-title">{{ activeNavItem.label }}</h2>
          <span class="topbar-divider" aria-hidden="true">|</span>
          <span class="topbar-business-name">{{ businessName }}</span>
        </div>

        <div class="topbar-meta">
          <span class="topbar-date">
            <Icon name="calendar" :size="17" />
            <span>{{ todayFormatted }}</span>
          </span>
          <span class="offline-badge">
            <span class="offline-dot" />
            <span>عمل محلي بدون إنترنت</span>
          </span>
        </div>
      </header>

      <main class="main-content">
        <div v-if="appState.connectionError" class="alert alert-danger connection-banner no-print" role="alert">
          <Icon name="alert" :size="22" />
          <div class="connection-banner-body">
            <strong>{{ ar.messages.connectionBanner }}</strong>
            <p>{{ appState.connectionError }}</p>
          </div>
          <button type="button" class="btn btn-sm btn-outline" :disabled="reconnecting" @click="retryConnection">
            <Icon name="refresh" :size="16" />
            <span>{{ ar.buttons.retry }}</span>
          </button>
        </div>

        <component
          :is="currentView"
          :key="`${appState.activeModule}-${appState.dataVersion}-${viewNonce}`"
        />
      </main>
    </div>

    <Toast />
  </div>
</template>
