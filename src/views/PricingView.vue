<script setup>
import { computed, onMounted, ref } from 'vue';
import { call } from '../api/bridge.js';
import { authState } from '../auth/state.js';
import { ar } from '../i18n/ar.js';
import { agorotsToNisInput, formatDate, formatNumber, sanitizeDecimalInput } from '../utils/format.js';
import {
  computeIngredientCostUnits, computePricingMetrics, parseMaterialCostNis,
  parsePricingNis, parseBatchYield, parseTargetPercentage, materialUnitsToNisInput,
  MATERIAL_COST_MAX_DECIMALS, PRICING_UNIT_KEYS,
} from '../utils/pricing.js';
import { notifyError, notifySuccess } from '../stores/app.js';
import PageHeader from '../components/PageHeader.vue';
import DataTable from '../components/DataTable.vue';
import Modal from '../components/Modal.vue';
import Icon from '../components/Icon.vue';

const MATERIAL_UNITS_PER_NIS = 100000;

const loading = ref(false);
const saving = ref(false);
const deleting = ref(false);
const rows = ref([]);
const deleteTarget = ref(null);
const editingId = ref(null);
let ingredientKey = 0;

function newIngredient() {
  ingredientKey += 1;
  return {
    key: ingredientKey,
    name: '',
    quantity: '',
    unit: 'g',
    price: '',
    price_unit: 'kg',
  };
}

function emptyForm() {
  return {
    product_name: '',
    selling_price: '',
    batch_yield: '1',
    packaging_cost: '',
    target_percentage: '30',
    ingredients: [newIngredient()],
  };
}
const form = ref(emptyForm());

const canWrite = computed(() => authState.user?.role !== 'read_only');

const ingredientSummary = computed(() => {
  let totalUnits = 0;
  let allValid = form.value.ingredients.length > 0;
  const lines = form.value.ingredients.map((item) => {
    const name = String(item.name ?? '').trim();
    const lineUnits = computeIngredientCostUnits(item);
    const valid = Boolean(name) && name.length <= 120 && lineUnits !== null;
    if (!valid) {
      allValid = false;
    } else {
      totalUnits += lineUnits;
    }
    return { valid, lineUnits };
  });
  return { allValid, totalUnits, lines };
});

const preview = computed(() => {
  if (!ingredientSummary.value.allValid) {
    return computePricingMetrics({ sellingValue: '', materialUnits: -1 });
  }
  return computePricingMetrics({
    sellingValue: form.value.selling_price,
    materialUnits: ingredientSummary.value.totalUnits,
    batchYield: form.value.batch_yield,
    packagingCostValue: form.value.packaging_cost,
    targetValue: form.value.target_percentage,
  });
});

const packagingValid = computed(() => {
  const raw = String(form.value.packaging_cost ?? '').trim();
  if (!raw) return true;
  return parseMaterialCostNis(raw, { allowZero: true }) !== null;
});

const formValid = computed(() => {
  const name = String(form.value.product_name ?? '').trim();
  const selling = parsePricingNis(form.value.selling_price, { allowZero: false });
  const yieldCount = parseBatchYield(form.value.batch_yield);
  const target = parseTargetPercentage(form.value.target_percentage);
  return Boolean(name) && name.length <= 120 && selling !== null
    && yieldCount !== null && packagingValid.value && target !== null
    && ingredientSummary.value.allValid;
});

const levelLabels = {
  green: ar.pricingView.levelGreenLabel,
  yellow: ar.pricingView.levelYellowLabel,
  red: ar.pricingView.levelRedLabel,
};

const columns = computed(() => {
  const base = [
    { key: 'product_name', label: ar.fields.productName, width: '170px', minWidth: '170px' },
    { key: 'ingredients', label: ar.pricingView.ingredientsColumn, minWidth: '220px' },
    { key: 'selling_price_agorots', label: ar.pricingView.sellingPriceShort, type: 'money', width: '92px' },
    { key: 'batch_yield', label: ar.pricingView.columnYield, align: 'center', width: '96px' },
    { key: 'material_cost_per_piece', label: ar.pricingView.columnMaterialPerPiece, align: 'center', width: '130px' },
    { key: 'material_cost_percentage', label: ar.pricingView.percentageColumn, align: 'center', width: '1%', minWidth: '68px' },
    { key: 'total_cost_per_piece', label: ar.pricingView.columnTotalCost, align: 'center', width: '120px' },
    { key: 'profit_per_piece', label: ar.pricingView.columnProfit, align: 'center', width: '112px' },
    { key: 'profit_margin_percentage', label: ar.pricingView.columnProfitMargin, align: 'center', width: '104px' },
    { key: 'created_at', label: ar.pricingView.savedAt, type: 'date', width: '116px' },
  ];
  if (canWrite.value) {
    base.push({ key: 'actions', label: ar.fields.actions, align: 'center', width: '108px' });
  }
  return base;
});

function onAmountInput(field, event) {
  const maxDecimals = field === 'selling_price' ? 2 : MATERIAL_COST_MAX_DECIMALS;
  const cleaned = sanitizeDecimalInput(event.target.value, { maxDecimals });
  if (event.target.value !== cleaned) event.target.value = cleaned;
  form.value[field] = cleaned;
}

function onIntegerInput(field, event) {
  const cleaned = sanitizeDecimalInput(event.target.value, { maxDecimals: 0 });
  if (event.target.value !== cleaned) event.target.value = cleaned;
  form.value[field] = cleaned;
}

function onPercentageInput(event) {
  const cleaned = sanitizeDecimalInput(event.target.value, { maxDecimals: 2 });
  if (event.target.value !== cleaned) event.target.value = cleaned;
  form.value.target_percentage = cleaned;
}

function onQuantityInput(index, event) {
  const cleaned = sanitizeDecimalInput(event.target.value, { maxDecimals: 3 });
  if (event.target.value !== cleaned) event.target.value = cleaned;
  form.value.ingredients[index].quantity = cleaned;
}

function onIngredientPriceInput(index, event) {
  const cleaned = sanitizeDecimalInput(event.target.value, { maxDecimals: MATERIAL_COST_MAX_DECIMALS });
  if (event.target.value !== cleaned) event.target.value = cleaned;
  form.value.ingredients[index].price = cleaned;
}

function addIngredient() {
  form.value.ingredients.push(newIngredient());
}

function removeIngredient(index) {
  form.value.ingredients.splice(index, 1);
}

function clearForm() {
  editingId.value = null;
  form.value = emptyForm();
}

function cancelEdit() {
  clearForm();
}

function startEdit(row) {
  if (!canWrite.value) return;
  editingId.value = row.id;
  const ingredients = Array.isArray(row.ingredients) && row.ingredients.length
    ? row.ingredients.map((item) => {
      ingredientKey += 1;
      if (item.unit && item.price_unit) {
        return {
          key: ingredientKey,
          name: item.name || '',
          quantity: String(item.quantity ?? ''),
          unit: item.unit,
          price: materialUnitsToNisInput(item.price_units),
          price_unit: item.price_unit,
        };
      }
      // Legacy row: quantity was free text and cost was the whole line cost.
      return {
        key: ingredientKey,
        name: item.name || '',
        quantity: '1',
        unit: 'unit',
        price: materialUnitsToNisInput(item.cost_units),
        price_unit: 'unit',
      };
    })
    : [{
      key: (ingredientKey += 1),
      name: ar.pricingView.defaultIngredientName,
      quantity: '1',
      unit: 'unit',
      price: materialUnitsToNisInput(row.material_cost_units),
      price_unit: 'unit',
    }];
  form.value = {
    product_name: row.product_name || '',
    selling_price: agorotsToNisInput(row.selling_price_agorots),
    batch_yield: String(row.batch_yield || 1),
    packaging_cost: row.packaging_cost_units ? materialUnitsToNisInput(row.packaging_cost_units) : '',
    target_percentage: row.target_percentage_bp
      ? String(Number((row.target_percentage_bp / 100).toFixed(2)))
      : '30',
    ingredients,
  };
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function unitLabel(key) {
  return ar.pricingView.units[key] || key || '';
}

function ingredientQuantityLabel(item) {
  if (!item.unit) return item.quantity || '';
  const unit = unitLabel(item.unit);
  return `${item.quantity} ${unit}`.trim();
}

function productInitial(name) {
  const text = String(name ?? '').trim();
  return text ? text.charAt(0) : '•';
}

function formatNis(value, digits = 2) {
  return `${formatNumber(value, digits)} ${ar.app.currencySymbol}`;
}

async function loadRows() {
  loading.value = true;
  try {
    const list = await call('list_pricing_analyses');
    rows.value = list.map((row) => ({
      ...row,
      _rowClass: `pricing-row-${row.level || 'green'}`,
    }));
  } catch (err) {
    notifyError(err);
  } finally {
    loading.value = false;
  }
}

async function saveAnalysis() {
  if (!canWrite.value) return;
  if (!formValid.value) {
    notifyError(ar.pricingView.invalidInput);
    return;
  }
  saving.value = true;
  try {
    const payload = {
      product_name: form.value.product_name.trim(),
      selling_price: form.value.selling_price,
      batch_yield: form.value.batch_yield,
      packaging_cost: String(form.value.packaging_cost ?? '').trim() || '0',
      target_percentage: form.value.target_percentage,
      ingredients: form.value.ingredients.map((item) => ({
        name: item.name.trim(),
        quantity: item.quantity,
        unit: item.unit,
        price: item.price,
        price_unit: item.price_unit,
      })),
    };
    if (editingId.value) {
      await call('update_pricing_analysis', { id: editingId.value, ...payload });
      notifySuccess(ar.pricingView.updatedSuccess);
    } else {
      await call('create_pricing_analysis', payload);
      notifySuccess(ar.pricingView.savedSuccess);
    }
    clearForm();
    await loadRows();
  } catch (err) {
    notifyError(err);
  } finally {
    saving.value = false;
  }
}

async function confirmDelete() {
  if (!deleteTarget.value || !canWrite.value) return;
  deleting.value = true;
  try {
    await call('delete_pricing_analysis', { id: deleteTarget.value.id });
    notifySuccess(ar.pricingView.deletedSuccess);
    if (editingId.value === deleteTarget.value.id) clearForm();
    deleteTarget.value = null;
    await loadRows();
  } catch (err) {
    notifyError(err);
  } finally {
    deleting.value = false;
  }
}

onMounted(loadRows);
</script>

<template>
  <section class="view-section pricing-view">
    <PageHeader
      :title="ar.pricingView.title"
      :subtitle="ar.pricingView.subtitle"
      icon="pricing"
      :loading="loading"
      @refresh="loadRows"
    />

    <div v-if="!canWrite" class="alert alert-info no-print">
      <Icon name="info" :size="20" />
      <p>{{ ar.pricingView.readOnlyNote }}</p>
    </div>

    <div class="card no-print">
      <div class="card-header">
        <h3 class="card-title">
          <Icon name="pricing" :size="18" />
          <span>{{ editingId ? ar.pricingView.editFormTitle : ar.pricingView.formTitle }}</span>
          <span v-if="editingId" class="badge badge-info">رقم {{ editingId }}</span>
        </h3>
        <button v-if="editingId" type="button" class="btn btn-sm btn-outline" @click="cancelEdit">
          {{ ar.pricingView.cancelEdit }}
        </button>
      </div>
      <form class="card-body" @submit.prevent="saveAnalysis">
        <div class="form-grid form-grid-2">
          <div class="form-field">
            <label for="pricing-product">{{ ar.fields.productName }} <span class="req">*</span></label>
            <input
              id="pricing-product"
              v-model="form.product_name"
              type="text"
              maxlength="120"
              :placeholder="ar.fields.productName"
            />
          </div>
          <div class="form-field">
            <label for="pricing-selling">{{ ar.pricingView.sellingPrice }} <span class="req">*</span></label>
            <div class="money-input-wrap">
              <input
                id="pricing-selling"
                :value="form.selling_price"
                type="text"
                inputmode="decimal"
                class="money-input num"
                dir="ltr"
                placeholder="0"
                autocomplete="off"
                @input="onAmountInput('selling_price', $event)"
              />
              <span class="currency-suffix" aria-hidden="true">{{ ar.app.currencySymbol }}</span>
            </div>
          </div>
        </div>

        <div class="form-grid form-grid-3 pricing-batch-grid">
          <div class="form-field">
            <label for="pricing-yield">{{ ar.pricingView.batchYield }} <span class="req">*</span></label>
            <input
              id="pricing-yield"
              :value="form.batch_yield"
              type="text"
              inputmode="numeric"
              class="num"
              dir="ltr"
              maxlength="6"
              placeholder="1"
              autocomplete="off"
              @input="onIntegerInput('batch_yield', $event)"
            />
          </div>
          <div class="form-field">
            <label for="pricing-packaging">{{ ar.pricingView.packagingCost }}</label>
            <div class="money-input-wrap">
              <input
                id="pricing-packaging"
                :value="form.packaging_cost"
                type="text"
                inputmode="decimal"
                class="money-input num"
                dir="ltr"
                placeholder="0"
                autocomplete="off"
                @input="onAmountInput('packaging_cost', $event)"
              />
              <span class="currency-suffix" aria-hidden="true">{{ ar.app.currencySymbol }}</span>
            </div>
          </div>
          <div class="form-field">
            <label for="pricing-target">{{ ar.pricingView.targetPercentage }}</label>
            <div class="money-input-wrap">
              <input
                id="pricing-target"
                :value="form.target_percentage"
                type="text"
                inputmode="decimal"
                class="money-input num"
                dir="ltr"
                placeholder="30"
                autocomplete="off"
                @input="onPercentageInput($event)"
              />
              <span class="currency-suffix" aria-hidden="true">%</span>
            </div>
          </div>
        </div>
        <p class="form-hint">{{ ar.pricingView.batchYieldHint }}</p>

        <div class="pricing-ingredients">
          <div class="pricing-ingredients-head">
            <h4>{{ ar.pricingView.ingredientsTitle }}</h4>
            <button type="button" class="btn btn-sm btn-outline" @click="addIngredient">
              <Icon name="plus" :size="15" />
              <span>{{ ar.pricingView.addIngredient }}</span>
            </button>
          </div>
          <p class="form-hint pricing-ingredients-hint">{{ ar.pricingView.ingredientsHint }}</p>

          <p v-if="!form.ingredients.length" class="form-hint">{{ ar.pricingView.ingredientsEmpty }}</p>

          <div v-for="(item, index) in form.ingredients" :key="item.key" class="pricing-ingredient-row">
            <div class="form-field">
              <label :for="`pricing-ing-name-${item.key}`">{{ ar.pricingView.ingredientName }} <span class="req">*</span></label>
              <input
                :id="`pricing-ing-name-${item.key}`"
                v-model="item.name"
                type="text"
                maxlength="120"
                :placeholder="ar.pricingView.ingredientNamePlaceholder"
              />
            </div>
            <div class="form-field">
              <label :for="`pricing-ing-qty-${item.key}`">{{ ar.pricingView.ingredientQuantity }} <span class="req">*</span></label>
              <input
                :id="`pricing-ing-qty-${item.key}`"
                :value="item.quantity"
                type="text"
                inputmode="decimal"
                class="num"
                dir="ltr"
                placeholder="200"
                autocomplete="off"
                @input="onQuantityInput(index, $event)"
              />
            </div>
            <div class="form-field">
              <label :for="`pricing-ing-unit-${item.key}`">{{ ar.pricingView.ingredientUnit }}</label>
              <select :id="`pricing-ing-unit-${item.key}`" v-model="item.unit">
                <option v-for="unitKey in PRICING_UNIT_KEYS" :key="unitKey" :value="unitKey">
                  {{ unitLabel(unitKey) }}
                </option>
              </select>
            </div>
            <div class="form-field">
              <label :for="`pricing-ing-price-${item.key}`">{{ ar.pricingView.ingredientPrice }} <span class="req">*</span></label>
              <div class="money-input-wrap">
                <input
                  :id="`pricing-ing-price-${item.key}`"
                  :value="item.price"
                  type="text"
                  inputmode="decimal"
                  class="money-input num"
                  dir="ltr"
                  placeholder="0"
                  autocomplete="off"
                  @input="onIngredientPriceInput(index, $event)"
                />
                <span class="currency-suffix" aria-hidden="true">{{ ar.app.currencySymbol }}</span>
              </div>
            </div>
            <div class="form-field">
              <label :for="`pricing-ing-price-unit-${item.key}`">{{ ar.pricingView.ingredientPriceUnit }}</label>
              <select :id="`pricing-ing-price-unit-${item.key}`" v-model="item.price_unit">
                <option v-for="unitKey in PRICING_UNIT_KEYS" :key="unitKey" :value="unitKey">
                  {{ unitLabel(unitKey) }}
                </option>
              </select>
            </div>
            <div class="form-field pricing-line-cost-field">
              <label>{{ ar.pricingView.ingredientLineCost }}</label>
              <div
                class="pricing-line-cost"
                :class="{ 'is-empty': !ingredientSummary.lines[index]?.valid }"
                aria-live="polite"
              >
                <template v-if="ingredientSummary.lines[index]?.valid">
                  <span class="pricing-line-cost-value num" dir="ltr">
                    {{ formatNumber(ingredientSummary.lines[index].lineUnits / MATERIAL_UNITS_PER_NIS, 5) }}
                  </span>
                  <span class="pricing-line-cost-currency" aria-hidden="true">{{ ar.app.currencySymbol }}</span>
                </template>
                <span v-else class="pricing-line-cost-empty">—</span>
              </div>
            </div>
            <div class="pricing-ingredient-actions">
              <button
                type="button"
                class="btn btn-xs btn-danger-outline"
                :disabled="form.ingredients.length === 1"
                :title="ar.pricingView.removeIngredient"
                :aria-label="ar.pricingView.removeIngredient"
                @click="removeIngredient(index)"
              >
                <Icon name="trash" :size="14" />
              </button>
            </div>
          </div>
        </div>

        <div class="form-grid form-grid-2 pricing-total-grid">
          <div class="form-field">
            <label>{{ ar.pricingView.materialTotal }}</label>
            <div class="pricing-total-box" aria-live="polite">
              <span class="num" dir="ltr">
                {{ ingredientSummary.allValid
                  ? formatNis(ingredientSummary.totalUnits / MATERIAL_UNITS_PER_NIS, 5)
                  : '—' }}
              </span>
            </div>
          </div>
          <div class="form-field">
            <label>{{ ar.pricingView.resultTitle }}</label>
            <div
              class="pricing-result"
              :class="preview.valid ? `pricing-level-${preview.level}` : 'pricing-level-empty'"
              aria-live="polite"
            >
              <template v-if="preview.valid">
                <span class="pricing-result-percent" dir="ltr">{{ formatNumber(preview.percentage, 2) }}%</span>
                <span class="pricing-result-badge">{{ levelLabels[preview.level] }}</span>
              </template>
              <span v-else class="pricing-result-empty">{{ ar.pricingView.resultEmpty }}</span>
            </div>
          </div>
        </div>

        <div class="pricing-legend" :aria-label="ar.pricingView.legendTitle">
          <span class="pricing-legend-title">{{ ar.pricingView.legendTitle }}:</span>
          <span class="pricing-chip pricing-chip-green">{{ ar.pricingView.levelGreen }}</span>
          <span class="pricing-chip pricing-chip-yellow">{{ ar.pricingView.levelYellow }}</span>
          <span class="pricing-chip pricing-chip-red">{{ ar.pricingView.levelRed }}</span>
        </div>

        <div v-if="preview.valid" class="pricing-summary">
          <h4>{{ ar.pricingView.summaryTitle }}</h4>
          <div class="pricing-summary-grid">
            <div class="pricing-summary-card">
              <span class="pricing-summary-label">{{ ar.pricingView.materialBatchTotal }}</span>
              <span class="pricing-summary-value num" dir="ltr">{{ formatNis(preview.materialBatchTotal, 5) }}</span>
            </div>
            <div class="pricing-summary-card">
              <span class="pricing-summary-label">{{ ar.pricingView.materialPerPiece }}</span>
              <span class="pricing-summary-value num" dir="ltr">{{ formatNis(preview.materialPerPiece, 5) }}</span>
            </div>
            <div class="pricing-summary-card">
              <span class="pricing-summary-label">{{ ar.pricingView.packagingPerPiece }}</span>
              <span class="pricing-summary-value num" dir="ltr">{{ formatNis(preview.packagingPerPiece, 5) }}</span>
            </div>
            <div class="pricing-summary-card">
              <span class="pricing-summary-label">{{ ar.pricingView.totalCostPerPiece }}</span>
              <span class="pricing-summary-value num" dir="ltr">{{ formatNis(preview.totalCostPerPiece, 5) }}</span>
            </div>
            <div class="pricing-summary-card">
              <span class="pricing-summary-label">{{ ar.pricingView.profitPerPiece }}</span>
              <span
                class="pricing-summary-value num"
                :class="{ 'text-danger': preview.profitPerPiece < 0 }"
                dir="ltr"
              >{{ formatNis(preview.profitPerPiece, 2) }}</span>
            </div>
            <div class="pricing-summary-card">
              <span class="pricing-summary-label">{{ ar.pricingView.profitMargin }}</span>
              <span
                class="pricing-summary-value num"
                :class="{ 'text-danger': preview.profitMarginPercentage < 0 }"
                dir="ltr"
              >{{ formatNumber(preview.profitMarginPercentage, 2) }}%</span>
            </div>
            <div class="pricing-summary-card">
              <span class="pricing-summary-label">{{ ar.pricingView.batchProfit }}</span>
              <span
                class="pricing-summary-value num"
                :class="{ 'text-danger': preview.batchProfit < 0 }"
                dir="ltr"
              >{{ formatNis(preview.batchProfit, 2) }}</span>
            </div>
            <div class="pricing-summary-card" :title="ar.pricingView.suggestedPriceHint">
              <span class="pricing-summary-label">{{ ar.pricingView.suggestedPrice }}</span>
              <span class="pricing-summary-value num" dir="ltr">
                {{ preview.suggestedSellingPrice === null ? '—' : formatNis(preview.suggestedSellingPrice, 2) }}
              </span>
            </div>
          </div>
        </div>

        <p class="form-hint">{{ ar.pricingView.analysisNote }}</p>

        <div class="form-actions">
          <button type="submit" class="btn btn-primary" :disabled="saving || !formValid || !canWrite">
            <Icon :name="editingId ? 'edit' : 'check'" :size="18" />
            <span>{{ saving
              ? ar.messages.loading
              : (editingId ? ar.buttons.saveChanges : ar.pricingView.saveAnalysis) }}</span>
          </button>
          <button type="button" class="btn btn-outline" :disabled="saving" @click="clearForm">
            {{ editingId ? ar.pricingView.cancelEdit : ar.pricingView.clearFields }}
          </button>
        </div>
      </form>
    </div>

    <div class="card pricing-saved-card">
      <div class="card-header pricing-saved-head">
        <h3 class="card-title">
          <Icon name="pricing" :size="18" />
          <span>{{ ar.pricingView.savedTitle }}</span>
        </h3>
        <span class="badge pricing-count-badge">
          {{ ar.pricingView.savedCount }}: {{ formatNumber(rows.length, 0) }}
        </span>
      </div>
      <div class="card-body card-body-flush pricing-saved-body">
        <div class="pricing-saved-table">
          <DataTable
            :columns="columns"
            :rows="rows"
            :loading="loading"
            :empty-text="ar.pricingView.savedEmpty"
          >
            <template #cell-product_name="{ row }">
              <div class="pricing-product-cell">
                <span class="pricing-product-avatar" :class="`pricing-avatar-${row.level}`">
                  {{ productInitial(row.product_name) }}
                </span>
                <span class="pricing-product-name">{{ row.product_name }}</span>
              </div>
            </template>
            <template #cell-ingredients="{ row }">
              <div v-if="row.ingredients?.length" class="pricing-ingredient-list">
                <span v-for="(ing, idx) in row.ingredients" :key="idx" class="pricing-ingredient-chip">
                  <span class="pricing-ingredient-dot" :class="`pricing-dot-${row.level}`" />
                  <span class="pricing-ingredient-main">
                    <span class="pricing-ingredient-name">{{ ing.name }}</span>
                    <span v-if="ingredientQuantityLabel(ing)" class="pricing-ingredient-qty">
                      {{ ingredientQuantityLabel(ing) }}
                    </span>
                  </span>
                  <span class="pricing-ingredient-cost num" dir="ltr">
                    {{ formatNis(ing.cost_units / MATERIAL_UNITS_PER_NIS, 5) }}
                  </span>
                </span>
              </div>
              <span v-else class="text-muted">{{ ar.pricingView.noIngredients }}</span>
            </template>
            <template #cell-batch_yield="{ row }">
              <span class="pricing-piece-badge">
                <span class="num" dir="ltr">{{ formatNumber(row.batch_yield, 0) }}</span>
                <span>{{ ar.pricingView.units.piece }}</span>
              </span>
            </template>
            <template #cell-material_cost_per_piece="{ row }">
              <span class="pricing-num-cell num" dir="ltr">{{ formatNis(row.material_cost_per_piece, 5) }}</span>
            </template>
            <template #cell-material_cost_percentage="{ row }">
              <span class="pricing-chip pricing-chip-strong" :class="`pricing-chip-${row.level}`" dir="ltr">
                <span class="pricing-chip-dot" aria-hidden="true" />
                {{ formatNumber(row.material_cost_percentage, 2) }}%
              </span>
            </template>
            <template #cell-total_cost_per_piece="{ row }">
              <span class="pricing-num-cell num" dir="ltr">{{ formatNis(row.total_cost_per_piece, 5) }}</span>
            </template>
            <template #cell-profit_per_piece="{ row }">
              <span
                class="pricing-profit-value num"
                :class="row.profit_per_piece < 0 ? 'is-negative' : 'is-positive'"
                dir="ltr"
              >
                {{ formatNis(row.profit_per_piece, 2) }}
              </span>
            </template>
            <template #cell-profit_margin_percentage="{ row }">
              <span
                class="pricing-margin-badge num"
                :class="row.profit_margin_percentage < 0 ? 'is-negative' : 'is-positive'"
                dir="ltr"
              >
                {{ formatNumber(row.profit_margin_percentage, 2) }}%
              </span>
            </template>
            <template #cell-created_at="{ row }">
              <span class="pricing-date-cell">
                <Icon name="calendar" :size="14" />
                <span>{{ formatDate(row.created_at) }}</span>
              </span>
            </template>
            <template #cell-actions="{ row }">
              <div class="row-actions pricing-row-actions no-print">
                <button type="button" class="btn btn-xs btn-outline pricing-action-btn" @click="startEdit(row)">
                  <Icon name="edit" :size="14" />
                  <span>{{ ar.pricingView.editAnalysis }}</span>
                </button>
                <button
                  type="button"
                  class="btn btn-xs btn-danger-outline pricing-action-btn"
                  @click="deleteTarget = row"
                >
                  <Icon name="trash" :size="14" />
                  <span>{{ ar.pricingView.deleteAnalysis }}</span>
                </button>
              </div>
            </template>
          </DataTable>
        </div>
      </div>
    </div>

    <Modal
      :open="Boolean(deleteTarget)"
      :title="ar.pricingView.confirmDeleteTitle"
      size="sm"
      :persistent="deleting"
      @close="deleteTarget = null"
    >
      <div class="alert alert-warning">
        <Icon name="alert" :size="20" />
        <p>{{ ar.pricingView.confirmDeleteMessage }}</p>
      </div>
      <p v-if="deleteTarget" class="pricing-delete-target">
        <strong>{{ ar.fields.productName }}:</strong> {{ deleteTarget.product_name }}
      </p>
      <template #footer>
        <button type="button" class="btn btn-outline" :disabled="deleting" @click="deleteTarget = null">
          {{ ar.buttons.cancel }}
        </button>
        <button type="button" class="btn btn-danger" :disabled="deleting" @click="confirmDelete">
          <Icon name="ban" :size="16" />
          <span>{{ deleting ? ar.messages.loading : ar.pricingView.confirmDelete }}</span>
        </button>
      </template>
    </Modal>
  </section>
</template>
