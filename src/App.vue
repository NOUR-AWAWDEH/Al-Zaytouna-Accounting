<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { ar } from './i18n/ar.js';
import { formatDate, formatFullDate, todayIso } from './utils/format.js';
import { call } from './api/bridge.js';
import { authState } from './auth/state.js';
import { appState, businessName, loadSettings, loadOwnerSettings, notifyInfo, setActiveModule, syncModuleFromHash } from './stores/app.js';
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
import AssetsCapitalView from './views/AssetsCapitalView.vue';
import CashView from './views/CashView.vue';
import FiscalYearsView from './views/FiscalYearsView.vue';
import ReportsView from './views/ReportsView.vue';
import PricingView from './views/PricingView.vue';
import AccountsView from './views/AccountsView.vue';
import SettingsView from './views/SettingsView.vue';
import AuthView from './views/AuthView.vue';
import UsersView from './views/UsersView.vue';
import PasswordChangeModal from './components/PasswordChangeModal.vue';
import { restoreSession } from './api/bridge.js';

const VIEW_COMPONENTS = {
  dashboard: DashboardView,
  sales: SalesView,
  purchases: PurchasesView,
  wastage: WastageView,
  expenses: ExpensesView,
  funding: FundingView,
  withdrawals: WithdrawalsView,
  liabilities: LiabilitiesView,
  assetsCapital: AssetsCapitalView,
  cash: CashView,
  fiscalYears: FiscalYearsView,
  reports: ReportsView,
  pricing: PricingView,
  accounts: AccountsView,
  settings: SettingsView,
  users: UsersView,
};

const viewNonce = ref(0);
const reconnecting = ref(false);
const authMode = ref('loading');
const passwordModalOpen = ref(false);
const todayFormatted = computed(() => formatFullDate(todayIso()));

const visibleModules = computed(() => {
  if (!authState.user) return [];
  if (authState.user.role === 'owner') return ar.nav.map((item) => item.key);
  if (authState.user.role === 'accountant') {
    return ['dashboard', 'sales', 'purchases', 'wastage', 'expenses', 'funding', 'withdrawals', 'liabilities', 'assetsCapital', 'cash', 'fiscalYears', 'reports', 'pricing', 'accounts'];
  }
  return ['dashboard', 'fiscalYears', 'reports', 'pricing', 'accounts', 'assetsCapital'];
});
const currentModule = computed(() => visibleModules.value.includes(appState.activeModule) ? appState.activeModule : 'dashboard');
const currentView = computed(() => VIEW_COMPONENTS[currentModule.value] || DashboardView);
const activeNavItem = computed(() => ar.nav.find((item) => item.key === currentModule.value) || ar.nav[0]);

watch(
  activeNavItem,
  (item) => {
    document.title = `${item.label} | ${ar.app.name}`;
  },
  { immediate: true },
);

watch(
  () => authState.user,
  (user) => {
    if (!user && authMode.value === 'authenticated') {
      authMode.value = 'login';
      appState.settingsLoaded = false;
    }
  },
);

function onHashChange() {
  syncModuleFromHash();
  if (authState.user && !visibleModules.value.includes(appState.activeModule)) setActiveModule('dashboard');
}

async function afterAuthentication() {
  authMode.value = 'authenticated';
  if (!visibleModules.value.includes(appState.activeModule)) setActiveModule('dashboard');
  await loadSettings();
  // Scheduled backup catch-up runs only after a local user has authenticated.
  if (authState.user?.role === 'owner') {
    const result = await call('run_scheduled_backup', {}).catch(() => null);
    if (result?.created) {
      notifyInfo(ar.settingsView.autoBackupCreatedMsg);
      await loadOwnerSettings().catch(() => {});
    }
  }
  // Cash status is an accounting/owner capability; read-only users cannot
  // call get_cash_status, so skip the startup check for them.
  if (authState.user?.role === 'owner' || authState.user?.role === 'accountant') {
    try {
      const cashStatus = await call('get_cash_status', { date: todayIso() });
      const earliestUnclosed = cashStatus?.earliest_unclosed_date;
      if (earliestUnclosed && earliestUnclosed < todayIso()) {
        notifyInfo(`${ar.cash.startupMissed} ${formatDate(earliestUnclosed)} — ${ar.cash.unclosedWarning}`);
      }
    } catch {
      // Startup should remain usable if a non-critical cash status read fails.
    }
  }
  if (authState.user?.role === 'owner') {
    try {
      const fiscal = await call('list_fiscal_years', {});
      const pending = fiscal?.pending_close_years || [];
      if (pending.length) {
        notifyInfo(`${ar.fiscalYears.dashboardEligible}: ${pending.join('، ')}`);
      }
    } catch {
      // Fiscal-year warning is non-critical during startup.
    }
  }
}

async function initializeAuthentication() {
  authMode.value = 'loading';
  try {
    const status = await call('auth_setup_status');
    if (status.needs_setup) {
      authMode.value = 'setup';
      return;
    }
    if (await restoreSession()) {
      await afterAuthentication();
      return;
    }
    authMode.value = 'login';
  } catch (error) {
    appState.connectionError = error?.message || ar.messages.connectionBanner;
    authMode.value = 'login';
  }
}

async function logout() {
  try {
    await call('auth_logout');
  } catch {
    // Clear the local session even if revocation cannot reach SQLite.
  }
  authMode.value = 'login';
  appState.settingsLoaded = false;
  appState.connectionError = '';
  setActiveModule('dashboard');
}

function passwordChanged() {
  passwordModalOpen.value = false;
  authMode.value = 'login';
  appState.settingsLoaded = false;
  notifyInfo(ar.auth.passwordChangeSuccess);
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
  await initializeAuthentication();
});

onBeforeUnmount(() => {
  window.removeEventListener('hashchange', onHashChange);
});
</script>

<template>
  <AuthView v-if="authMode === 'setup' || authMode === 'login'" :mode="authMode" @authenticated="afterAuthentication" />
  <div v-else-if="authMode === 'loading'" class="auth-loading" dir="rtl">{{ ar.messages.loading }}</div>
  <div v-else class="app-layout" dir="rtl">
    <Sidebar :active="currentModule" :role="authState.user?.role || 'read_only'" @navigate="setActiveModule" />

    <div class="app-main">
      <header class="topbar no-print">
        <div class="topbar-section-info">
          <h2 class="topbar-view-title">{{ activeNavItem.label }}</h2>
          <span class="topbar-divider" aria-hidden="true">|</span>
          <span class="topbar-business-name">{{ businessName }}</span>
        </div>

        <div class="topbar-meta">
          <span class="signed-in-user">{{ authState.user?.display_name }} — {{ authState.user?.role_label }}</span>
          <span class="topbar-date">
            <Icon name="calendar" :size="17" />
            <span>{{ todayFormatted }}</span>
          </span>
          <span class="offline-badge">
            <span class="offline-dot" />
            <span>عمل محلي بدون إنترنت</span>
          </span>
          <button type="button" class="btn btn-sm btn-outline logout-button" @click="logout">
            {{ ar.auth.logout }}
          </button>
          <button type="button" class="btn btn-sm btn-outline" @click="passwordModalOpen = true">
            {{ ar.auth.passwordChangeAction }}
          </button>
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
    <PasswordChangeModal :open="passwordModalOpen" @close="passwordModalOpen = false" @changed="passwordChanged" />
  </div>
</template>
