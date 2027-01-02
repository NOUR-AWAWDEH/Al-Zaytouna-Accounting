<script setup>
import { ref, computed, onMounted } from 'vue';
import { call, createFormIntent } from '../api/bridge.js';
import { ar } from '../i18n/ar.js';
import { authState } from '../auth/state.js';
import { agorotsToNisInput, ensureDateInRange, resolvePresetRange } from '../utils/format.js';
import { defaultEntryDate, isDateValidForEntry, isIdempotencyConflict, IDEMPOTENCY_ALREADY_SAVED_MESSAGE, notifyError, notifySuccess, positiveAmountAgorots, startDate } from '../stores/app.js';
import PageHeader from '../components/PageHeader.vue';
import StatCard from '../components/StatCard.vue';
import DataTable from '../components/DataTable.vue';
import DateFilters from '../components/DateFilters.vue';
import MoneyInput from '../components/MoneyInput.vue';
import ReasonModal from '../components/ReasonModal.vue';
import Icon from '../components/Icon.vue';

const canWrite = computed(() => authState.user?.role !== 'read_only');
const activeTab = ref('assets');
const acquisitionOptions = Object.entries(ar.acquisitionTypes).map(([value, label]) => ({ value, label }));

// --- Fixed assets tab -------------------------------------------------------
const loadingAssets = ref(false);
const savingAsset = ref(false);
const assetRows = ref([]);
const assetSummary = ref({ count: 0, total: 0, cash_total: 0, credit_total: 0, contribution_total: 0 });
const assetRange = ref({ preset: 'month', ...resolvePresetRange('month') });
const editingAssetId = ref(null);
const assetIntent = createFormIntent();
const assetForm = ref(emptyAssetForm());

function emptyAssetForm() {
  return {
    date: defaultEntryDate(),
    asset_name: '',
    supplier: '',
    cost: '',
    acquisition_type: 'cash_purchase',
    notes: '',
  };
}

const assetHint = computed(() => ar.acquisitionHints[assetForm.value.acquisition_type] || '');

const assetColumns = computed(() => {
  const cols = [
    { key: 'asset_date', label: ar.fields.date, type: 'date', width: '125px' },
    { key: 'asset_name', label: ar.fields.assetName },
    { key: 'supplier', label: ar.fields.supplierOrContributor },
    { key: 'acquisition_type', label: ar.fields.acquisitionType },
    { key: 'cost', label: ar.fields.amountNis, type: 'money', strong: true },
    { key: 'notes', label: ar.fields.notes },
  ];
  if (canWrite.value) cols.push({ key: 'actions', label: ar.fields.actions, align: 'center', width: '175px' });
  return cols;
});

async function loadAssets() {
  loadingAssets.value = true;
  try {
    const [rows, summary] = await Promise.all([
      call('list_assets', { from: assetRange.value.from, to: assetRange.value.to }),
      call('assets_summary', { from: assetRange.value.from, to: assetRange.value.to }),
    ]);
    assetRows.value = rows;
    assetSummary.value = summary;
  } catch (err) {
    notifyError(err);
  } finally {
    loadingAssets.value = false;
  }
}

function onAssetRangeChange(next) {
  assetRange.value = next;
  loadAssets();
}

function startEditAsset(row) {
  editingAssetId.value = row.id;
  assetForm.value = {
    date: row.asset_date,
    asset_name: row.asset_name || '',
    supplier: row.supplier || '',
    cost: agorotsToNisInput(row.cost),
    acquisition_type: row.acquisition_type,
    notes: row.notes || '',
  };
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function cancelEditAsset() {
  editingAssetId.value = null;
  assetForm.value = emptyAssetForm();
  assetIntent.rotate();
}

async function submitAssetForm() {
  if (savingAsset.value) return;
  if (!isDateValidForEntry(assetForm.value.date)) {
    notifyError(ar.messages.dateBeforeStart);
    return;
  }
  if (!assetForm.value.asset_name.trim()) {
    notifyError('يرجى إدخال اسم الأصل');
    return;
  }
  const cost = positiveAmountAgorots(assetForm.value.cost);
  if (!Number.isFinite(cost)) {
    notifyError(ar.messages.amountInvalid);
    return;
  }
  if (!ar.acquisitionTypes[assetForm.value.acquisition_type]) {
    notifyError('يرجى اختيار طريقة اقتناء صالحة');
    return;
  }
  savingAsset.value = true;
  try {
    const payload = {
      date: assetForm.value.date,
      asset_name: assetForm.value.asset_name.trim(),
      supplier: assetForm.value.supplier.trim(),
      cost,
      acquisition_type: assetForm.value.acquisition_type,
      notes: assetForm.value.notes.trim(),
    };
    if (editingAssetId.value) {
      await call('update_asset', { id: editingAssetId.value, ...payload });
      notifySuccess(ar.messages.assetUpdated);
    } else {
      await call('create_asset', assetIntent.withKey(payload));
      notifySuccess(ar.messages.assetSaved);
    }
    const savedDate = assetForm.value.date;
    cancelEditAsset();
    assetRange.value = ensureDateInRange(assetRange.value, savedDate);
    await loadAssets();
    loadCapital();
  } catch (err) {
    if (isIdempotencyConflict(err)) {
      notifySuccess(IDEMPOTENCY_ALREADY_SAVED_MESSAGE);
      cancelEditAsset();
      await loadAssets();
      loadCapital();
    } else {
      notifyError(err);
    }
  } finally {
    savingAsset.value = false;
  }
}

// --- Owner capital tab (cash contributions via the existing funding engine) -
const loadingCapital = ref(false);
const savingCapital = ref(false);
const capitalRows = ref([]);
const inKindTotal = ref(0);
const capitalLedger301 = ref(0);
const editingCapitalId = ref(null);
const capitalIntent = createFormIntent();
const capitalForm = ref(emptyCapitalForm());

function emptyCapitalForm() {
  return {
    date: defaultEntryDate(),
    source_name: '',
    amount: '',
    notes: '',
  };
}

const capitalColumns = computed(() => {
  const cols = [
    { key: 'funding_date', label: ar.fields.date, type: 'date', width: '125px' },
    { key: 'source_name', label: ar.fields.sourceName },
    { key: 'amount', label: ar.fields.amountNis, type: 'money', strong: true },
    { key: 'notes', label: ar.fields.notes },
  ];
  if (canWrite.value) cols.push({ key: 'actions', label: ar.fields.actions, align: 'center', width: '175px' });
  return cols;
});

const cashCapitalTotal = computed(() => capitalRows.value.reduce((s, r) => s + Number(r.amount || 0), 0));

async function loadCapital() {
  if (!canWrite.value) return; // read-only users have no access to funding records
  loadingCapital.value = true;
  try {
    const [funding, summary, accounts] = await Promise.all([
      call('list_funding', { repayable: 0 }),
      call('assets_summary', {}),
      call('get_accounts', {}).catch(() => []),
    ]);
    capitalRows.value = funding.filter((r) => r.funding_type === 'owner_capital');
    inKindTotal.value = Number(summary?.contribution_total || 0);
    const acc301 = (accounts || []).find((a) => a.code === '301');
    capitalLedger301.value = acc301 ? Math.abs(Number(acc301.balance || 0)) : 0;
  } catch (err) {
    notifyError(err);
  } finally {
    loadingCapital.value = false;
  }
}

function startEditCapital(row) {
  editingCapitalId.value = row.id;
  capitalForm.value = {
    date: row.funding_date,
    source_name: row.source_name || '',
    amount: agorotsToNisInput(row.amount),
    notes: row.notes || '',
  };
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function cancelEditCapital() {
  editingCapitalId.value = null;
  capitalForm.value = emptyCapitalForm();
  capitalIntent.rotate();
}

async function submitCapitalForm() {
  if (savingCapital.value) return;
  if (!isDateValidForEntry(capitalForm.value.date)) {
    notifyError(ar.messages.dateBeforeStart);
    return;
  }
  const amount = positiveAmountAgorots(capitalForm.value.amount);
  if (!Number.isFinite(amount)) {
    notifyError(ar.messages.amountInvalid);
    return;
  }
  savingCapital.value = true;
  try {
    const payload = {
      date: capitalForm.value.date,
      source_name: capitalForm.value.source_name.trim(),
      amount,
      funding_type: 'owner_capital',
      repayable: 0,
      notes: capitalForm.value.notes.trim(),
    };
    if (editingCapitalId.value) {
      await call('update_funding', { id: editingCapitalId.value, ...payload });
      notifySuccess(ar.messages.capitalUpdated);
    } else {
      await call('create_funding', capitalIntent.withKey(payload));
      notifySuccess(ar.messages.capitalSaved);
    }
    cancelEditCapital();
    await loadCapital();
  } catch (err) {
    if (isIdempotencyConflict(err)) {
      notifySuccess(IDEMPOTENCY_ALREADY_SAVED_MESSAGE);
      cancelEditCapital();
      await loadCapital();
    } else {
      notifyError(err);
    }
  } finally {
    savingCapital.value = false;
  }
}

// --- Shared void (asset or capital contribution) ----------------------------
const voiding = ref(false);
const voidTarget = ref(null); // { kind: 'asset' | 'capital', row }
const voidTitle = computed(() => (voidTarget.value?.kind === 'capital'
  ? ar.assetsCapital.voidCapitalTitle
  : ar.assetsCapital.voidAssetTitle));

async function confirmVoid(reason) {
  if (!voidTarget.value) return;
  voiding.value = true;
  try {
    if (voidTarget.value.kind === 'capital') {
      await call('void_funding', { id: voidTarget.value.row.id, reason });
      notifySuccess(ar.messages.capitalVoided);
      if (editingCapitalId.value === voidTarget.value.row.id) cancelEditCapital();
      voidTarget.value = null;
      await loadCapital();
    } else {
      await call('void_asset', { id: voidTarget.value.row.id, reason });
      notifySuccess(ar.messages.assetVoided);
      if (editingAssetId.value === voidTarget.value.row.id) cancelEditAsset();
      voidTarget.value = null;
      await loadAssets();
      loadCapital();
    }
  } catch (err) {
    notifyError(err);
  } finally {
    voiding.value = false;
  }
}

onMounted(() => {
  loadAssets();
  loadCapital();
});
</script>

<template>
  <section class="view-section">
    <PageHeader
      :title="ar.assetsCapital.title"
      :subtitle="ar.assetsCapital.subtitle"
      icon="assets"
      :loading="loadingAssets || loadingCapital"
      @refresh="() => { loadAssets(); loadCapital(); }"
    />

    <div v-if="!canWrite" class="alert alert-info no-print">
      <Icon name="info" :size="20" />
      <p>{{ ar.assetsCapital.readOnlyNote }}</p>
    </div>

    <div class="card">
      <div class="card-header card-header-wrap no-print">
        <div class="tabs-bar">
          <button type="button" class="tab-btn" :class="{ active: activeTab === 'assets' }" @click="activeTab = 'assets'">
            {{ ar.assetsCapital.tabAssets }}
          </button>
          <button v-if="canWrite" type="button" class="tab-btn" :class="{ active: activeTab === 'capital' }" @click="activeTab = 'capital'">
            {{ ar.assetsCapital.tabCapital }}
          </button>
        </div>
      </div>

      <!-- Fixed assets tab -->
      <template v-if="activeTab === 'assets'">
        <div class="stats-grid stats-grid-3">
          <StatCard :title="ar.assetsCapital.totalAssets" :value="assetSummary.total" icon="assets" tone="olive" />
          <StatCard :title="ar.assetsCapital.cashPurchases" :value="assetSummary.cash_total" icon="cash" tone="sage" />
          <StatCard :title="ar.assetsCapital.creditPurchases" :value="assetSummary.credit_total" icon="liabilities" tone="danger" />
        </div>

        <div v-if="canWrite" class="card no-print" style="margin: 0 20px 20px">
          <div class="card-header">
            <h3 class="card-title">
              <span>{{ editingAssetId ? ar.assetsCapital.assetsEditTitle : ar.assetsCapital.assetsFormTitle }}</span>
              <span v-if="editingAssetId" class="badge badge-info">رقم {{ editingAssetId }}</span>
            </h3>
            <button v-if="editingAssetId" type="button" class="btn btn-sm btn-outline" @click="cancelEditAsset">
              {{ ar.buttons.cancel }}
            </button>
          </div>
          <form class="card-body" @submit.prevent="submitAssetForm">
            <div class="form-grid form-grid-4">
              <div class="form-field">
                <label for="asset-date">{{ ar.fields.date }} <span class="req">*</span></label>
                <input id="asset-date" v-model="assetForm.date" type="date" dir="ltr" :min="startDate" required />
              </div>
              <div class="form-field">
                <label for="asset-name">{{ ar.fields.assetName }} <span class="req">*</span></label>
                <input id="asset-name" v-model="assetForm.asset_name" type="text" required :placeholder="ar.fields.assetName" />
              </div>
              <div class="form-field">
                <label for="asset-supplier">{{ ar.fields.supplierOrContributor }}</label>
                <input id="asset-supplier" v-model="assetForm.supplier" type="text" :placeholder="ar.fields.supplierOrContributor" />
              </div>
              <div class="form-field">
                <label for="asset-cost">{{ ar.fields.amountNis }} <span class="req">*</span></label>
                <MoneyInput id="asset-cost" v-model="assetForm.cost" required />
              </div>
              <div class="form-field span-2">
                <label for="asset-type">{{ ar.fields.acquisitionType }} <span class="req">*</span></label>
                <select id="asset-type" v-model="assetForm.acquisition_type">
                  <option v-for="opt in acquisitionOptions" :key="opt.value" :value="opt.value">{{ opt.label }}</option>
                </select>
              </div>
              <div class="form-field span-2">
                <label for="asset-notes">{{ ar.fields.notesOptional }}</label>
                <input id="asset-notes" v-model="assetForm.notes" type="text" />
              </div>
            </div>

            <div class="alert alert-info">
              <Icon name="info" :size="20" />
              <p>{{ assetHint }}</p>
            </div>

            <div class="form-actions">
              <button type="submit" class="btn btn-primary" :disabled="savingAsset">
                <Icon :name="editingAssetId ? 'check' : 'plus'" :size="18" />
                <span>{{ savingAsset ? ar.messages.loading : (editingAssetId ? ar.buttons.saveChanges : ar.buttons.newAsset) }}</span>
              </button>
              <button v-if="editingAssetId" type="button" class="btn btn-outline" @click="cancelEditAsset">
                {{ ar.buttons.cancel }}
              </button>
            </div>
          </form>
        </div>

        <div class="card-body card-body-flush">
          <div class="card-header" style="padding-inline: 20px">
            <h3 class="card-title">{{ ar.assetsCapital.assetsRegisterTitle }}</h3>
          </div>
          <div class="padded-filters no-print">
            <DateFilters :model-value="assetRange" @update:model-value="assetRange = $event" @change="onAssetRangeChange" />
          </div>
          <DataTable
            :columns="assetColumns"
            :rows="assetRows"
            :loading="loadingAssets"
            :totals="{ cost: assetSummary.total }"
            :empty-text="ar.assetsCapital.emptyAssets"
          >
            <template #cell-acquisition_type="{ row }">
              <span class="badge" :class="row.acquisition_type === 'owner_contribution' ? 'badge-info' : (row.acquisition_type === 'credit_purchase' ? 'badge-warning' : 'badge-success')">
                {{ ar.acquisitionTypes[row.acquisition_type] || '—' }}
              </span>
            </template>
            <template #cell-actions="{ row }">
              <div class="row-actions no-print">
                <button type="button" class="btn btn-xs btn-outline" @click="startEditAsset(row)">
                  <Icon name="edit" :size="14" />
                  <span>{{ ar.buttons.edit }}</span>
                </button>
                <button type="button" class="btn btn-xs btn-danger-outline" @click="voidTarget = { kind: 'asset', row }">
                  <Icon name="ban" :size="14" />
                  <span>{{ ar.buttons.void }}</span>
                </button>
              </div>
            </template>
          </DataTable>
        </div>
      </template>

      <!-- Owner capital tab -->
      <template v-else>
        <div class="stats-grid stats-grid-3">
          <StatCard :title="ar.assetsCapital.cashCapital" :value="cashCapitalTotal" icon="cash" tone="olive" />
          <StatCard :title="ar.assetsCapital.inKindContributions" :value="inKindTotal" icon="assets" tone="sage" />
          <StatCard :title="ar.assetsCapital.totalCapital" :value="capitalLedger301" icon="shield" tone="sage" />
        </div>

        <div class="card no-print" style="margin: 0 20px 20px">
          <div class="card-header">
            <h3 class="card-title">
              <span>{{ editingCapitalId ? ar.assetsCapital.capitalEditTitle : ar.assetsCapital.capitalFormTitle }}</span>
              <span v-if="editingCapitalId" class="badge badge-info">رقم {{ editingCapitalId }}</span>
            </h3>
            <button v-if="editingCapitalId" type="button" class="btn btn-sm btn-outline" @click="cancelEditCapital">
              {{ ar.buttons.cancel }}
            </button>
          </div>
          <form class="card-body" @submit.prevent="submitCapitalForm">
            <div class="form-grid form-grid-4">
              <div class="form-field">
                <label for="cap-date">{{ ar.fields.date }} <span class="req">*</span></label>
                <input id="cap-date" v-model="capitalForm.date" type="date" dir="ltr" :min="startDate" required />
              </div>
              <div class="form-field">
                <label for="cap-source">{{ ar.fields.sourceName }} <span class="req">*</span></label>
                <input id="cap-source" v-model="capitalForm.source_name" type="text" required :placeholder="ar.fields.sourceName" />
              </div>
              <div class="form-field">
                <label for="cap-amount">{{ ar.fields.amountNis }} <span class="req">*</span></label>
                <MoneyInput id="cap-amount" v-model="capitalForm.amount" required />
              </div>
              <div class="form-field">
                <label for="cap-notes">{{ ar.fields.notesOptional }}</label>
                <input id="cap-notes" v-model="capitalForm.notes" type="text" />
              </div>
            </div>

            <div class="alert alert-info">
              <Icon name="info" :size="20" />
              <p>{{ ar.assetsCapital.capitalHint }}</p>
            </div>

            <div class="form-actions">
              <button type="submit" class="btn btn-primary" :disabled="savingCapital">
                <Icon :name="editingCapitalId ? 'check' : 'plus'" :size="18" />
                <span>{{ savingCapital ? ar.messages.loading : (editingCapitalId ? ar.buttons.saveChanges : ar.buttons.newCapital) }}</span>
              </button>
              <button v-if="editingCapitalId" type="button" class="btn btn-outline" @click="cancelEditCapital">
                {{ ar.buttons.cancel }}
              </button>
            </div>
          </form>
        </div>

        <div class="card-body card-body-flush">
          <div class="card-header" style="padding-inline: 20px">
            <h3 class="card-title">{{ ar.assetsCapital.capitalRegisterTitle }}</h3>
          </div>
          <DataTable
            :columns="capitalColumns"
            :rows="capitalRows"
            :loading="loadingCapital"
            :totals="{ amount: cashCapitalTotal }"
            :empty-text="ar.assetsCapital.emptyCapital"
          >
            <template #cell-actions="{ row }">
              <div class="row-actions no-print">
                <button type="button" class="btn btn-xs btn-outline" @click="startEditCapital(row)">
                  <Icon name="edit" :size="14" />
                  <span>{{ ar.buttons.edit }}</span>
                </button>
                <button type="button" class="btn btn-xs btn-danger-outline" @click="voidTarget = { kind: 'capital', row }">
                  <Icon name="ban" :size="14" />
                  <span>{{ ar.buttons.void }}</span>
                </button>
              </div>
            </template>
          </DataTable>
        </div>
      </template>
    </div>

    <ReasonModal
      :open="Boolean(voidTarget)"
      :title="voidTitle"
      :loading="voiding"
      @close="voidTarget = null"
      @confirm="confirmVoid"
    />
  </section>
</template>
