import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  executeCommand, executeCommandRaw, makeTempContext, snapshotDb, assertIntegrity, verifyAllJournalsBalanced,
} from './helpers.mjs';
import { createSystem } from '../src-core/index.js';
import {
  classifyMaterialCost, parseNisToAgorots as coreParseNis, parseMaterialCostToUnits,
  parseQuantityToMilli, computeIngredientCostUnits as coreIngredientCostUnits,
} from '../src-core/services/pricing.js';
import {
  computePricingPreview, parsePricingNis, computePricingMetrics,
  computeIngredientCostUnits as uiIngredientCostUnits,
  parseBatchYield, parseTargetPercentage,
} from '../src/utils/pricing.js';

function raw(dbPath, command, payload = {}, accessToken = '') {
  return executeCommandRaw(dbPath, command, payload, { accessToken });
}

function openRaw(dbPath) {
  return createSystem(dbPath);
}

function setupUsers(dbPath) {
  const owner = raw(dbPath, 'auth_create_initial_owner', {
    username: 'pricing-owner',
    display_name: 'مالك التحليل',
    password: 'owner-strong-password-123',
  });
  assert.equal(owner.ok, true, owner.error?.message_ar);
  const ownerToken = owner.data.access_token;
  const accountant = raw(dbPath, 'create_user', {
    username: 'pricing-accountant',
    display_name: 'محاسب التحليل',
    password: 'accountant-strong-password-123',
    role: 'accountant',
  }, ownerToken);
  assert.equal(accountant.ok, true, accountant.error?.message_ar);
  const reader = raw(dbPath, 'create_user', {
    username: 'pricing-reader',
    display_name: 'قارئ التحليل',
    password: 'reader-strong-password-123',
    role: 'read_only',
  }, ownerToken);
  assert.equal(reader.ok, true, reader.error?.message_ar);
  const accountantToken = raw(dbPath, 'auth_login', {
    username: 'pricing-accountant',
    password: 'accountant-strong-password-123',
  }).data.access_token;
  const readerToken = raw(dbPath, 'auth_login', {
    username: 'pricing-reader',
    password: 'reader-strong-password-123',
  }).data.access_token;
  return { ownerToken, accountantToken, readerToken };
}

describe('Pricing Analysis (تحليل التسعير)', () => {
  it('creates the standalone table safely on new and legacy databases without altering existing data', (t) => {
    const ctx = makeTempContext(t);

    // New database has the table.
    const fresh = createSystem(':memory:');
    const table = fresh.rawDb.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'pricing_analyses'").get();
    assert.ok(table, 'pricing_analyses table exists');
    fresh.close();

    // Simulate a legacy database without the table, with existing accounting data.
    const legacy = ctx.open('legacy.sqlite');
    const sale = legacy.createSale({ date: '2026-01-05', amount: 10000, payment_method: 'cash' });
    const beforeTrial = JSON.stringify(legacy.getTrialBalance());
    const beforeJournal = JSON.stringify(legacy.rawDb.prepare('SELECT * FROM journal_entries ORDER BY id').all());
    legacy.rawDb.exec('DROP TABLE pricing_analyses');
    assert.equal(
      legacy.rawDb.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'pricing_analyses'").get(),
      undefined,
    );
    legacy.close();

    const reopened = ctx.open('legacy.sqlite');
    assert.ok(reopened.rawDb.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'pricing_analyses'").get());
    assert.equal(Number(reopened.rawDb.prepare('SELECT COUNT(*) AS c FROM sales').get().c), 1);
    assert.equal(Number(reopened.rawDb.prepare('SELECT COUNT(*) AS c FROM journal_entries').get().c), 1);
    assert.equal(Number(reopened.rawDb.prepare('SELECT COUNT(*) AS c FROM pricing_analyses').get().c), 0);
    assert.equal(JSON.stringify(reopened.getTrialBalance()), beforeTrial);
    assert.equal(JSON.stringify(reopened.rawDb.prepare('SELECT * FROM journal_entries ORDER BY id').all()), beforeJournal);
    assert.equal(reopened.listSales({})[0].id, sale.id);
    assertIntegrity(reopened);
  });

  it('migrates an older pricing_analyses table to precision units without losing rows', (t) => {
    const ctx = makeTempContext(t);
    const legacy = ctx.open('legacy-pricing.sqlite');
    legacy.rawDb.exec('DROP TABLE pricing_analyses');
    legacy.rawDb.exec(`
      CREATE TABLE pricing_analyses (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        product_name TEXT NOT NULL CHECK (length(trim(product_name)) > 0),
        selling_price_agorots INTEGER NOT NULL CHECK (selling_price_agorots > 0),
        material_cost_agorots INTEGER NOT NULL CHECK (material_cost_agorots >= 0),
        created_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      )`);
    legacy.rawDb.prepare(`
      INSERT INTO pricing_analyses (product_name, selling_price_agorots, material_cost_agorots)
      VALUES ('قديم', 1000, 300)`).run();
    legacy.close();

    const migrated = ctx.open('legacy-pricing.sqlite');
    const cols = migrated.rawDb.prepare('PRAGMA table_info(pricing_analyses)').all().map((c) => c.name);
    assert.ok(cols.includes('material_cost_units'));
    assert.ok(cols.includes('ingredients_json'));
    assert.ok(cols.includes('batch_yield'));
    assert.ok(cols.includes('packaging_cost_units'));
    assert.ok(cols.includes('target_percentage_bp'));
    const rows = migrated.listPricingAnalyses();
    assert.deepEqual(rows[0].ingredients, []);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].product_name, 'قديم');
    assert.equal(rows[0].material_cost_agorots, 300);
    assert.equal(rows[0].material_cost_units, 300000);
    assert.equal(rows[0].material_cost_percentage, 30);
    assert.equal(rows[0].level, 'yellow');
    assert.equal(rows[0].batch_yield, 1);
    assert.equal(rows[0].packaging_cost_units, 0);
    assert.equal(rows[0].target_percentage_bp, 3000);
    assert.equal(rows[0].material_cost_per_piece, 3);
    assert.equal(rows[0].profit_per_piece, 7);
  });

  it('saves, lists and deletes analyses with derived percentage and level', (t) => {
    const ctx = makeTempContext(t);
    const dbPath = ctx.path('crud.sqlite');

    const created = executeCommand(dbPath, 'create_pricing_analysis', {
      product_name: '  خبز   أبيض ',
      selling_price: '10',
      material_cost: '3',
    });
    assert.equal(created.ok, true, created.error?.message_ar);
    assert.equal(created.data.product_name, 'خبز أبيض');
    assert.equal(created.data.selling_price_agorots, 1000);
    assert.equal(created.data.material_cost_agorots, 300);
    assert.equal(created.data.material_cost_units, 300000);
    assert.equal(created.data.material_cost_percentage, 30);
    assert.equal(created.data.level, 'yellow');

    const tinyCost = executeCommand(dbPath, 'create_pricing_analysis', {
      product_name: 'عينة دقيقة',
      selling_price: '10',
      material_cost: '0.00001',
    });
    assert.equal(tinyCost.ok, true, tinyCost.error?.message_ar);
    assert.equal(tinyCost.data.material_cost_units, 1);
    assert.equal(tinyCost.data.material_cost_agorots, 0);
    assert.equal(tinyCost.data.level, 'green');

    const fifthDecimal = executeCommand(dbPath, 'create_pricing_analysis', {
      product_name: 'عينة 0.2',
      selling_price: '10',
      material_cost: '0.2',
    });
    assert.equal(fifthDecimal.ok, true, fifthDecimal.error?.message_ar);
    assert.equal(fifthDecimal.data.material_cost_units, 20000);
    assert.equal(fifthDecimal.data.material_cost_percentage, 2);

    const zeroCost = executeCommand(dbPath, 'create_pricing_analysis', {
      product_name: 'منتج بدون تكلفة',
      selling_price: 8.5,
      material_cost: 0,
    });
    assert.equal(zeroCost.ok, true, zeroCost.error?.message_ar);
    assert.equal(zeroCost.data.material_cost_agorots, 0);
    assert.equal(zeroCost.data.level, 'green');

    const listed = executeCommand(dbPath, 'list_pricing_analyses');
    assert.equal(listed.ok, true);
    assert.equal(listed.data.length, 4);
    assert.equal(listed.data[0].id, zeroCost.data.id, 'newest first');

    const deleted = executeCommand(dbPath, 'delete_pricing_analysis', { id: created.data.id });
    assert.equal(deleted.ok, true, deleted.error?.message_ar);
    assert.equal(deleted.data.deleted, 1);
    const afterDelete = executeCommand(dbPath, 'list_pricing_analyses');
    assert.equal(afterDelete.data.length, 3);
    assert.ok(afterDelete.data.some((row) => row.id === zeroCost.data.id));

    const missing = executeCommand(dbPath, 'delete_pricing_analysis', { id: created.data.id });
    assert.equal(missing.ok, false);
    assert.equal(missing.error.code, 'PRICING_ANALYSIS_NOT_FOUND');
    assert.match(missing.error.message_ar, /[\u0600-\u06FF]/);
  });

  it('sums ingredient lines into the estimated material cost and stores their names', (t) => {
    const ctx = makeTempContext(t);
    const dbPath = ctx.path('ingredients.sqlite');

    const created = executeCommand(dbPath, 'create_pricing_analysis', {
      product_name: 'كعكة',
      selling_price: '10',
      ingredients: [
        { name: ' سكر ', quantity: '1 غرام', cost: '0.00001' },
        { name: 'طحين', quantity: '2 غرام', cost: '0.2' },
      ],
    });
    assert.equal(created.ok, true, created.error?.message_ar);
    assert.equal(created.data.material_cost_units, 20001);
    assert.equal(created.data.material_cost_agorots, 20);
    assert.equal(created.data.material_cost_percentage, 2);
    assert.equal(created.data.level, 'green');
    assert.equal(created.data.ingredients.length, 2);
    assert.deepEqual(created.data.ingredients[0], { name: 'سكر', quantity: '1 غرام', cost_units: 1 });
    assert.deepEqual(created.data.ingredients[1], { name: 'طحين', quantity: '2 غرام', cost_units: 20000 });

    const listed = executeCommand(dbPath, 'list_pricing_analyses');
    assert.equal(listed.ok, true);
    assert.equal(listed.data.length, 1);
    assert.equal(listed.data[0].material_cost_units, 20001);
    assert.deepEqual(listed.data[0].ingredients, created.data.ingredients);

    // Validation: ingredients must be non-empty and each line needs a name and valid cost.
    const badPayloads = [
      [{ product_name: 'x', selling_price: '10', ingredients: [] }, 'INVALID_INGREDIENTS'],
      [{ product_name: 'x', selling_price: '10', ingredients: [{ name: '', cost: '1' }] }, 'INVALID_INGREDIENT'],
      [{ product_name: 'x', selling_price: '10', ingredients: [{ name: 'سكر', cost: '1.234567' }] }, 'INVALID_INGREDIENT'],
      [{ product_name: 'x', selling_price: '10', ingredients: [{ name: 'سكر', quantity: 'x'.repeat(61), cost: '1' }] }, 'INVALID_INGREDIENT'],
    ];
    for (const [payload, code] of badPayloads) {
      const res = executeCommand(dbPath, 'create_pricing_analysis', payload);
      assert.equal(res.ok, false);
      assert.equal(res.error.code, code);
      assert.match(res.error.message_ar, /[\u0600-\u06FF]/);
    }
    assert.equal(executeCommand(dbPath, 'list_pricing_analyses').data.length, 1);
  });

  it('computes ingredient cost from quantity × unit price with unit conversion', (t) => {
    const ctx = makeTempContext(t);
    const dbPath = ctx.path('unit-pricing.sqlite');

    const created = executeCommand(dbPath, 'create_pricing_analysis', {
      product_name: 'كعكة الجبن',
      selling_price: '10',
      ingredients: [
        { name: 'سكر', quantity: '200', unit: 'g', price: '5', price_unit: 'kg' },
        { name: 'حليب', quantity: '0.5', unit: 'l', price: '4', price_unit: 'l' },
        { name: 'جبنة', quantity: '100', unit: 'g', price: '0.02', price_unit: 'g' },
        { name: 'بيض', quantity: '2', unit: 'piece', price: '0.5', price_unit: 'piece' },
      ],
    });
    assert.equal(created.ok, true, created.error?.message_ar);
    // 1 + 2 + 2 + 1 = 6 NIS total.
    assert.equal(created.data.material_cost_units, 600000);
    assert.equal(created.data.material_cost_percentage, 60);
    assert.equal(created.data.level, 'red');
    assert.deepEqual(created.data.ingredients[0], {
      name: 'سكر',
      quantity: '200',
      unit: 'g',
      price_units: 500000,
      price_unit: 'kg',
      cost_units: 100000,
    });
    assert.equal(created.data.ingredients[1].cost_units, 200000);
    assert.equal(created.data.ingredients[2].cost_units, 200000);
    assert.equal(created.data.ingredients[3].cost_units, 100000);

    const listed = executeCommand(dbPath, 'list_pricing_analyses');
    assert.equal(listed.data[0].material_cost_units, 600000);
    assert.deepEqual(listed.data[0].ingredients[0], created.data.ingredients[0]);

    const badPayloads = [
      // Mismatched unit families (mass vs volume).
      [{ name: 'سكر', quantity: '200', unit: 'g', price: '5', price_unit: 'l' }],
      // Unknown unit key.
      [{ name: 'سكر', quantity: '200', unit: 'cup', price: '5', price_unit: 'kg' }],
      // Quantity with 4 decimals.
      [{ name: 'سكر', quantity: '1.2345', unit: 'g', price: '5', price_unit: 'kg' }],
      // Price with 6 decimals.
      [{ name: 'سكر', quantity: '200', unit: 'g', price: '1.234567', price_unit: 'kg' }],
      // Zero quantity.
      [{ name: 'سكر', quantity: '0', unit: 'g', price: '5', price_unit: 'kg' }],
    ];
    for (const ingredients of badPayloads) {
      const res = executeCommand(dbPath, 'create_pricing_analysis', {
        product_name: 'اختبار', selling_price: '10', ingredients,
      });
      assert.equal(res.ok, false);
      assert.equal(res.error.code, 'INVALID_INGREDIENT');
      assert.match(res.error.message_ar, /[\u0600-\u06FF]/);
    }
    assert.equal(executeCommand(dbPath, 'list_pricing_analyses').data.length, 1);

    // Shared pure helpers.
    assert.equal(parseQuantityToMilli('0.125'), 125);
    assert.equal(parseQuantityToMilli('1.2345'), null);
    assert.equal(coreIngredientCostUnits({
      quantityMilli: 200000, unit: 'g', priceUnits: 500000, priceUnit: 'kg',
    }), 100000);
    assert.equal(coreIngredientCostUnits({
      quantityMilli: 200000, unit: 'g', priceUnits: 500000, priceUnit: 'l',
    }), null);
    assert.equal(uiIngredientCostUnits({
      quantity: '200', unit: 'g', price: '5', price_unit: 'kg',
    }), 100000);
    assert.equal(uiIngredientCostUnits({
      quantity: '200', unit: 'g', price: '5', price_unit: 'l',
    }), null);
  });

  it('supports batch yield, packaging, profit metrics and target price suggestion', (t) => {
    const ctx = makeTempContext(t);
    const dbPath = ctx.path('batch.sqlite');

    const created = executeCommand(dbPath, 'create_pricing_analysis', {
      product_name: 'خبز',
      selling_price: '2',
      batch_yield: '10',
      packaging_cost: '0.1',
      target_percentage: '30',
      ingredients: [
        { name: 'دقيق', quantity: '1', unit: 'kg', price: '6', price_unit: 'kg' },
      ],
    });
    assert.equal(created.ok, true, created.error?.message_ar);
    assert.equal(created.data.batch_yield, 10);
    assert.equal(created.data.packaging_cost_units, 10000);
    assert.equal(created.data.target_percentage_bp, 3000);
    assert.equal(created.data.material_cost_units, 600000);
    assert.equal(created.data.material_cost_per_piece, 0.6);
    assert.equal(created.data.material_cost_percentage, 30);
    assert.equal(created.data.level, 'yellow');
    assert.equal(created.data.packaging_cost_per_piece, 0.1);
    assert.equal(created.data.total_cost_per_piece, 0.7);
    assert.equal(created.data.profit_per_piece, 1.3);
    assert.equal(created.data.profit_margin_percentage, 65);
    assert.equal(created.data.total_cost_percentage, 35);
    assert.equal(created.data.batch_profit, 13);
    assert.equal(created.data.suggested_selling_price, 2);

    // Frontend preview mirrors the core metrics.
    assert.deepEqual(computePricingMetrics({
      sellingValue: '2',
      materialUnits: 600000,
      batchYield: '10',
      packagingCostValue: '0.1',
      targetValue: '30',
    }), {
      valid: true,
      percentage: 30,
      level: 'yellow',
      materialBatchTotal: 6,
      materialPerPiece: 0.6,
      packagingPerPiece: 0.1,
      totalCostPerPiece: 0.7,
      profitPerPiece: 1.3,
      profitMarginPercentage: 65,
      totalCostPercentage: 35,
      batchProfit: 13,
      suggestedSellingPrice: 2,
    });
    const target25 = computePricingMetrics({
      sellingValue: '2', materialUnits: 600000, batchYield: '10', targetValue: '25',
    });
    assert.equal(target25.suggestedSellingPrice, 2.4);
    // Rounding up to the nearest agora avoids undershooting the target.
    const target30Tiny = computePricingMetrics({
      sellingValue: '3', materialUnits: 100000, batchYield: '1', targetValue: '30',
    });
    assert.equal(target30Tiny.suggestedSellingPrice, 3.34);
    assert.equal(parseBatchYield('') , 1);
    assert.equal(parseBatchYield('10'), 10);
    assert.equal(parseBatchYield('0'), null);
    assert.equal(parseTargetPercentage('30'), 30);
    assert.equal(parseTargetPercentage('25.5'), 25.5);
    assert.equal(parseTargetPercentage('0'), null);
    assert.equal(parseTargetPercentage('120'), null);

    // Yield-aware classification boundaries.
    assert.deepEqual(classifyMaterialCost(2799000, 1000, 10), { percentage: 27.99, level: 'green' });
    assert.deepEqual(classifyMaterialCost(2800000, 1000, 10), { percentage: 28, level: 'yellow' });
    assert.deepEqual(classifyMaterialCost(3500000, 1000, 10), { percentage: 35, level: 'yellow' });
    assert.deepEqual(classifyMaterialCost(3501000, 1000, 10), { percentage: 35.01, level: 'red' });

    // Validation errors for the new fields leave the saved row untouched.
    const badCases = [
      [{ batch_yield: '0' }, 'INVALID_BATCH_YIELD'],
      [{ batch_yield: '1.5' }, 'INVALID_BATCH_YIELD'],
      [{ packaging_cost: '1.234567' }, 'INVALID_PACKAGING_COST'],
      [{ target_percentage: '0' }, 'INVALID_TARGET_PERCENTAGE'],
      [{ target_percentage: '150' }, 'INVALID_TARGET_PERCENTAGE'],
    ];
    for (const [patch, code] of badCases) {
      const res = executeCommand(dbPath, 'update_pricing_analysis', {
        id: created.data.id,
        product_name: 'خبز',
        selling_price: '2',
        ingredients: [{ name: 'دقيق', quantity: '1', unit: 'kg', price: '6', price_unit: 'kg' }],
        ...patch,
      });
      assert.equal(res.ok, false);
      assert.equal(res.error.code, code);
      assert.match(res.error.message_ar, /[\u0600-\u06FF]/);
    }
    const still = executeCommand(dbPath, 'list_pricing_analyses');
    assert.equal(still.data[0].batch_yield, 10);
    assert.equal(still.data[0].packaging_cost_units, 10000);
  });

  it('edits a saved analysis when price or ingredients change', (t) => {
    const ctx = makeTempContext(t);
    const dbPath = ctx.path('edit.sqlite');
    const created = executeCommand(dbPath, 'create_pricing_analysis', {
      product_name: 'كعكة',
      selling_price: '10',
      ingredients: [{ name: 'سكر', quantity: '1 غرام', cost: '2' }],
    });
    assert.equal(created.ok, true, created.error?.message_ar);
    assert.equal(created.data.material_cost_percentage, 20);

    const updated = executeCommand(dbPath, 'update_pricing_analysis', {
      id: created.data.id,
      product_name: 'كعكة جديدة',
      selling_price: '8',
      ingredients: [
        { name: 'سكر', quantity: '2 غرام', cost: '2' },
        { name: 'طحين', quantity: '1 غرام', cost: '0.4' },
      ],
    });
    assert.equal(updated.ok, true, updated.error?.message_ar);
    assert.equal(updated.data.id, created.data.id);
    assert.equal(updated.data.product_name, 'كعكة جديدة');
    assert.equal(updated.data.selling_price_agorots, 800);
    assert.equal(updated.data.material_cost_units, 240000);
    assert.equal(updated.data.material_cost_percentage, 30);
    assert.equal(updated.data.level, 'yellow');
    assert.equal(updated.data.ingredients.length, 2);

    const listed = executeCommand(dbPath, 'list_pricing_analyses');
    assert.equal(listed.data.length, 1);
    assert.equal(listed.data[0].product_name, 'كعكة جديدة');
    assert.equal(listed.data[0].material_cost_percentage, 30);

    const invalid = executeCommand(dbPath, 'update_pricing_analysis', {
      id: created.data.id,
      product_name: 'كعكة',
      selling_price: '0',
      ingredients: [{ name: 'سكر', cost: '2' }],
    });
    assert.equal(invalid.ok, false);
    assert.equal(invalid.error.code, 'INVALID_SELLING_PRICE');
    const still = executeCommand(dbPath, 'list_pricing_analyses');
    assert.equal(still.data[0].product_name, 'كعكة جديدة');
    assert.equal(still.data[0].selling_price_agorots, 800);

    const missing = executeCommand(dbPath, 'update_pricing_analysis', {
      id: 99999,
      product_name: 'كعكة',
      selling_price: '10',
      ingredients: [{ name: 'سكر', cost: '2' }],
    });
    assert.equal(missing.ok, false);
    assert.equal(missing.error.code, 'PRICING_ANALYSIS_NOT_FOUND');
  });

  it('classifies exact 28% and 35% boundaries with integer arithmetic', () => {
    // Selling price 100 NIS = 10000 agorots; material cost is in 1/100000 NIS units.
    assert.deepEqual(classifyMaterialCost(2799000, 10000), { percentage: 27.99, level: 'green' });
    assert.deepEqual(classifyMaterialCost(2800000, 10000), { percentage: 28, level: 'yellow' });
    assert.deepEqual(classifyMaterialCost(3000000, 10000), { percentage: 30, level: 'yellow' });
    assert.deepEqual(classifyMaterialCost(3500000, 10000), { percentage: 35, level: 'yellow' });
    assert.deepEqual(classifyMaterialCost(3501000, 10000), { percentage: 35.01, level: 'red' });
    assert.deepEqual(classifyMaterialCost(15000000, 10000), { percentage: 150, level: 'red' });
    assert.deepEqual(classifyMaterialCost(0, 10000), { percentage: 0, level: 'green' });
    assert.deepEqual(classifyMaterialCost(1, 10000), { percentage: 0, level: 'green' });

    // Frontend live-preview helper matches the core rules.
    assert.deepEqual(computePricingPreview('100', '27.99'), { valid: true, percentage: 27.99, level: 'green' });
    assert.equal(computePricingPreview('100', '28').level, 'yellow');
    assert.equal(computePricingPreview('100', '35').level, 'yellow');
    assert.equal(computePricingPreview('100', '35.01').level, 'red');
    assert.deepEqual(computePricingPreview('10', '0.00001'), { valid: true, percentage: 0, level: 'green' });
    assert.equal(computePricingPreview('10', '0.2').percentage, 2);
    assert.equal(computePricingPreview('10', '0.123456').valid, false, '6 decimals rejected');
    assert.equal(computePricingPreview('0', '5').valid, false);
    assert.equal(computePricingPreview('', '').valid, false);
    assert.equal(computePricingPreview('100', 'abc').valid, false);
  });

  it('rejects invalid inputs with Arabic errors and writes nothing', (t) => {
    const sys = createSystem(':memory:');
    t.after(() => sys.close());
    const cases = [
      [{ product_name: '', selling_price: '10', material_cost: '3' }, 'INVALID_PRODUCT_NAME'],
      [{ product_name: '   ', selling_price: '10', material_cost: '3' }, 'INVALID_PRODUCT_NAME'],
      [{ product_name: 'x'.repeat(121), selling_price: '10', material_cost: '3' }, 'INVALID_PRODUCT_NAME'],
      [{ product_name: 'منتج', selling_price: '0', material_cost: '3' }, 'INVALID_SELLING_PRICE'],
      [{ product_name: 'منتج', selling_price: '', material_cost: '3' }, 'INVALID_SELLING_PRICE'],
      [{ product_name: 'منتج', selling_price: '-5', material_cost: '3' }, 'INVALID_SELLING_PRICE'],
      [{ product_name: 'منتج', selling_price: '10.123', material_cost: '3' }, 'INVALID_SELLING_PRICE'],
      [{ product_name: 'منتج', selling_price: '10', material_cost: '-1' }, 'INVALID_MATERIAL_COST'],
      [{ product_name: 'منتج', selling_price: '10', material_cost: '' }, 'INVALID_MATERIAL_COST'],
      [{ product_name: 'منتج', selling_price: '10', material_cost: '1.234567' }, 'INVALID_MATERIAL_COST'],
    ];
    for (const [payload, code] of cases) {
      assert.throws(
        () => sys.createPricingAnalysis(payload),
        (err) => err.code === code && /[\u0600-\u06FF]/.test(err.messageAr),
        `expected ${code} for ${JSON.stringify(payload)}`,
      );
    }
    assert.equal(Number(sys.rawDb.prepare('SELECT COUNT(*) AS c FROM pricing_analyses').get().c), 0);

    assert.equal(coreParseNis('10,5'), 1050);
    assert.equal(coreParseNis('١٠٫٥٠'), 1050);
    assert.equal(coreParseNis('12.50', { allowZero: false }), 1250);
    assert.equal(parsePricingNis('1250.5'), 125050);
    assert.equal(parseMaterialCostToUnits('0.00001'), 1);
    assert.equal(parseMaterialCostToUnits('0.2'), 20000);
    assert.equal(parseMaterialCostToUnits('1.23456'), 123456);
    assert.equal(parseMaterialCostToUnits('1.234567'), null);
  });

  it('has no accounting side effects when saving or deleting analyses', (t) => {
    const ctx = makeTempContext(t);
    const dbPath = ctx.path('isolation.sqlite');
    executeCommand(dbPath, 'create_sale', { date: '2026-01-05', amount: 5000, payment_method: 'cash' });
    executeCommand(dbPath, 'create_expense', {
      date: '2026-01-06', category: 'electricity', amount: 1500, payment_method: 'cash',
    });
    const beforeSys = openRaw(dbPath);
    const before = snapshotDb(beforeSys);
    const beforeTrial = JSON.stringify(beforeSys.getTrialBalance());
    const beforeHealth = JSON.stringify(beforeSys.health());
    beforeSys.close();

    const created = executeCommand(dbPath, 'create_pricing_analysis', {
      product_name: 'كعك', selling_price: '5', material_cost: '2',
    });
    assert.equal(created.ok, true);
    const listed = executeCommand(dbPath, 'list_pricing_analyses');
    assert.equal(listed.data.length, 1);
    const deleted = executeCommand(dbPath, 'delete_pricing_analysis', { id: created.data.id });
    assert.equal(deleted.ok, true);

    const afterSys = openRaw(dbPath);
    assert.deepEqual(snapshotDb(afterSys), before);
    assert.equal(JSON.stringify(afterSys.getTrialBalance()), beforeTrial);
    assert.equal(JSON.stringify(afterSys.health()), beforeHealth);
    assert.equal(Number(afterSys.rawDb.prepare('SELECT COUNT(*) AS c FROM pricing_analyses').get().c), 0);
    assert.equal(verifyAllJournalsBalanced(afterSys.rawDb).valid, true);
    afterSys.close();
  });

  it('enforces role permissions: owner/accountant write, read-only view only', (t) => {
    const ctx = makeTempContext(t);
    const dbPath = ctx.path('roles.sqlite');
    const { ownerToken, accountantToken, readerToken } = setupUsers(dbPath);

    // Read-only can list but cannot save or delete.
    const readerList = raw(dbPath, 'list_pricing_analyses', {}, readerToken);
    assert.equal(readerList.ok, true);
    assert.deepEqual(readerList.data, []);
    const readerCreate = raw(dbPath, 'create_pricing_analysis', {
      product_name: 'منتج', selling_price: '10', material_cost: '2',
    }, readerToken);
    assert.equal(readerCreate.ok, false);
    assert.equal(readerCreate.error.code, 'PERMISSION_DENIED');

    // Accountant can create.
    const accountantCreate = raw(dbPath, 'create_pricing_analysis', {
      product_name: 'فطيرة', selling_price: '12', material_cost: '4.2',
    }, accountantToken);
    assert.equal(accountantCreate.ok, true, accountantCreate.error?.message_ar);
    assert.equal(accountantCreate.data.level, 'yellow');

    // Accountant can update.
    const accountantUpdate = raw(dbPath, 'update_pricing_analysis', {
      id: accountantCreate.data.id,
      product_name: 'فطيرة محدثة',
      selling_price: '15',
      ingredients: [{ name: 'جبنة', quantity: '1 غرام', cost: '3' }],
    }, accountantToken);
    assert.equal(accountantUpdate.ok, true, accountantUpdate.error?.message_ar);
    assert.equal(accountantUpdate.data.product_name, 'فطيرة محدثة');
    assert.equal(accountantUpdate.data.material_cost_percentage, 20);

    // Read-only cannot update or delete.
    const readerUpdate = raw(dbPath, 'update_pricing_analysis', {
      id: accountantCreate.data.id,
      product_name: 'محاولة',
      selling_price: '10',
      ingredients: [{ name: 'سكر', cost: '1' }],
    }, readerToken);
    assert.equal(readerUpdate.ok, false);
    assert.equal(readerUpdate.error.code, 'PERMISSION_DENIED');
    const readerDelete = raw(dbPath, 'delete_pricing_analysis', { id: accountantCreate.data.id }, readerToken);
    assert.equal(readerDelete.ok, false);
    assert.equal(readerDelete.error.code, 'PERMISSION_DENIED');
    assert.equal(raw(dbPath, 'list_pricing_analyses', {}, ownerToken).data.length, 1);
    assert.equal(raw(dbPath, 'list_pricing_analyses', {}, ownerToken).data[0].product_name, 'فطيرة محدثة');

    // Owner can delete.
    const ownerDelete = raw(dbPath, 'delete_pricing_analysis', { id: accountantCreate.data.id }, ownerToken);
    assert.equal(ownerDelete.ok, true, ownerDelete.error?.message_ar);
    assert.equal(raw(dbPath, 'list_pricing_analyses', {}, ownerToken).data.length, 0);

    // Unauthenticated requests are rejected.
    const anonymous = raw(dbPath, 'list_pricing_analyses', {}, '');
    assert.equal(anonymous.ok, false);
    assert.equal(anonymous.error.code, 'AUTH_REQUIRED');
  });
});
