<script setup>
import { ref, computed, onMounted } from 'vue';
import { call } from '../api/bridge.js';
import { ar } from '../i18n/ar.js';
import { authState } from '../auth/state.js';
import { formatMoney, resolvePresetRange, sanitizeDecimalInput } from '../utils/format.js';
import { notifyError, notifySuccess, startDate } from '../stores/app.js';
import PageHeader from '../components/PageHeader.vue';
import DataTable from '../components/DataTable.vue';
import DateFilters from '../components/DateFilters.vue';
import StatCard from '../components/StatCard.vue';
import Icon from '../components/Icon.vue';

// Subaccounts that ship pre-seeded as protected system accounts (is_system = 1).
const SEEDED_SYSTEM_SUBCODES = new Set(['1031', '2011', '2012', '3021', '3022', '5131']);
const TYPE_ORDER = ['asset', 'liability', 'equity', 'revenue', 'expense'];

function isSystemProtected(acc) {
  return !acc.parent_code || SEEDED_SYSTEM_SUBCODES.has(acc.code);
}

const canAddSubaccount = computed(() => authState.user?.role === 'owner');
const activeTab = ref('accounts');
const loadingAccounts = ref(false);
const loadingJournal = ref(false);
const savingSub = ref(false);

const asOfDate = ref('');
const selectedFiscalYear = ref('');
const fiscalYears = ref([]);
const accounts = ref([]);
const journalEntries = ref([]);
const health = ref(null);
const expandedIds = ref(new Set());

const typeFilter = ref('');
const searchQuery = ref('');
const hideZeroBalances = ref(false);

const journalRange = ref({ preset: 'custom', from: '', to: '' });
const journalAccountFilter = ref('');
const showVoidedEntries = ref(true);

const subForm = ref({ code: '', name_ar: '', parent_code: '' });

function onAccountCodeInput(event) {
  const cleaned = sanitizeDecimalInput(event.target.value, { maxDecimals: 0 }).slice(0, 6);
  if (event.target.value !== cleaned) event.target.value = cleaned;
  subForm.value.code = cleaned;
}

const parentAccountOptions = computed(() => {
  const sorted = accounts.value
    .filter((a) => !a.parent_code)
    .sort((a, b) => a.code.localeCompare(b.code));
  return sorted;
});

const derivedSubType = computed(() => {
  const parent = accounts.value.find((a) => a.code === subForm.value.parent_code);
  return parent ? parent.type : '';
});

const filteredAccounts = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  return accounts.value.filter((a) => {
    if (typeFilter.value && a.type !== typeFilter.value) return false;
    if (hideZeroBalances.value && Number(a.balance) === 0) return false;
    if (q && !String(a.code).includes(q) && !String(a.name_ar).toLowerCase().includes(q)) return false;
    return true;
  });
});

const trialTotals = computed(() => {
  let debit = 0;
  let credit = 0;
  for (const a of accounts.value) {
    const bal = Number(a.balance || 0);
    if (bal > 0) debit += bal;
    else if (bal < 0) credit += -bal;
  }
  return { total_debit: debit, total_credit: credit, balanced: debit === credit };
});

const activeJournalEntries = computed(() =>
  journalEntries.value.filter((e) => showVoidedEntries.value || !e.is_voided),
);

const journalTotals = computed(() => ({
  total_debit: activeJournalEntries.value
    .filter((e) => !e.is_voided)
    .reduce((s, e) => s + Number(e.total_debit || 0), 0),
  total_credit: activeJournalEntries.value
    .filter((e) => !e.is_voided)
    .reduce((s, e) => s + Number(e.total_credit || 0), 0),
}));

const accountColumns = [
  { key: 'code', label: ar.fields.accountCode, type: 'code', width: '105px' },
  { key: 'name_ar', label: ar.fields.accountName },
  { key: 'type', label: ar.fields.accountType, width: '120px' },
  { key: 'total_debit', label: ar.fields.totalDebit, type: 'money' },
  { key: 'total_credit', label: ar.fields.totalCredit, type: 'money' },
  { key: 'abs_balance', label: ar.fields.balance, type: 'money', strong: true },
  { key: 'nature', label: 'طبيعة الرصيد', width: '110px', align: 'center' },
  { key: 'protection', label: ar.fields.status, width: '150px' },
];

const trialColumns = [
  { key: 'code', label: ar.fields.accountCode, type: 'code', width: '110px' },
  { key: 'name_ar', label: ar.fields.accountName },
  { key: 'type', label: ar.fields.accountType, width: '120px' },
  { key: 'trial_debit', label: 'رصيد مدين', type: 'money', strong: true },
  { key: 'trial_credit', label: 'رصيد دائن', type: 'money', strong: true },
];

const trialRows = computed(() =>
  accounts.value.map((a) => ({
    ...a,
    trial_debit: Number(a.balance || 0) > 0 ? Number(a.balance) : 0,
    trial_credit: Number(a.balance || 0) < 0 ? -Number(a.balance) : 0,
  })),
);

const journalColumns = [
  { key: 'id', label: ar.accountsView.entryNumber, type: 'int', width: '90px' },
  { key: 'entry_date', label: ar.fields.date, type: 'date', width: '120px' },
  { key: 'description', label: ar.accountsView.description },
  { key: 'reference_type', label: ar.fields.reference, width: '135px' },
  { key: 'total_debit', label: ar.fields.debit, type: 'money', strong: true, width: '140px' },
  { key: 'total_credit', label: ar.fields.credit, type: 'money', strong: true, width: '140px' },
  { key: 'status', label: ar.fields.status, width: '95px', align: 'center' },
  { key: 'actions', label: ar.fields.actions, width: '130px', align: 'center' },
];

async function loadFiscalYears() {
  try {
    const data = await call('list_fiscal_years', {});
    fiscalYears.value = Array.isArray(data?.years) ? data.years : [];
  } catch {
    fiscalYears.value = [];
  }
}

function onAsOfDateChange() {
  selectedFiscalYear.value = '';
  loadAccounts();
}

function onFiscalYearChange() {
  if (!selectedFiscalYear.value) return;
  const fy = fiscalYears.value.find((row) => String(row.year) === String(selectedFiscalYear.value));
  if (!fy) return;
  asOfDate.value = fy.year_end;
  loadAccounts();
}

async function loadAccounts() {
  loadingAccounts.value = true;
  try {
    const payload = selectedFiscalYear.value
      ? { fiscal_year: Number(selectedFiscalYear.value) }
      : (asOfDate.value ? { asOfDate: asOfDate.value } : {});
    const [accs, h] = await Promise.all([
      call('get_accounts', payload),
      call('health').catch(() => null),
    ]);
    accounts.value = accs;
    health.value = h;
  } catch (err) {
    notifyError(err);
  } finally {
    loadingAccounts.value = false;
  }
}

async function loadJournal() {
  loadingJournal.value = true;
  try {
    journalEntries.value = await call('get_journal', {
      from: journalRange.value.from || null,
      to: journalRange.value.to || null,
      accountCode: journalAccountFilter.value || null,
    });
  } catch (err) {
    notifyError(err);
  } finally {
    loadingJournal.value = false;
  }
}

function onJournalRangeChange(next) {
  journalRange.value = next;
  loadJournal();
}

function toggleExpand(id) {
  const next = new Set(expandedIds.value);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  expandedIds.value = next;
}

function expandAll() {
  expandedIds.value = new Set(activeJournalEntries.value.map((e) => e.id));
}

function collapseAll() {
  expandedIds.value = new Set();
}

async function submitSubaccount() {
  const code = String(subForm.value.code || '').trim();
  const nameAr = String(subForm.value.name_ar || '').trim();
  const parentCode = subForm.value.parent_code;
  if (!/^\d{3,6}$/.test(code)) {
    notifyError('رقم الحساب يجب أن يتكون من 3 إلى 6 أرقام فقط');
    return;
  }
  if (accounts.value.some((a) => a.code === code)) {
    notifyError('رقم الحساب مستخدم مسبقاً؛ يرجى اختيار رقم آخر غير مكرر');
    return;
  }
  if (!nameAr) {
    notifyError('يرجى إدخال اسم الحساب بالعربية');
    return;
  }
  if (!parentCode) {
    notifyError('يرجى اختيار الحساب الرئيسي');
    return;
  }
  const parent = accounts.value.find((a) => a.code === parentCode);
  if (!parent) {
    notifyError('الحساب الرئيسي المختار غير موجود');
    return;
  }
  savingSub.value = true;
  try {
    await call('add_subaccount', {
      code,
      name_ar: nameAr,
      type: parent.type,
      parent_code: parentCode,
    });
    notifySuccess(ar.messages.subaccountSaved);
    subForm.value = { code: '', name_ar: '', parent_code: '' };
    await loadAccounts();
    activeTab.value = 'accounts';
  } catch (err) {
    notifyError(err);
  } finally {
    savingSub.value = false;
  }
}

function onTabChange(tab) {
  activeTab.value = tab;
  if (tab === 'journal' && !journalEntries.value.length) loadJournal();
}

onMounted(() => {
  loadFiscalYears();
  loadAccounts();
  loadJournal();
});
</script>

<template>
  <section class="view-section">
    <PageHeader
      :title="ar.accountsView.title"
      :subtitle="ar.accountsView.subtitle"
      icon="accounts"
      :loading="loadingAccounts || loadingJournal"
      @refresh="loadAccounts"
    />

    <div class="alert alert-info">
      <Icon name="shield" :size="20" />
      <p>{{ ar.messages.mainAccountsProtected }}</p>
    </div>

    <div v-if="health?.journal_check" class="journal-health-banner">
      <div class="alert" :class="health.journal_check.valid ? 'alert-success' : 'alert-danger'" style="margin-bottom: 0; width: 100%">
        <Icon :name="health.journal_check.valid ? 'check' : 'alert'" :size="20" />
        <p>
          {{ health.journal_check.valid ? ar.messages.journalBalanced : ar.messages.journalUnbalanced }}
          — عدد القيود النشطة المدققة: <strong class="num" dir="ltr">{{ health.journal_check.checked }}</strong>
        </p>
      </div>
    </div>

    <div class="card">
      <div class="card-header card-header-wrap no-print">
        <div class="tabs-bar">
          <button type="button" class="tab-btn" :class="{ active: activeTab === 'accounts' }" @click="onTabChange('accounts')">
            {{ ar.accountsView.tabAccounts }}
          </button>
          <button type="button" class="tab-btn" :class="{ active: activeTab === 'trial' }" @click="onTabChange('trial')">
            {{ ar.accountsView.tabTrialBalance }}
          </button>
          <button type="button" class="tab-btn" :class="{ active: activeTab === 'journal' }" @click="onTabChange('journal')">
            {{ ar.accountsView.tabJournal }}
          </button>
          <button
            v-if="canAddSubaccount"
            type="button"
            class="tab-btn"
            :class="{ active: activeTab === 'add' }"
            @click="onTabChange('add')"
          >
            {{ ar.accountsView.tabAddSub }}
          </button>
        </div>

        <div v-if="activeTab === 'accounts' || activeTab === 'trial'" class="filters-inline">
          <label class="inline-field">
            <span>{{ ar.reports.fiscalYear }}</span>
            <select v-model="selectedFiscalYear" @change="onFiscalYearChange">
              <option value="">{{ ar.reports.allYears }}</option>
              <option v-for="fy in fiscalYears" :key="fy.year" :value="String(fy.year)">
                {{ fy.year }} — {{ fy.status === 'closed' ? ar.fiscalYears.closedStatus : ar.fiscalYears.openStatus }}
              </option>
            </select>
          </label>
          <label class="inline-field">
            <span>{{ ar.accountsView.asOfDate }}</span>
            <input v-model="asOfDate" type="date" dir="ltr" :min="startDate" @change="onAsOfDateChange" />
          </label>
        </div>
      </div>

      <!-- Accounts balances tab -->
      <div v-if="activeTab === 'accounts'" class="card-body card-body-flush">
        <div class="padded-filters no-print">
          <div class="filters-inline filters-wrap">
            <label class="inline-field">
              <span>{{ ar.fields.accountType }}</span>
              <select v-model="typeFilter">
                <option value="">{{ ar.accountsView.allAccountTypes }}</option>
                <option v-for="(label, key) in ar.accountTypes" :key="key" :value="key">{{ label }}</option>
              </select>
            </label>
            <label class="inline-field">
              <span>{{ ar.buttons.search }}</span>
              <input v-model="searchQuery" type="text" placeholder="ابحث بالرقم أو اسم الحساب..." />
            </label>
            <label class="checkbox-inline">
              <input v-model="hideZeroBalances" type="checkbox" />
              <span>إخفاء الحسابات ذات الرصيد الصفري</span>
            </label>
          </div>
        </div>
        <DataTable
          :columns="accountColumns"
          :rows="filteredAccounts"
          row-key="code"
          :loading="loadingAccounts"
          empty-text="لا توجد حسابات مطابقة"
        >
          <template #cell-name_ar="{ row }">
            <div class="account-name-cell" :class="{ 'sub-account-indent': row.parent_code }">
              <span v-if="row.parent_code" class="tree-branch">↳</span>
              <strong v-if="!row.parent_code">{{ row.name_ar }}</strong>
              <span v-else>{{ row.name_ar }}</span>
            </div>
          </template>
          <template #cell-type="{ value }">{{ ar.accountTypes[value] || '—' }}</template>
          <template #cell-abs_balance="{ row }">
            <span class="num" dir="ltr">{{ formatMoney(Math.abs(Number(row.balance || 0))) }}</span>
          </template>
          <template #cell-nature="{ row }">
            <span v-if="Number(row.balance) > 0" class="badge badge-olive">{{ ar.accountsView.debitNature }}</span>
            <span v-else-if="Number(row.balance) < 0" class="badge badge-info">{{ ar.accountsView.creditNature }}</span>
            <span v-else class="text-muted">—</span>
          </template>
          <template #cell-protection="{ row }">
            <span v-if="isSystemProtected(row)" class="badge badge-muted">
              <Icon name="shield" :size="12" />
              <span>{{ row.parent_code ? 'فرعي أساسي' : ar.accountsView.mainAccount }}</span>
            </span>
            <span v-else class="badge badge-success">{{ ar.accountsView.subAccount }}</span>
          </template>
        </DataTable>
        <p class="muted-text padded-note">{{ ar.accountsView.balanceHint }}</p>
      </div>

      <!-- Trial balance tab -->
      <div v-else-if="activeTab === 'trial'" class="card-body card-body-flush">
        <div class="padded-filters">
          <div class="alert" :class="trialTotals.balanced ? 'alert-success' : 'alert-danger'" style="margin-bottom: 0">
            <Icon :name="trialTotals.balanced ? 'check' : 'alert'" :size="20" />
            <p>
              {{ trialTotals.balanced ? ar.accountsView.trialBalancedOk : ar.accountsView.trialBalancedFail }}
              — {{ ar.accountsView.trialBalanceNote }}
            </p>
          </div>
        </div>
        <DataTable
          :columns="trialColumns"
          :rows="trialRows"
          row-key="code"
          :loading="loadingAccounts"
          :totals="{ trial_debit: trialTotals.total_debit, trial_credit: trialTotals.total_credit }"
          empty-text="لا توجد حسابات"
        >
          <template #cell-type="{ value }">{{ ar.accountTypes[value] || '—' }}</template>
        </DataTable>
      </div>

      <!-- Journal viewer tab -->
      <div v-else-if="activeTab === 'journal'" class="card-body card-body-flush">
        <div class="padded-filters no-print">
          <DateFilters :model-value="journalRange" @update:model-value="journalRange = $event" @change="onJournalRangeChange" />
          <div class="filters-inline filters-wrap" style="margin-top: 12px">
            <label class="inline-field">
              <span>{{ ar.accountsView.accountFilter }}</span>
              <select v-model="journalAccountFilter" @change="loadJournal">
                <option value="">{{ ar.accountsView.allAccounts }}</option>
                <option v-for="acc in accounts" :key="acc.code" :value="acc.code">
                  {{ acc.code }} — {{ acc.name_ar }}
                </option>
              </select>
            </label>
            <label class="checkbox-inline">
              <input v-model="showVoidedEntries" type="checkbox" />
              <span>إظهار القيود الملغاة (للمراجعة فقط)</span>
            </label>
            <button type="button" class="btn btn-xs btn-outline" @click="loadJournal">تحديث القيود</button>
            <button type="button" class="btn btn-xs btn-outline" @click="expandAll">{{ ar.buttons.showLines }} (الكل)</button>
            <button type="button" class="btn btn-xs btn-outline" @click="collapseAll">{{ ar.buttons.hideLines }}</button>
          </div>
          <p class="form-hint">تُجمع الإجماليات أدناه من القيود النشطة فقط؛ القيود الملغاة تظهر مشطوبة ولا تؤثر في الأرصدة.</p>
        </div>

        <DataTable
          :columns="journalColumns"
          :rows="activeJournalEntries"
          row-key="id"
          :loading="loadingJournal"
          :totals="journalTotals"
          empty-text="لا توجد قيود محاسبية ضمن هذه الفترة"
        >
          <template #cell-description="{ row }">
            <div class="journal-desc-cell" :class="{ 'text-strike': row.is_voided }">
              <div>{{ row.description }}</div>
              <small v-if="row.is_voided && row.void_reason" class="text-danger">سبب الإلغاء: {{ row.void_reason }}</small>
            </div>
          </template>
          <template #cell-reference_type="{ value }">{{ ar.referenceTypes[value] || 'قيد' }}</template>
          <template #cell-status="{ row }">
            <span class="badge" :class="row.is_voided ? 'badge-danger' : 'badge-success'">
              {{ row.is_voided ? ar.accountsView.voidedEntry : ar.accountsView.activeEntry }}
            </span>
          </template>
          <template #cell-actions="{ row }">
            <button type="button" class="btn btn-xs btn-outline no-print" @click="toggleExpand(row.id)">
              {{ expandedIds.has(row.id) ? ar.buttons.hideLines : ar.buttons.showLines }}
            </button>
          </template>
          <template #expand-row="{ row, columns }">
            <tr v-if="expandedIds.has(row.id)" class="journal-lines-row">
              <td :colspan="columns.length">
                <div class="journal-lines-box">
                  <table class="data-table table-compact">
                    <thead>
                      <tr>
                        <th>{{ ar.fields.accountCode }}</th>
                        <th>{{ ar.fields.accountName }}</th>
                        <th>{{ ar.fields.debit }}</th>
                        <th>{{ ar.fields.credit }}</th>
                        <th>{{ ar.fields.notes }}</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr v-for="line in row.lines" :key="line.id">
                        <td class="num" dir="ltr">{{ line.account_code }}</td>
                        <td>{{ line.account_name_ar }}</td>
                        <td class="num" dir="ltr">{{ line.debit ? formatMoney(line.debit) : '—' }}</td>
                        <td class="num" dir="ltr">{{ line.credit ? formatMoney(line.credit) : '—' }}</td>
                        <td>{{ line.memo || '—' }}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </td>
            </tr>
          </template>
        </DataTable>
      </div>

      <!-- Add subaccount tab -->
      <div v-else class="card-body no-print">
        <div class="sub-form-wrap">
          <h3 class="card-title" style="margin-bottom: 6px">{{ ar.accountsView.subFormTitle }}</h3>
          <p class="form-hint" style="margin-bottom: 16px">
            يمكنك إضافة حسابات فرعية تحت الحسابات الرئيسية لترتيب حساباتك بشكل أدق (مثلاً حساب فرعي للمعدات أو مصروف معين) دون المساس بالحسابات الرئيسية.
          </p>
          <form @submit.prevent="submitSubaccount">
            <div class="form-grid form-grid-2">
              <div class="form-field">
                <label for="sub-parent">{{ ar.fields.parentAccount }} <span class="req">*</span></label>
                <select id="sub-parent" v-model="subForm.parent_code" required>
                  <option value="" disabled>اختر الحساب الرئيسي...</option>
                  <optgroup v-for="typeKey in TYPE_ORDER" :key="typeKey" :label="ar.accountTypes[typeKey]">
                    <option
                      v-for="acc in parentAccountOptions.filter((a) => a.type === typeKey)"
                      :key="acc.code"
                      :value="acc.code"
                    >
                      {{ acc.code }} — {{ acc.name_ar }}
                    </option>
                  </optgroup>
                </select>
              </div>
              <div class="form-field">
                <label>{{ ar.fields.accountType }}</label>
                <div class="readonly-pill pill-success">
                  {{ derivedSubType ? ar.accountTypes[derivedSubType] : 'يُحدّد تلقائياً من الحساب الرئيسي' }}
                </div>
                <small class="field-help">{{ ar.accountsView.parentTypeAuto }}</small>
              </div>
              <div class="form-field">
                <label for="sub-code">{{ ar.fields.accountCode }} <span class="req">*</span></label>
                <input
                  id="sub-code"
                  :value="subForm.code"
                  type="text"
                  inputmode="numeric"
                  class="num"
                  dir="ltr"
                  maxlength="6"
                  placeholder="مثال: 107"
                  required
                  @input="onAccountCodeInput"
                />
                <small class="field-help">{{ ar.accountsView.subCodeHint }}</small>
              </div>
              <div class="form-field">
                <label for="sub-name">{{ ar.fields.accountName }} <span class="req">*</span></label>
                <input
                  id="sub-name"
                  v-model="subForm.name_ar"
                  type="text"
                  placeholder="اكتب اسم الحساب بالعربية..."
                  required
                />
              </div>
            </div>
            <div class="form-actions">
              <button type="submit" class="btn btn-primary" :disabled="savingSub">
                <Icon name="plus" :size="18" />
                <span>{{ savingSub ? ar.messages.loading : ar.buttons.add }}</span>
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  </section>
</template>
