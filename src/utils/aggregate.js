// Pure presentation aggregations over rows already fetched from the API.
// Financial source-of-truth remains SQLite; these helpers only summarize listed rows for display.

export function sumBy(rows, key) {
  return (rows || []).reduce((sum, row) => sum + Number(row?.[key] || 0), 0);
}

export function countByMethod(rows, method, amountKey = 'amount') {
  return (rows || [])
    .filter((r) => r.payment_method === method)
    .reduce((sum, r) => sum + Number(r[amountKey] || 0), 0);
}

export function groupPurchasesByItem(purchases) {
  const map = new Map();
  for (const purchase of purchases || []) {
    for (const item of purchase.items || []) {
      const key = String(item.item_name || '').trim() || 'صنف غير محدد';
      const entry = map.get(key) || { name: key, quantity: 0, total: 0, invoices: 0 };
      entry.quantity += Number(item.quantity || 0);
      entry.total += Number(item.line_total || 0);
      entry.invoices += 1;
      map.set(key, entry);
    }
  }
  return Array.from(map.values()).sort((a, b) => b.total - a.total);
}

export function groupPurchasesBySupplier(purchases) {
  const map = new Map();
  for (const purchase of purchases || []) {
    const key = String(purchase.supplier || '').trim() || 'مورد غير محدد';
    const entry = map.get(key) || { supplier: key, count: 0, cash_total: 0, credit_total: 0, total: 0 };
    entry.count += 1;
    entry.total += Number(purchase.total_amount || 0);
    if (purchase.payment_method === 'credit') entry.credit_total += Number(purchase.total_amount || 0);
    else entry.cash_total += Number(purchase.total_amount || 0);
    map.set(key, entry);
  }
  return Array.from(map.values()).sort((a, b) => b.total - a.total);
}

export function groupExpensesByCategory(expenses, labelsMap) {
  const map = new Map();
  for (const expense of expenses || []) {
    const key = expense.category;
    const entry = map.get(key) || { category: key, label: labelsMap[key] || key, count: 0, total: 0 };
    entry.count += 1;
    entry.total += Number(expense.amount || 0);
    map.set(key, entry);
  }
  return Array.from(map.values()).sort((a, b) => b.total - a.total);
}
