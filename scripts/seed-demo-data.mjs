#!/usr/bin/env node
// Demo-only dataset for manual report testing across all of 2026.
// Writes to a separate demo SQLite database; never touches the production DB.
import { existsSync, unlinkSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { createSystem } from '../src-core/index.js';
import { defaultDbPath } from '../src-core/db/paths.js';

const DEMO_NAME = 'al-zaytouna-demo-2026.sqlite';
const DEFAULT_DEMO_PATH = resolve(dirname(defaultDbPath()), DEMO_NAME);
const arg = process.argv.slice(2).find((a) => a.startsWith('--db='));
const dbPath = resolve(arg ? arg.slice('--db='.length) : DEFAULT_DEMO_PATH);

if (!basename(dbPath).toLowerCase().includes('demo')) {
  throw new Error(`Refusing to seed non-demo database path: ${dbPath}`);
}
if (resolve(dbPath) === resolve(defaultDbPath())) {
  throw new Error('Refusing to seed the production database');
}

// Always rebuild the demo database from scratch so repeated runs are deterministic.
for (const suffix of ['', '-wal', '-shm']) {
  const file = dbPath + suffix;
  if (existsSync(file)) unlinkSync(file);
}

const YEAR = 2026;
const iso = (month, day) => `${YEAR}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
const lastDayOf = (month) => new Date(Date.UTC(YEAR, month, 0)).getUTCDate();

let state = YEAR * 10000 + 101;
const rand = () => {
  state = (Math.imul(state, 1103515245) + 12345) >>> 0;
  return state / 4294967296;
};
const pick = (list) => list[Math.floor(rand() * list.length)];
const between = (lo, hi, step = 100) => lo + Math.floor(rand() * ((hi - lo) / step + 1)) * step;

const SUPPLIERS = ['مطحنة الشمال', 'مؤسسة الألبان', 'مورد السكر والتوابل', 'شركة التغليف', 'مورد الزيت'];
const ITEMS = [
  { name: 'طحين فاخر', unit: 850 },
  { name: 'سكر أبيض', unit: 620 },
  { name: 'زيت نباتي', unit: 1400 },
  { name: 'ألبان طازجة', unit: 1100 },
  { name: 'علب تغليف', unit: 350 },
];
const EXPENSES = [
  { category: 'salaries', label: 'الرواتب والأجور' },
  { category: 'electricity', label: 'الكهرباء' },
  { category: 'firewood', label: 'الحطب' },
  { category: 'water', label: 'المياه' },
  { category: 'cleaning', label: 'التنظيف' },
  { category: 'maintenance', label: 'الصيانة' },
  { category: 'transportation', label: 'النقل' },
  { category: 'marketing', label: 'التسويق' },
  { category: 'rent', label: 'الإيجار' },
  { category: 'gas', label: 'الغاز' },
  { category: 'packaging', label: 'التغليف' },
  { category: 'other', label: 'مصروفات أخرى' },
];
const SALES_NOTES = ['مبيعات الصباح', 'طلبية زبون دائم', 'مبيعات نهاية الأسبوع', 'بيع بالتجزئة', 'طلبية محل مجاور'];

const sys = createSystem(dbPath);
sys.updateSettings({ accounting_start_date: '2026-01-01' });

const counts = { sale: 0, purchase: 0, expense: 0, funding: 0, withdrawal: 0, liability: 0, liability_payment: 0, cogs: 0, cash_session: 0 };
const bump = (key) => { counts[key] += 1; };
const recoverableAdvances = [];
const manualCreditors = [
  { name: 'أخي', date: iso(2, 12), amount: 45000, debt_type: 'loan', due: iso(5, 12) },
  { name: 'شركة الصيانة', date: iso(6, 15), amount: 18000, debt_type: 'other', due: iso(9, 15) },
  { name: 'مورد المعدات', date: iso(9, 9), amount: 30000, debt_type: 'supplier', due: iso(12, 9) },
];
const manualPayments = [
  { creditor: 'أخي', date: iso(3, 14), amount: 15000, method: 'cash' },
  { creditor: 'شركة الصيانة', date: iso(7, 18), amount: 8000, method: 'bank' },
  { creditor: 'مورد المعدات', date: iso(10, 20), amount: 12000, method: 'cash' },
  { creditor: 'أخي', date: iso(12, 10), amount: 10000, method: 'cash' },
];

for (let month = 1; month <= 12; month += 1) {
  // Opening capital and occasional funding.
  if (month === 1) {
    sys.createFunding({ date: iso(1, 2), funding_type: 'owner_capital', source_name: 'المالك', amount: 150000, notes: 'رأس مال افتتاحي (بيانات تجريبية)' });
    bump('funding');
  }
  if (month === 4) {
    sys.createFunding({ date: iso(4, 4), funding_type: 'family_loan', source_name: 'الأخ', amount: 60000, notes: 'قرض عائلي (بيانات تجريبية)' });
    bump('funding');
  }
  if (month === 8) {
    sys.createFunding({ date: iso(8, 6), funding_type: 'family_support', source_name: 'العائلة', amount: 25000, notes: 'دعم غير قابل للرد (بيانات تجريبية)' });
    bump('funding');
  }
  if (month === 11) {
    sys.createFunding({ date: iso(11, 2), funding_type: 'other_loan', source_name: 'ممول خارجي', amount: 40000, notes: 'تمويل قابل للرد (بيانات تجريبية)' });
    bump('funding');
  }

  // Purchases and inventory (4 invoices/month, cash and credit).
  const purchaseDays = [3, 10, 17, 24];
  purchaseDays.forEach((day, idx) => {
    const lineCount = 1 + (idx % 2);
    const items = [];
    for (let i = 0; i < lineCount; i += 1) {
      const item = ITEMS[(month + idx + i) % ITEMS.length];
      items.push({
        item_name: item.name,
        quantity: 2 + Math.floor(rand() * 6),
        unit_price: item.unit + between(-40, 40, 10),
      });
    }
    const purchase = sys.createPurchase({
      date: iso(month, day),
      supplier: SUPPLIERS[(month + idx) % SUPPLIERS.length],
      payment_method: (month + idx) % 3 === 1 ? 'credit' : 'cash',
      items,
      notes: `فاتورة مشتريات تجريبية ${month}/${idx + 1}`,
    });
    bump('purchase');
    if (month === 7 && idx === 2) {
      sys.voidPurchase(purchase.id, 'إلغاء تجريبي لاختبار استبعاد القيود الملغاة');
    }
  });

  // Sales (9 invoices/month, cash and credit).
  const saleDays = [2, 5, 8, 11, 14, 18, 21, 25, 27];
  saleDays.forEach((day, idx) => {
    const sale = sys.createSale({
      date: iso(month, day),
      amount: between(9000, 36000, 500),
      payment_method: (month + idx) % 4 === 0 ? 'credit' : 'cash',
      notes: `${pick(SALES_NOTES)} (${month})`,
    });
    bump('sale');
    if (month === 3 && idx === 4) {
      sys.voidSale(sale.id, 'إلغاء تجريبي لاختبار استبعاد القيود الملغاة');
    }
  });

  // Operating expenses (3/month rotating over all 12 categories).
  [6, 13, 22].forEach((day, idx) => {
    const exp = EXPENSES[(month * 3 + idx) % EXPENSES.length];
    sys.createExpense({
      date: iso(month, day),
      category: exp.category,
      amount: between(2500, 9000, 250),
      payment_method: (month + idx) % 3 === 0 ? 'credit' : 'cash',
      description: `${exp.label} - شهر ${month}`,
      notes: 'مصروف تشغيلي تجريبي',
    });
    bump('expense');
  });

  // Manual consumption to feed account 501 (COGS) and reduce inventory.
  const inventory = sys.listInventory().filter((item) => Number(item.quantity) >= 2);
  const consumption = inventory.slice(0, 2).map((item) => ({
    inventory_item_id: item.id,
    quantity: Math.min(Math.floor(Number(item.quantity)), 1 + (month % 3)),
  }));
  if (consumption.length) {
    sys.createCogsEntry({
      date: iso(month, 26),
      items: consumption,
      notes: `استهلاك مواد الإنتاج - شهر ${month} (بيانات تجريبية)`,
    });
    bump('cogs');
  }

  // Owner/family withdrawals, including recoverable family advances.
  sys.createWithdrawal({
    date: iso(month, 27),
    withdrawal_type: 'owner_personal',
    amount: 5000 + month * 200,
    beneficiary: 'المالك',
    recoverable: 0,
    description: `سحب شخصي تجريبي - شهر ${month}`,
  });
  bump('withdrawal');
  const recoverable = month % 3 === 0 ? 1 : 0;
  const family = sys.createWithdrawal({
    date: iso(month, 28),
    withdrawal_type: 'family',
    amount: 3000 + month * 100,
    beneficiary: 'العائلة',
    recoverable,
    description: `سحب عائلي تجريبي - شهر ${month}`,
  });
  bump('withdrawal');
  if (recoverable) recoverableAdvances.push(family.id);

  // Manual liabilities and their partial settlements.
  for (const debt of manualCreditors) {
    if (debt.date.startsWith(`${YEAR}-${String(month).padStart(2, '0')}-`)) {
      sys.createLiability({
        date: debt.date,
        creditor_name: debt.name,
        debt_type: debt.debt_type,
        original_amount: debt.amount,
        due_date: debt.due,
        notes: 'التزام تجريبي',
      });
      bump('liability');
    }
  }
  for (const pay of manualPayments) {
    if (pay.date.startsWith(`${YEAR}-${String(month).padStart(2, '0')}-`)) {
      const row = sys.listLiabilities({ creditor: pay.creditor, outstandingOnly: true })[0];
      if (row && Number(row.remaining_balance) >= pay.amount) {
        sys.recordLiabilityPayment({
          liability_id: row.id,
          date: pay.date,
          amount: pay.amount,
          payment_method: pay.method,
          notes: 'سداد جزئي تجريبي',
        });
        bump('liability_payment');
      }
    }
  }

  // Settle part of a previous recoverable family advance.
  if (month > 1 && recoverableAdvances.length) {
    const advanceId = recoverableAdvances.shift();
    const isSettled = sys.rawDb.prepare('SELECT settled_amount, amount FROM withdrawals WHERE id = ?').get(advanceId);
    const remaining = Number(isSettled.amount) - Number(isSettled.settled_amount ?? 0);
    if (remaining > 1000) {
      sys.settleWithdrawal(advanceId, { date: iso(month, 12), amount: 2000, notes: 'رد جزئي لسلفة عائلية (تجريبي)' });
    }
  }

  // Pay down one older credit-linked supplier/expense liability each month.
  if (month > 1) {
    const linked = sys.listLiabilities({ outstandingOnly: true })
      .filter((l) => l.source_type && l.debt_date < iso(month, 1))
      .sort((a, b) => String(a.debt_date).localeCompare(String(b.debt_date)))[0];
    if (linked && Number(linked.remaining_balance) > 2000) {
      const amount = Math.min(Number(linked.remaining_balance), Math.max(2000, Math.round(Number(linked.remaining_balance) * 0.4 / 100) * 100));
      if (amount > 0) {
        sys.recordLiabilityPayment({
          liability_id: linked.id,
          date: iso(month, Math.min(29, lastDayOf(month))),
          amount,
          payment_method: month % 2 === 0 ? 'bank' : 'cash',
          notes: 'سداد ذمة مشتريات/مصروف بالآجل (تجريبي)',
        });
        bump('liability_payment');
      }
    }
  }

  // Close month-end cash sessions (August includes a deliberate reconciliation difference).
  // Leave December open so today's session can be closed and tested manually.
  if (month < 12) {
    const endDay = lastDayOf(month);
    const endIso = iso(month, endDay);
    let preview = sys.getCashPreview(endIso);
    if (preview.expected_closing_balance < 0) {
      sys.createFunding({
        date: endIso,
        funding_type: 'owner_capital',
        source_name: 'المالك',
        amount: -preview.expected_closing_balance + 10000,
        notes: 'تغطية سيولة تجريبية',
      });
      bump('funding');
      preview = sys.getCashPreview(endIso);
    }
    const hasDifference = month === 8;
    const actual = preview.expected_closing_balance - (hasDifference ? 1750 : 0);
    sys.closeCashSession({
      date: endIso,
      actual_balance: actual,
      difference_note: hasDifference ? 'عجز نقدي تجريبي لاختبار تسوية النقدية' : '',
      // Month-end demo close intentionally spans the month's earlier unclosed days (owner-only combined close).
    }, { role: 'owner' });
    bump('cash_session');
  }
}

const health = sys.health();
if (!health.journal_check.valid) {
  throw new Error(`Journal integrity failed: ${JSON.stringify(health.journal_check)}`);
}

const range = { preset: 'custom', from: `${YEAR}-01-01`, to: `${YEAR}-12-31` };
const allReports = sys.getAllReports(range);

console.log(`Demo database seeded: ${dbPath}`);
console.log('Accounting start date:', health.settings.accounting_start_date);
console.log('Entries:', JSON.stringify(counts));
console.log('Journal integrity:', health.journal_check.checked, 'entries balanced');
console.log('Reports generated for 2026:');
for (const r of allReports) console.log(`  - ${r.key}: ${r.title_ar} (${r.rows.length} rows)`);
sys.close();
