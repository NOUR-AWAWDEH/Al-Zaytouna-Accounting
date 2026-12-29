// Print helpers that isolate exactly the report or creditor statement on paper.

function runIsolatedPrint(mode) {
  const body = document.body;
  const previous = body.getAttribute('data-print-target');
  body.setAttribute('data-print-target', mode);

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    if (previous === null) body.removeAttribute('data-print-target');
    else body.setAttribute('data-print-target', previous);
    window.removeEventListener('afterprint', cleanup);
  };

  window.addEventListener('afterprint', cleanup);
  setTimeout(() => {
    try {
      window.print();
    } finally {
      setTimeout(cleanup, 800);
    }
  }, 80);
}

export function printReportOnly() {
  runIsolatedPrint('report');
}

export function printStatementOnly() {
  runIsolatedPrint('statement');
}
