// Pricing Analysis (تحليل التسعير) — completely isolated, analysis-only service.
// It only reads/writes the standalone `pricing_analyses` table. It never posts
// journal entries, never touches inventory, cash, sales, purchases, expenses,
// wastage, liabilities, or any other accounting data, and it has no link to
// COGS (501), Inventory (104), or any real cost in the system.

import { AppError } from '../errors.js';
import { assertListLimit } from './helpers.js';

export const MATERIAL_COST_GREEN_BELOW_PERCENT = 28;
export const MATERIAL_COST_YELLOW_MAX_PERCENT = 35;
export const MAX_PRODUCT_NAME_LENGTH = 120;
export const MAX_INGREDIENT_NAME_LENGTH = 120;
export const MAX_INGREDIENT_QUANTITY_LENGTH = 60;
export const MAX_BATCH_YIELD = 100000;
// Selling price uses agorots (2 decimals). Material cost supports up to 5
// decimals, stored as integer units of 1/100000 NIS.
export const AGOROTS_PER_NIS = 100;
export const MATERIAL_UNITS_PER_NIS = 100000;
export const DEFAULT_TARGET_PERCENTAGE_BP = 3000; // 30.00%
export const QUANTITY_MILLI = 1000;

// Ingredient unit definitions. Mass/volume units convert within the same
// family; count units (piece/unit) convert 1:1. `factor` is relative to the
// family base unit (gram / millilitre / piece).
export const PRICING_UNITS = Object.freeze({
  g: Object.freeze({ family: 'mass', factor: 1 }),
  kg: Object.freeze({ family: 'mass', factor: 1000 }),
  ml: Object.freeze({ family: 'volume', factor: 1 }),
  l: Object.freeze({ family: 'volume', factor: 1000 }),
  piece: Object.freeze({ family: 'count', factor: 1 }),
  unit: Object.freeze({ family: 'count', factor: 1 }),
});

const EASTERN_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';

const pricingErrors = {
  invalidName: () => new AppError(
    'INVALID_PRODUCT_NAME',
    `يرجى إدخال اسم المنتج (بحد أقصى ${MAX_PRODUCT_NAME_LENGTH} حرفاً)`,
  ),
  invalidSellingPrice: () => new AppError(
    'INVALID_SELLING_PRICE',
    'يرجى إدخال سعر بيع صالح أكبر من صفر (بحد أقصى منزلتين عشريتين)',
  ),
  invalidMaterialCost: () => new AppError(
    'INVALID_MATERIAL_COST',
    'يرجى إدخال تكلفة مواد خام صالحة (صفر أو أكثر، بحد أقصى 5 منازل عشرية)',
  ),
  invalidIngredients: () => new AppError(
    'INVALID_INGREDIENTS',
    'يرجى إضافة مكوّن واحد على الأقل مع اسمه وتكلفته',
  ),
  invalidIngredient: () => new AppError(
    'INVALID_INGREDIENT',
    `يرجى إدخال اسم المكوّن (بحد أقصى ${MAX_INGREDIENT_NAME_LENGTH} حرفاً) وكمية ووحدة وسعر وحدة صالحين (بحد أقصى 5 منازل عشرية للسعر، و3 للكمية، مع توافق الوحدتين)`,
  ),
  invalidBatchYield: () => new AppError(
    'INVALID_BATCH_YIELD',
    `عدد القطع في الدفعة يجب أن يكون رقماً صحيحاً من 1 إلى ${MAX_BATCH_YIELD}`,
  ),
  invalidPackaging: () => new AppError(
    'INVALID_PACKAGING_COST',
    'يرجى إدخال تكلفة تغليف صالحة (صفر أو أكثر، بحد أقصى 5 منازل عشرية)',
  ),
  invalidTarget: () => new AppError(
    'INVALID_TARGET_PERCENTAGE',
    'يرجى إدخال نسبة مستهدفة صالحة بين 0.01% و100%',
  ),
  notFound: () => new AppError('PRICING_ANALYSIS_NOT_FOUND', 'التحليل المحفوظ غير موجود'),
};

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

function parseScaledDecimal(value, { allowZero = false, maxDecimals = 2, scale = AGOROTS_PER_NIS } = {}) {
  if (value === null || value === undefined) return null;
  const normalized = normalizeNumericText(value);
  if (!normalized || !new RegExp(`^\\d+(\\.\\d{1,${maxDecimals}})?$`).test(normalized)) return null;
  const units = Math.round(Number(normalized) * scale);
  if (!Number.isSafeInteger(units)) return null;
  if (allowZero ? units < 0 : units <= 0) return null;
  return units;
}

/** Parses a NIS amount (string or number) into non-negative integer agorots (up to 2 decimals). */
export function parseNisToAgorots(value, { allowZero = false } = {}) {
  return parseScaledDecimal(value, { allowZero, maxDecimals: 2, scale: AGOROTS_PER_NIS });
}

/** Parses a material cost NIS amount into integer units (1 NIS = 100000 units, up to 5 decimals). */
export function parseMaterialCostToUnits(value, { allowZero = false } = {}) {
  return parseScaledDecimal(value, { allowZero, maxDecimals: 5, scale: MATERIAL_UNITS_PER_NIS });
}

/** Parses an ingredient quantity into integer thousandths (up to 3 decimals, must be > 0). */
export function parseQuantityToMilli(value) {
  return parseScaledDecimal(value, { allowZero: false, maxDecimals: 3, scale: QUANTITY_MILLI });
}

/**
 * Computes an ingredient line cost in 1/100000 NIS units from quantity, unit,
 * price and price unit. Returns null when the inputs or unit families mismatch.
 */
export function computeIngredientCostUnits({
  quantityMilli, unit, priceUnits, priceUnit,
}) {
  const usedUnit = PRICING_UNITS[unit];
  const pricedUnit = PRICING_UNITS[priceUnit];
  if (!usedUnit || !pricedUnit || usedUnit.family !== pricedUnit.family) return null;
  if (!Number.isSafeInteger(quantityMilli) || quantityMilli <= 0) return null;
  if (!Number.isSafeInteger(priceUnits) || priceUnits < 0) return null;
  // cost NIS = (quantityMilli / 1000) * (usedFactor / pricedFactor) * (priceUnits / 100000)
  // cost_units (1/100000 NIS) = quantityMilli * usedFactor * priceUnits / (1000 * pricedFactor)
  const numerator = quantityMilli * usedUnit.factor * priceUnits;
  const denominator = QUANTITY_MILLI * pricedUnit.factor;
  if (!Number.isSafeInteger(numerator)) return null;
  const units = Math.round(numerator / denominator);
  if (!Number.isSafeInteger(units) || units < 0) return null;
  return units;
}

/**
 * Pure classification helper using exact integer arithmetic so the 28% and 35%
 * boundaries are never affected by floating-point rounding.
 * @param {number} materialCostUnits total batch material cost in 1/100000 NIS units
 * @param {number} sellingPriceAgorots selling price per piece in agorots (1/100 NIS)
 * @param {number} [batchYield=1] number of pieces produced by the batch
 */
export function classifyMaterialCost(materialCostUnits, sellingPriceAgorots, batchYield = 1) {
  if (!Number.isFinite(sellingPriceAgorots) || sellingPriceAgorots <= 0) {
    throw pricingErrors.invalidSellingPrice();
  }
  if (!Number.isFinite(materialCostUnits) || materialCostUnits < 0) {
    throw pricingErrors.invalidMaterialCost();
  }
  const yieldCount = Number(batchYield);
  if (!Number.isInteger(yieldCount) || yieldCount < 1) {
    throw pricingErrors.invalidBatchYield();
  }
  const material = materialCostUnits;
  const selling = sellingPriceAgorots;
  // Per-piece material (units / yield) / selling (agorots / 100):
  // material < 0.28 * selling  <=>  units < 280 * sellingAgorots * yield.
  const scale = yieldCount * selling;
  let level;
  if (material < MATERIAL_COST_GREEN_BELOW_PERCENT * 10 * scale) {
    level = 'green';
  } else if (material <= MATERIAL_COST_YELLOW_MAX_PERCENT * 10 * scale) {
    level = 'yellow';
  } else {
    level = 'red';
  }
  // percentage = units / (10 * yield * sellingAgorots), rounded to 2 decimals.
  const percentage = Math.round((material * 10) / scale) / 100;
  return { percentage, level };
}

function roundTo(value, digits) {
  if (!Number.isFinite(value)) return 0;
  const factor = 10 ** digits;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

function normalizeProductName(value) {
  const name = String(value ?? '').trim().replace(/\s+/g, ' ');
  if (!name || name.length > MAX_PRODUCT_NAME_LENGTH) throw pricingErrors.invalidName();
  return name;
}

function parseBatchYield(value) {
  if (value === undefined || value === null || value === '') return 1;
  const normalized = normalizeDigits(value).replace(/\s+/g, '').trim();
  if (!/^\d+$/.test(normalized)) throw pricingErrors.invalidBatchYield();
  const count = Number(normalized);
  if (!Number.isSafeInteger(count) || count < 1 || count > MAX_BATCH_YIELD) {
    throw pricingErrors.invalidBatchYield();
  }
  return count;
}

function parsePackagingCost(value) {
  if (value === undefined || value === null || value === '') return 0;
  const units = parseMaterialCostToUnits(value, { allowZero: true });
  if (units === null) throw pricingErrors.invalidPackaging();
  return units;
}

function parseTargetPercentageBp(value) {
  if (value === undefined || value === null || value === '') return DEFAULT_TARGET_PERCENTAGE_BP;
  const normalized = normalizeNumericText(value).replace(/%/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) throw pricingErrors.invalidTarget();
  const percent = Number(normalized);
  if (!Number.isFinite(percent) || percent <= 0 || percent > 100) throw pricingErrors.invalidTarget();
  const bp = Math.round(percent * 100);
  if (bp < 1 || bp > 10000) throw pricingErrors.invalidTarget();
  return bp;
}

function normalizeIngredient(raw) {
  if (!raw || typeof raw !== 'object') throw pricingErrors.invalidIngredient();
  const name = String(raw.name ?? raw.ingredient_name ?? '').trim().replace(/\s+/g, ' ');
  if (!name || name.length > MAX_INGREDIENT_NAME_LENGTH) throw pricingErrors.invalidIngredient();

  const isStructured = raw.unit !== undefined || raw.unit_key !== undefined
    || raw.price_unit !== undefined || raw.priceUnit !== undefined
    || raw.price !== undefined || raw.price_units !== undefined;

  if (isStructured) {
    const quantityMilli = parseQuantityToMilli(raw.quantity);
    if (quantityMilli === null) throw pricingErrors.invalidIngredient();
    const unit = String(raw.unit ?? raw.unit_key ?? '').trim();
    const priceUnit = String(raw.price_unit ?? raw.priceUnit ?? '').trim();
    if (!PRICING_UNITS[unit] || !PRICING_UNITS[priceUnit]) throw pricingErrors.invalidIngredient();
    let priceUnits;
    if (raw.price_units !== undefined) {
      const n = Number(raw.price_units);
      if (!Number.isSafeInteger(n) || n < 0) throw pricingErrors.invalidIngredient();
      priceUnits = n;
    } else {
      priceUnits = parseMaterialCostToUnits(
        raw.price ?? raw.unit_price ?? raw.price_nis,
        { allowZero: true },
      );
      if (priceUnits === null) throw pricingErrors.invalidIngredient();
    }
    const costUnits = computeIngredientCostUnits({
      quantityMilli, unit, priceUnits, priceUnit,
    });
    if (costUnits === null) throw pricingErrors.invalidIngredient();
    const quantity = String(Number((quantityMilli / QUANTITY_MILLI).toFixed(3)));
    return {
      name,
      quantity,
      unit,
      price_units: priceUnits,
      price_unit: priceUnit,
      cost_units: costUnits,
    };
  }

  // Legacy/direct line-cost mode: { name, quantity (free text), cost (NIS) }.
  const quantity = String(raw.quantity ?? raw.unit_text ?? '').trim().replace(/\s+/g, ' ');
  if (quantity.length > MAX_INGREDIENT_QUANTITY_LENGTH) throw pricingErrors.invalidIngredient();
  const costUnits = parseMaterialCostToUnits(
    raw.cost ?? raw.cost_nis ?? raw.amount,
    { allowZero: true },
  );
  if (costUnits === null) throw pricingErrors.invalidIngredient();
  return { name, quantity, cost_units: costUnits };
}

function normalizeIngredients(list) {
  if (!Array.isArray(list) || list.length === 0) throw pricingErrors.invalidIngredients();
  assertListLimit(list);
  const ingredients = list.map(normalizeIngredient);
  const totalUnits = ingredients.reduce((sum, item) => sum + item.cost_units, 0);
  if (!Number.isSafeInteger(totalUnits)) throw pricingErrors.invalidIngredient();
  return { ingredients, totalUnits };
}

function safeParseIngredients(json) {
  try {
    const parsed = JSON.parse(json || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function computeSuggestedSellingPrice(materialCostUnits, batchYield, targetPercentageBp) {
  // material per piece NIS = units / (100000 * yield)
  // target price NIS = materialPerPiece / (targetBp / 10000)
  //                  = units / (10 * yield * targetBp)
  const denominator = 10 * batchYield * targetPercentageBp;
  if (!Number.isFinite(denominator) || denominator <= 0 || materialCostUnits <= 0) return 0;
  const agorots = Math.ceil((materialCostUnits * 100) / denominator - 1e-9);
  if (!Number.isFinite(agorots) || agorots < 0) return 0;
  return Math.round(agorots) / 100;
}

function decorateRow(row) {
  const yieldCount = Number.isInteger(Number(row.batch_yield)) && Number(row.batch_yield) >= 1
    ? Number(row.batch_yield) : 1;
  const packagingUnits = Number.isFinite(Number(row.packaging_cost_units))
    && Number(row.packaging_cost_units) >= 0 ? Number(row.packaging_cost_units) : 0;
  const targetBp = Number.isInteger(Number(row.target_percentage_bp))
    && Number(row.target_percentage_bp) >= 1 && Number(row.target_percentage_bp) <= 10000
    ? Number(row.target_percentage_bp) : DEFAULT_TARGET_PERCENTAGE_BP;

  const { percentage, level } = classifyMaterialCost(
    row.material_cost_units,
    row.selling_price_agorots,
    yieldCount,
  );
  const sellingNis = row.selling_price_agorots / AGOROTS_PER_NIS;
  const materialPerPiece = row.material_cost_units / (MATERIAL_UNITS_PER_NIS * yieldCount);
  const packagingPerPiece = packagingUnits / MATERIAL_UNITS_PER_NIS;
  const totalCostPerPiece = materialPerPiece + packagingPerPiece;
  const profitPerPiece = sellingNis - totalCostPerPiece;
  const profitMargin = sellingNis > 0 ? (profitPerPiece / sellingNis) * 100 : 0;
  const totalCostPercentage = sellingNis > 0 ? (totalCostPerPiece / sellingNis) * 100 : 0;
  const suggestedSellingPrice = computeSuggestedSellingPrice(
    row.material_cost_units,
    yieldCount,
    targetBp,
  );

  const { ingredients_json: ingredientsJson, ...rest } = row;
  return {
    ...rest,
    batch_yield: yieldCount,
    packaging_cost_units: packagingUnits,
    target_percentage_bp: targetBp,
    ingredients: safeParseIngredients(ingredientsJson),
    material_cost_percentage: percentage,
    level,
    material_cost_per_piece: roundTo(materialPerPiece, 5),
    packaging_cost_per_piece: roundTo(packagingPerPiece, 5),
    total_cost_per_piece: roundTo(totalCostPerPiece, 5),
    profit_per_piece: roundTo(profitPerPiece, 5),
    profit_margin_percentage: roundTo(profitMargin, 2),
    total_cost_percentage: roundTo(totalCostPercentage, 2),
    batch_profit: roundTo(profitPerPiece * yieldCount, 5),
    suggested_selling_price: roundTo(suggestedSellingPrice, 2),
  };
}

const PRICING_SELECT = `
  SELECT id, product_name, selling_price_agorots, material_cost_agorots,
    material_cost_units, ingredients_json, batch_yield, packaging_cost_units,
    target_percentage_bp, created_by_user_id, created_at
  FROM pricing_analyses`;

export function listPricingAnalyses(db) {
  const rows = db.prepare(`${PRICING_SELECT}
    ORDER BY created_at DESC, id DESC`).all();
  return rows.map(decorateRow);
}

function normalizeAnalysisInput(data = {}) {
  const productName = normalizeProductName(data.product_name ?? data.productName);
  const sellingPrice = parseNisToAgorots(
    data.selling_price ?? data.sellingPrice,
    { allowZero: false },
  );
  if (sellingPrice === null) throw pricingErrors.invalidSellingPrice();
  const batchYield = parseBatchYield(data.batch_yield ?? data.batchYield);
  const packagingCostUnits = parsePackagingCost(data.packaging_cost ?? data.packagingCost);
  const targetPercentageBp = parseTargetPercentageBp(
    data.target_percentage ?? data.targetPercentage,
  );

  let materialUnits;
  let ingredients = [];
  if (data.ingredients !== undefined) {
    const normalized = normalizeIngredients(data.ingredients);
    ingredients = normalized.ingredients;
    materialUnits = normalized.totalUnits;
  } else {
    materialUnits = parseMaterialCostToUnits(
      data.material_cost ?? data.materialCost,
      { allowZero: true },
    );
    if (materialUnits === null) throw pricingErrors.invalidMaterialCost();
  }
  // Backward-compatible rounded agorot column.
  const materialAgorots = Math.round(materialUnits / (MATERIAL_UNITS_PER_NIS / AGOROTS_PER_NIS));
  return {
    productName,
    sellingPrice,
    batchYield,
    packagingCostUnits,
    targetPercentageBp,
    materialAgorots,
    materialUnits,
    ingredients,
  };
}

function getPricingRow(db, id) {
  return db.prepare(`${PRICING_SELECT} WHERE id = ?`).get(id);
}

export function createPricingAnalysis(db, data = {}, userId = null) {
  const input = normalizeAnalysisInput(data);
  const result = db.prepare(`
    INSERT INTO pricing_analyses
      (product_name, selling_price_agorots, material_cost_agorots, material_cost_units,
       ingredients_json, batch_yield, packaging_cost_units, target_percentage_bp,
       created_by_user_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    input.productName,
    input.sellingPrice,
    input.materialAgorots,
    input.materialUnits,
    JSON.stringify(input.ingredients),
    input.batchYield,
    input.packagingCostUnits,
    input.targetPercentageBp,
    Number.isInteger(userId) ? userId : null,
  );
  return decorateRow(getPricingRow(db, Number(result.lastInsertRowid)));
}

export function updatePricingAnalysis(db, id, data = {}) {
  const numericId = Number(id);
  if (!Number.isInteger(numericId) || numericId <= 0) throw pricingErrors.notFound();
  const existing = getPricingRow(db, numericId);
  if (!existing) throw pricingErrors.notFound();
  const input = normalizeAnalysisInput(data);
  db.prepare(`
    UPDATE pricing_analyses SET
      product_name = ?,
      selling_price_agorots = ?,
      material_cost_agorots = ?,
      material_cost_units = ?,
      ingredients_json = ?,
      batch_yield = ?,
      packaging_cost_units = ?,
      target_percentage_bp = ?
    WHERE id = ?`).run(
    input.productName,
    input.sellingPrice,
    input.materialAgorots,
    input.materialUnits,
    JSON.stringify(input.ingredients),
    input.batchYield,
    input.packagingCostUnits,
    input.targetPercentageBp,
    numericId,
  );
  return decorateRow(getPricingRow(db, numericId));
}

export function deletePricingAnalysis(db, id) {
  const numericId = Number(id);
  if (!Number.isInteger(numericId) || numericId <= 0) throw pricingErrors.notFound();
  const result = db.prepare('DELETE FROM pricing_analyses WHERE id = ?').run(numericId);
  if (Number(result.changes) === 0) throw pricingErrors.notFound();
  return { deleted: 1, id: numericId };
}
