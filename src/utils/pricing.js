// Pure frontend helpers for the Pricing Analysis page (live preview only).
// The core service remains the validation authority when saving.

const EASTERN_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';

export const PRICING_GREEN_BELOW_PERCENT = 28;
export const PRICING_YELLOW_MAX_PERCENT = 35;
export const MATERIAL_COST_MAX_DECIMALS = 5;
export const QUANTITY_MAX_DECIMALS = 3;
export const MATERIAL_UNITS_PER_NIS = 100000;
export const QUANTITY_MILLI = 1000;
export const MAX_BATCH_YIELD = 100000;
export const DEFAULT_TARGET_PERCENTAGE = 30;

export const PRICING_UNITS = Object.freeze({
  g: Object.freeze({ family: 'mass', factor: 1 }),
  kg: Object.freeze({ family: 'mass', factor: 1000 }),
  ml: Object.freeze({ family: 'volume', factor: 1 }),
  l: Object.freeze({ family: 'volume', factor: 1000 }),
  piece: Object.freeze({ family: 'count', factor: 1 }),
  unit: Object.freeze({ family: 'count', factor: 1 }),
});
export const PRICING_UNIT_KEYS = Object.freeze(Object.keys(PRICING_UNITS));

function normalizeDigits(input) {
  return String(input ?? '')
    .replace(/[٠-٩]/g, (ch) => String(EASTERN_DIGITS.indexOf(ch)))
    .replace(/[۰-۹]/g, (ch) => String(PERSIAN_DIGITS.indexOf(ch)));
}

function normalizeNumericText(input) {
  return normalizeDigits(input)
    .replace(/٫/g, '.')
    .replace(/,/g, '.')
    .replace(/₪/g, '')
    .replace(/\s+/g, '')
    .trim();
}

function parseScaledNis(value, { allowZero = false, maxDecimals = 2, scale = 100 } = {}) {
  if (value === null || value === undefined) return null;
  const normalized = normalizeNumericText(value);
  if (!normalized || !new RegExp(`^\\d+(\\.\\d{1,${maxDecimals}})?$`).test(normalized)) return null;
  const units = Math.round(Number(normalized) * scale);
  if (!Number.isSafeInteger(units)) return null;
  if (allowZero ? units < 0 : units <= 0) return null;
  return units;
}

/** Parses a selling price NIS input (up to 2 decimals) into integer agorots; null when invalid. */
export function parsePricingNis(value, { allowZero = false } = {}) {
  return parseScaledNis(value, { allowZero, maxDecimals: 2, scale: 100 });
}

/** Parses a material cost NIS input (up to 5 decimals) into integer units; null when invalid. */
export function parseMaterialCostNis(value, { allowZero = false } = {}) {
  return parseScaledNis(value, { allowZero, maxDecimals: MATERIAL_COST_MAX_DECIMALS, scale: MATERIAL_UNITS_PER_NIS });
}

/** Parses an ingredient quantity (up to 3 decimals, > 0) into integer thousandths; null when invalid. */
export function parseQuantityMilli(value) {
  return parseScaledNis(value, { allowZero: false, maxDecimals: QUANTITY_MAX_DECIMALS, scale: QUANTITY_MILLI });
}

/** Parses a positive integer batch yield (1..100000); blank defaults to 1. */
export function parseBatchYield(value) {
  if (value === undefined || value === null || String(value).trim() === '') return 1;
  const normalized = normalizeDigits(value).replace(/\s+/g, '').trim();
  if (!/^\d+$/.test(normalized)) return null;
  const count = Number(normalized);
  if (!Number.isSafeInteger(count) || count < 1 || count > MAX_BATCH_YIELD) return null;
  return count;
}

/** Parses a target percentage (0.01..100, up to 2 decimals); blank defaults to 30. */
export function parseTargetPercentage(value) {
  if (value === undefined || value === null || String(value).trim() === '') {
    return DEFAULT_TARGET_PERCENTAGE;
  }
  const normalized = normalizeNumericText(value).replace(/%/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) return null;
  const percent = Number(normalized);
  if (!Number.isFinite(percent) || percent <= 0 || percent > 100) return null;
  return Math.round(percent * 100) / 100;
}

/**
 * Computes an ingredient line cost in 1/100000 NIS units from a form row
 * ({ quantity, unit, price, price_unit }) or a saved structured ingredient
 * ({ quantity, unit, price_units, price_unit }). Returns null when invalid.
 */
export function computeIngredientCostUnits(item) {
  if (!item || typeof item !== 'object') return null;
  const quantityMilli = parseQuantityMilli(item.quantity);
  if (quantityMilli === null) return null;
  const usedUnit = PRICING_UNITS[item.unit];
  const pricedUnit = PRICING_UNITS[item.price_unit];
  if (!usedUnit || !pricedUnit || usedUnit.family !== pricedUnit.family) return null;
  let priceUnits;
  if (item.price_units !== undefined && item.price_units !== null) {
    const n = Number(item.price_units);
    if (!Number.isSafeInteger(n) || n < 0) return null;
    priceUnits = n;
  } else {
    priceUnits = parseMaterialCostNis(item.price, { allowZero: true });
    if (priceUnits === null) return null;
  }
  const numerator = quantityMilli * usedUnit.factor * priceUnits;
  const denominator = QUANTITY_MILLI * pricedUnit.factor;
  if (!Number.isSafeInteger(numerator)) return null;
  const units = Math.round(numerator / denominator);
  if (!Number.isSafeInteger(units) || units < 0) return null;
  return units;
}

function roundTo(value, digits) {
  if (!Number.isFinite(value)) return 0;
  const factor = 10 ** digits;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

function emptyMetrics() {
  return {
    valid: false,
    percentage: null,
    level: null,
    materialBatchTotal: null,
    materialPerPiece: null,
    packagingPerPiece: null,
    totalCostPerPiece: null,
    profitPerPiece: null,
    profitMarginPercentage: null,
    totalCostPercentage: null,
    batchProfit: null,
    suggestedSellingPrice: null,
  };
}

/**
 * Full live preview (same boundaries and formulas as the core):
 * green < 28%, yellow 28%–35% inclusive, red > 35%.
 */
export function computePricingMetrics({
  sellingValue,
  materialUnits,
  batchYield = '1',
  packagingCostValue = '',
  targetValue = String(DEFAULT_TARGET_PERCENTAGE),
} = {}) {
  const selling = parsePricingNis(sellingValue, { allowZero: false });
  const yieldCount = parseBatchYield(batchYield);
  if (selling === null || yieldCount === null
    || !Number.isSafeInteger(materialUnits) || materialUnits < 0) {
    return emptyMetrics();
  }
  let packagingUnits = 0;
  if (packagingCostValue !== undefined && packagingCostValue !== null
    && String(packagingCostValue).trim() !== '') {
    const parsed = parseMaterialCostNis(packagingCostValue, { allowZero: true });
    if (parsed === null) return emptyMetrics();
    packagingUnits = parsed;
  }
  const targetPercent = parseTargetPercentage(targetValue);

  const scale = yieldCount * selling;
  let level;
  if (materialUnits < PRICING_GREEN_BELOW_PERCENT * 10 * scale) level = 'green';
  else if (materialUnits <= PRICING_YELLOW_MAX_PERCENT * 10 * scale) level = 'yellow';
  else level = 'red';
  const percentage = Math.round((materialUnits * 10) / scale) / 100;

  const sellingNis = selling / 100;
  const materialBatchTotal = materialUnits / MATERIAL_UNITS_PER_NIS;
  const materialPerPiece = materialUnits / (MATERIAL_UNITS_PER_NIS * yieldCount);
  const packagingPerPiece = packagingUnits / MATERIAL_UNITS_PER_NIS;
  const totalCostPerPiece = materialPerPiece + packagingPerPiece;
  const profitPerPiece = sellingNis - totalCostPerPiece;
  const profitMarginPercentage = sellingNis > 0 ? (profitPerPiece / sellingNis) * 100 : 0;
  const totalCostPercentage = sellingNis > 0 ? (totalCostPerPiece / sellingNis) * 100 : 0;

  let suggestedSellingPrice = null;
  if (targetPercent !== null) {
    if (materialUnits <= 0) {
      suggestedSellingPrice = 0;
    } else {
      const denominator = 10 * yieldCount * Math.round(targetPercent * 100);
      const agorots = denominator > 0
        ? Math.ceil((materialUnits * 100) / denominator - 1e-9)
        : 0;
      suggestedSellingPrice = Math.round(Math.max(0, agorots)) / 100;
    }
  }

  return {
    valid: true,
    percentage,
    level,
    materialBatchTotal: roundTo(materialBatchTotal, 5),
    materialPerPiece: roundTo(materialPerPiece, 5),
    packagingPerPiece: roundTo(packagingPerPiece, 5),
    totalCostPerPiece: roundTo(totalCostPerPiece, 5),
    profitPerPiece: roundTo(profitPerPiece, 5),
    profitMarginPercentage: roundTo(profitMarginPercentage, 2),
    totalCostPercentage: roundTo(totalCostPercentage, 2),
    batchProfit: roundTo(profitPerPiece * yieldCount, 5),
    suggestedSellingPrice: suggestedSellingPrice === null ? null : roundTo(suggestedSellingPrice, 2),
  };
}

/** Live preview from a material cost already expressed in 1/100000 NIS units. */
export function computePricingPreviewFromUnits(sellingValue, materialUnits) {
  const selling = parsePricingNis(sellingValue, { allowZero: false });
  if (selling === null || !Number.isSafeInteger(materialUnits) || materialUnits < 0) {
    return { valid: false, percentage: null, level: null };
  }
  let level;
  if (materialUnits < PRICING_GREEN_BELOW_PERCENT * 10 * selling) level = 'green';
  else if (materialUnits <= PRICING_YELLOW_MAX_PERCENT * 10 * selling) level = 'yellow';
  else level = 'red';
  return {
    valid: true,
    percentage: Math.round((materialUnits * 10) / selling) / 100,
    level,
  };
}

/** Converts material cost units (1/100000 NIS) to a clean input string for editing. */
export function materialUnitsToNisInput(units) {
  const num = Number(units);
  if (!Number.isFinite(num)) return '';
  return String(Number((num / MATERIAL_UNITS_PER_NIS).toFixed(MATERIAL_COST_MAX_DECIMALS)));
}

/**
 * Live preview using exact integer arithmetic (same boundaries as the core):
 * green < 28%, yellow 28%–35% inclusive, red > 35%.
 */
export function computePricingPreview(sellingValue, materialValue) {
  const material = parseMaterialCostNis(materialValue, { allowZero: true });
  if (material === null) {
    return { valid: false, percentage: null, level: null };
  }
  return computePricingPreviewFromUnits(sellingValue, material);
}
