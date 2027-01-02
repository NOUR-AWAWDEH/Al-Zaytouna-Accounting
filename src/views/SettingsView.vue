<script setup>
import { ref, computed, onMounted } from 'vue';
import { call, isTauri, pickFilePath, setAutoBackupSchedule } from '../api/bridge.js';
import { ar } from '../i18n/ar.js';
import { formatBytes, formatDate, formatMoney, referenceTypeLabel, todayIso } from '../utils/format.js';
import { appState, loadOwnerSettings as loadSettings, notifyError, notifyInfo, notifySuccess, notifyWarning } from '../stores/app.js';
import PageHeader from '../components/PageHeader.vue';
import Modal from '../components/Modal.vue';
import Icon from '../components/Icon.vue';

const loadingPage = ref(false);
const savingGeneral = ref(false);
const checkingHealth = ref(false);
const backingUp = ref(false);
const validating = ref(false);
const restoring = ref(false);

const hasJournalEntries = ref(false);
const health = ref(null);
const healthError = ref('');

const form = ref({
  business_name: '',
  accounting_start_date: '',
});

function syncFormFromSettings() {
  form.value = {
    business_name: appState.settings.business_name || ar.app.defaultBusinessName,
    accounting_start_date: appState.settings.accounting_start_date || '2026-01-01',
  };
}

const generalDirty = computed(() => {
  const businessChanged = form.value.business_name.trim() !== (appState.settings.business_name || '').trim();
  const startChanged = form.value.accounting_start_date !== appState.settings.accounting_start_date;
  return businessChanged || startChanged;
});

async function refreshHealthAndLock() {
  healthError.value = '';
  const [journalRes, healthRes] = await Promise.allSettled([
    call('get_journal', {}),
    call('health'),
  ]);
  if (journalRes.status === 'fulfilled') {
    hasJournalEntries.value = Array.isArray(journalRes.value) && journalRes.value.length > 0;
  }
  if (healthRes.status === 'fulfilled') {
    health.value = healthRes.value;
  } else {
    health.value = null;
    healthError.value = healthRes.reason?.message || ar.messages.unexpectedError;
  }
}

async function loadAll() {
  loadingPage.value = true;
  try {
    await loadSettings();
    syncFormFromSettings();
    await refreshHealthAndLock();
  } catch (err) {
    notifyError(err);
  } finally {
    loadingPage.value = false;
  }
}

async function checkHealth() {
  checkingHealth.value = true;
  try {
    health.value = await call('health');
    healthError.value = '';
  } catch (err) {
    notifyError(err);
  } finally {
    checkingHealth.value = false;
  }
}

async function submitGeneral() {
  const name = form.value.business_name.trim();
  if (!name) {
    notifyError(ar.messages.businessNameRequired);
    return;
  }
  const payload = { business_name: name };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(form.value.accounting_start_date)) {
    notifyError(ar.messages.dateRequired);
    return;
  }
  if (form.value.accounting_start_date !== appState.settings.accounting_start_date) {
    payload.accounting_start_date = form.value.accounting_start_date;
  }

  savingGeneral.value = true;
  try {
    await call('update_settings', payload);
    await loadSettings();
    syncFormFromSettings();
    notifySuccess(ar.messages.settingsSaved);
  } catch (err) {
    notifyError(err);
  } finally {
    savingGeneral.value = false;
  }
}

// Manual backup creation
const backupSavePath = ref('');
const lastBackup = ref(null);
const suggestedBackupName = computed(() => `zaytouna-backup-${todayIso()}.sqlite`);

async function browseBackupSave() {
  const picked = await pickFilePath('save', suggestedBackupName.value);
  if (picked) {
    backupSavePath.value = picked;
    lastBackup.value = null;
  } else if (!isTauri()) {
    // Browser preview cannot open a native dialog; focus the field instead.
    // Leaving it empty is fine — the backup then saves automatically on drive C.
    document.getElementById('backup-save-path')?.focus();
  }
}

async function createBackup() {
  let destination = backupSavePath.value.trim();
  if (!destination && isTauri()) {
    // Packaged app: let the user pick the destination with the Windows dialog.
    await browseBackupSave();
    destination = backupSavePath.value.trim();
    if (!destination) return; // user cancelled the dialog
  }
  // Browser preview mode has no file dialog: an empty path means the core
  // saves a timestamped backup into a "backups" folder next to the database.
  backingUp.value = true;
  try {
    lastBackup.value = await call('create_backup', { destination_path: destination });
    notifySuccess(ar.messages.backupCreated);
  } catch (err) {
    notifyError(err);
  } finally {
    backingUp.value = false;
  }
}

// Manual restore with mandatory validation before restore
const restorePath = ref('');
const validationResult = ref(null);
const validatedPath = ref('');
const confirmReplace = ref(false);
const restoreModalOpen = ref(false);

const isCurrentPathValidated = computed(() => {
  const current = restorePath.value.trim();
  return Boolean(
    current &&
      validatedPath.value === current &&
      validationResult.value?.valid === true &&
      validationResult.value?.integrity_check === 'ok',
  );
});

function onRestorePathInput() {
  // Invalidate prior validation whenever the user edits the file path.
  if (restorePath.value.trim() !== validatedPath.value) {
    validationResult.value = null;
    validatedPath.value = '';
    confirmReplace.value = false;
  }
}

async function browseRestoreFile() {
  const picked = await pickFilePath('open');
  if (picked) {
    restorePath.value = picked;
    onRestorePathInput();
  } else if (!isTauri()) {
    document.getElementById('restore-file-path')?.focus();
  }
}

async function validateBackup() {
  const target = restorePath.value.trim();
  if (!target) {
    notifyError(ar.messages.backupPathRequired);
    return;
  }
  validating.value = true;
  validationResult.value = null;
  validatedPath.value = '';
  confirmReplace.value = false;
  try {
    const result = await call('validate_backup', { backup_path: target });
    validationResult.value = result;
    if (result?.valid) {
      validatedPath.value = target;
      notifySuccess(ar.messages.backupValidatedOk);
    } else {
      notifyError(ar.messages.restoreConfirmWarning);
    }
  } catch (err) {
    notifyError(err);
  } finally {
    validating.value = false;
  }
}

function openRestoreConfirm() {
  if (!isCurrentPathValidated.value) {
    notifyError(ar.messages.backupValidateFirst);
    return;
  }
  if (!confirmReplace.value) return;
  restoreModalOpen.value = true;
}

async function executeRestore() {
  if (!isCurrentPathValidated.value || !confirmReplace.value) return;
  const target = validatedPath.value;
  restoring.value = true;
  try {
    await call('restore_backup', { backup_path: target });
    restoreModalOpen.value = false;
    validationResult.value = null;
    validatedPath.value = '';
    confirmReplace.value = false;
    lastBackup.value = null;
    await loadSettings();
    syncFormFromSettings();
    await refreshHealthAndLock();
    // Force other modules to remount and read the restored database cleanly.
    appState.dataVersion += 1;
    notifySuccess(ar.messages.backupRestored);
  } catch (err) {
    notifyError(err);
  } finally {
    restoring.value = false;
  }
}

// Scheduled daily automatic backup (13:00 to C:\Backup, 30-day retention)
const autoBackupSaving = ref(false);
const autoBackupEnabled = computed(() => appState.settings.auto_backup_enabled === '1');
const autoBackupStatus = computed(() => {
  const s = appState.settings.last_auto_backup_status;
  if (s === 'success') return ar.settingsView.autoBackupStatusSuccess;
  if (s === 'failed') return ar.settingsView.autoBackupStatusFailed;
  return ar.settingsView.autoBackupStatusNone;
});

// Process / error log (local diagnostics)
const processLogRows = ref([]);
const processLogLoading = ref(false);
const processLogFilter = ref('errors');

// Money/stock change audit trail (owner-only, append-only)
const moneyAuditRows = ref([]);
const moneyAuditLoading = ref(false);

async function loadMoneyAudit() {
  moneyAuditLoading.value = true;
  try {
    moneyAuditRows.value = await call('list_money_audit', { limit: 200 });
  } catch (err) {
    notifyError(err);
    moneyAuditRows.value = [];
  } finally {
    moneyAuditLoading.value = false;
  }
}

function moneyAuditActor(row) {
  const name = row.actor_display_name || row.actor_username || '—';
  if (row.actor_display_name && row.actor_username) return `${name} (${row.actor_username})`;
  return name;
}

function moneyAuditAmount(row) {
  const d = row.details || {};
  const value = d.amount ?? d.total_amount ?? d.total_cost ?? d.cost ?? d.original_amount
    ?? d.expected_closing_balance ?? d.actual_closing_balance;
  return typeof value === 'number' ? formatMoney(value) : '—';
}

function moneyAuditReference(row) {
  const label = referenceTypeLabel(row.reference_type || '');
  return row.reference_id ? `${label} #${row.reference_id}` : label;
}

const filteredProcessLog = computed(() => {
  const rows = Array.isArray(processLogRows.value) ? processLogRows.value : [];
  if (processLogFilter.value === 'all') return rows;
  return rows.filter((r) => r.level === 'error');
});

function processLogLevelLabel(level) {
  if (level === 'warning') return ar.settingsView.processLogLevelWarning;
  if (level === 'info') return ar.settingsView.processLogLevelInfo;
  return ar.settingsView.processLogLevelError;
}

function processLogLevelClass(level) {
  if (level === 'warning') return 'badge-warning';
  if (level === 'info') return 'badge-muted';
  return 'badge-danger';
}

function formatLogTime(value) {
  if (!value) return '-';
  const raw = String(value).replace(' ', 'T');
  const d = new Date(raw.endsWith('Z') ? raw : raw + 'Z');
  if (Number.isNaN(d.getTime())) return String(value);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return formatDate(d.toISOString().slice(0, 10)) + ' ' + hh + ':' + mm + ':' + ss;
}

async function loadProcessLog() {
  processLogLoading.value = true;
  try {
    processLogRows.value = await call('list_process_log', { limit: 200 });
  } catch (err) {
    // Keep page usable; show toast once.
    notifyError(err);
    processLogRows.value = [];
  } finally {
    processLogLoading.value = false;
  }
}

async function clearProcessLog() {
  const ok = window.confirm(ar.settingsView.processLogClearConfirm);
  if (!ok) return;
  processLogLoading.value = true;
  try {
    await call('clear_process_log', {});
    await loadProcessLog();
    notifySuccess(ar.settingsView.processLogCleared);
  } catch (err) {
    notifyError(err);
  } finally {
    processLogLoading.value = false;
  }
}
const autoBackupLastText = computed(() => {
  const iso = appState.settings.last_auto_backup_at;
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return formatDate(iso);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${formatDate(iso)} ${hh}:${mm}`;
});

async function toggleAutoBackup(event) {
  const enabled = event.target.checked;
  autoBackupSaving.value = true;
  try {
    const inDesktopApp = isTauri();
    // Register/remove the Windows Task Scheduler job first; only persist
    // the setting when scheduling succeeded (desktop app).
    if (inDesktopApp) await setAutoBackupSchedule(enabled);
    await call('set_auto_backup_enabled', { enabled });
    if (enabled) {
      // Enabling after 13:00 should not wait until tomorrow: run the same
      // catch-up check used at startup (creates today's backup if due).
      const result = await call('run_scheduled_backup', {}).catch(() => null);
      await loadSettings();
      if (result?.created) notifyInfo(ar.settingsView.autoBackupCreatedMsg);
      return;
    }
    await loadSettings();
    if (enabled) {
      notifySuccess(ar.settingsView.autoBackupEnabledMsg);
      if (!inDesktopApp) notifyWarning(ar.settingsView.autoBackupBrowserNote);
    } else {
      notifySuccess(ar.settingsView.autoBackupDisabledMsg);
    }
  } catch (err) {
    notifyError(err);
    await loadSettings().catch(() => {});
  } finally {
    autoBackupSaving.value = false;
  }
}

onMounted(async () => { await loadAll(); await Promise.all([loadProcessLog(), loadMoneyAudit()]); });
</script>

<template>
  <section class="view-section settings-view">
    <PageHeader
      :title="ar.settingsView.title"
      :subtitle="ar.settingsView.subtitle"
      icon="settings"
      :loading="loadingPage"
      @refresh="loadAll"
    />

    <div class="settings-two-col">
      <!-- General settings -->
      <div class="card">
        <div class="card-header">
          <h3 class="card-title">
            <Icon name="building" :size="20" />
            <span>{{ ar.settingsView.generalSection }}</span>
          </h3>
        </div>
        <form class="card-body" @submit.prevent="submitGeneral">
          <div class="form-field">
            <label for="settings-business-name">{{ ar.fields.businessName }} <span class="req">*</span></label>
            <input
              id="settings-business-name"
              v-model="form.business_name"
              type="text"
              maxlength="120"
              required
            />
          </div>

          <div class="form-field">
            <label for="settings-start-date">
              {{ ar.fields.accountingStartDate }}
            </label>
            <input
              id="settings-start-date"
              v-model="form.accounting_start_date"
              type="date"
              dir="ltr"
              class="num"
              required
            />
            <p v-if="hasJournalEntries" class="form-hint field-help-lock">
              <Icon name="shield" :size="15" />
              <span>يمكنك تغيير هذا التاريخ يدوياً في أي وقت، بشرط ألا يكون بعد تاريخ أول عملية مسجلة. الحالي: {{ formatDate(appState.settings.accounting_start_date) }}</span>
            </p>
            <p v-else class="form-hint">
              يمكنك تعديل تاريخ بداية النظام يدوياً قبل تسجيل أول قيد مالي. الحالي: {{ formatDate(appState.settings.accounting_start_date) }}
            </p>
          </div>

          <div class="form-actions">
            <button type="submit" class="btn btn-primary" :disabled="savingGeneral || !generalDirty">
              <Icon name="check" :size="17" />
              <span>{{ savingGeneral ? ar.messages.loading : ar.buttons.saveChanges }}</span>
            </button>
            <button type="button" class="btn btn-outline" :disabled="savingGeneral" @click="syncFormFromSettings">
              {{ ar.buttons.reset }}
            </button>
          </div>
        </form>
      </div>

      <!-- System & currency info -->
      <div class="card">
        <div class="card-header">
          <h3 class="card-title">
            <Icon name="info" :size="20" />
            <span>{{ ar.settingsView.systemInfoTitle }}</span>
          </h3>
        </div>
        <div class="card-body">
          <div class="kv-stack">
            <div class="kv-row">
              <span class="kv-label">{{ ar.fields.accountingStartDate }}</span>
              <strong class="kv-value num" dir="ltr">{{ formatDate(appState.settings.accounting_start_date) }}</strong>
            </div>
            <div class="kv-row">
              <span class="kv-label">اسم النظام</span>
              <span class="kv-value">{{ appState.settings.software_name || ar.app.name }}</span>
            </div>
            <div class="kv-row">
              <span class="kv-label">العملة الأساسية</span>
              <span class="kv-value">
                <span class="num" dir="ltr">{{ appState.settings.currency || 'ILS' }} ({{ ar.app.currencySymbol }})</span>
                — {{ ar.app.currencyLabel }}
              </span>
            </div>
            <div class="kv-row">
              <span class="kv-label">الحالة</span>
              <span class="kv-value"><span class="badge badge-success">{{ ar.app.offlineNote }}</span></span>
            </div>
          </div>
          <ul class="system-notes-list">
            <li>{{ ar.settingsView.currencyInfo }}</li>
            <li>{{ ar.settingsView.dbInfo }}</li>
            <li>{{ ar.settingsView.offlineInfo }}</li>
            <li>{{ ar.settingsView.uiDirectionInfo }}</li>
          </ul>
        </div>
      </div>
    </div>

    <!-- Accounting integrity health -->
    <div class="card">
      <div class="card-header">
        <h3 class="card-title">
          <Icon name="shield" :size="20" />
          <span>{{ ar.settingsView.accountingHealth }}</span>
        </h3>
        <button type="button" class="btn btn-sm btn-outline" :disabled="checkingHealth" @click="checkHealth">
          <Icon name="refresh" :size="15" />
          <span>{{ ar.buttons.refresh }}</span>
        </button>
      </div>
      <div class="card-body">
        <div v-if="healthError" class="alert alert-danger" style="margin-bottom: 0">
          <Icon name="alert" :size="20" />
          <p>{{ healthError }}</p>
        </div>
        <div v-else-if="health?.journal_check" class="journal-health-banner">
          <div class="alert" :class="health.journal_check.valid ? 'alert-success' : 'alert-danger'" style="margin-bottom: 0; width: 100%">
            <Icon :name="health.journal_check.valid ? 'check' : 'alert'" :size="22" />
            <div>
              <p class="text-strong" style="margin: 0">
                {{ health.journal_check.valid ? ar.messages.journalBalanced : ar.messages.journalUnbalanced }}
              </p>
              <p class="form-hint" style="margin: 4px 0 0">
                {{ ar.messages.entriesChecked }}: <strong class="num" dir="ltr">{{ health.journal_check.checked }}</strong>
                <template v-if="health.journal_check.errors?.length">
                  — {{ health.journal_check.errors.length }} قيد يحتاج إلى مراجعة
                </template>
              </p>
            </div>
          </div>
        </div>
        <div v-else class="loading-panel">
          <span class="spinner" />
          <span>{{ ar.messages.loading }}</span>
        </div>
      </div>
    </div>

    <!-- Manual backup & restore -->
    <div class="card">
      <div class="card-header">
        <h3 class="card-title">
          <Icon name="download" :size="20" />
          <span>{{ ar.settingsView.backupTitle }}</span>
        </h3>
        <span class="badge badge-olive">يدوي + مجدول</span>
      </div>
      <div class="card-body">
        <div class="alert alert-warning">
          <Icon name="alert" :size="20" />
          <p>{{ ar.messages.manualBackupOnly }}</p>
        </div>

        <div class="settings-two-col backup-panels">
          <!-- Create backup -->
          <div class="sub-card">
            <h4 class="sub-card-title">{{ ar.settingsView.createBackupCard }}</h4>
            <div class="form-field">
              <label for="backup-save-path">{{ ar.fields.backupSavePath }}</label>
              <div class="path-input-row">
                <input
                  id="backup-save-path"
                  v-model="backupSavePath"
                  type="text"
                  dir="ltr"
                  autocomplete="off"
                  :placeholder="ar.settingsView.pathPlaceholderSave"
                  @input="lastBackup = null"
                />
                <button type="button" class="btn btn-outline" :disabled="backingUp" @click="browseBackupSave">
                  {{ ar.buttons.browse }}
                </button>
              </div>
              <p class="form-hint">
                اترك الحقل فارغاً لحفظ نسخة تلقائياً في مجلد النسخ الاحتياطية الافتراضي على القرص C مع التاريخ والوقت في اسمها، أو اكتب مساراً كاملاً من اختيارك على أي قرص.
                الاسم المقترح: <span class="num" dir="ltr">{{ suggestedBackupName }}</span>
              </p>
            </div>

            <div class="form-actions">
              <button type="button" class="btn btn-primary" :disabled="backingUp" @click="createBackup">
                <Icon name="download" :size="17" />
                <span>{{ backingUp ? ar.messages.loading : ar.buttons.createBackup }}</span>
              </button>
            </div>

            <div v-if="lastBackup" class="backup-result-box alert alert-success">
              <Icon name="check" :size="20" />
              <div style="flex: 1">
                <p class="text-strong" style="margin-top: 0">{{ ar.messages.backupCreated }}</p>
                <div class="kv-stack">
                  <div class="kv-row">
                    <span class="kv-label">{{ ar.messages.savePath }}</span>
                    <span class="kv-value num path-value" dir="ltr">{{ lastBackup.path }}</span>
                  </div>
                  <div class="kv-row">
                    <span class="kv-label">{{ ar.messages.fileSize }}</span>
                    <span class="kv-value">{{ formatBytes(lastBackup.size_bytes) }}</span>
                  </div>
                  <div class="kv-row">
                    <span class="kv-label">{{ ar.messages.integrityLabel }}</span>
                    <span class="kv-value">
                      {{ lastBackup.validation?.integrity_check === 'ok' ? ar.messages.integrityOk : '—' }}
                      — {{ lastBackup.validation?.journal_check?.valid ? ar.messages.journalBalanced : '' }}
                    </span>
                  </div>
                </div>
                <p class="form-hint" style="margin-bottom: 0">{{ ar.settingsView.backupSizeNote }}</p>
              </div>
            </div>
          </div>

          <!-- Validate & restore -->
          <div class="sub-card">
            <h4 class="sub-card-title">{{ ar.settingsView.restoreCard }}</h4>
            <ol class="restore-steps">
              <li>{{ ar.settingsView.restoreStep1 }}</li>
              <li>{{ ar.settingsView.restoreStep2 }}</li>
            </ol>

            <div class="form-field">
              <label for="restore-file-path">{{ ar.fields.backupFilePath }} <span class="req">*</span></label>
              <div class="path-input-row">
                <input
                  id="restore-file-path"
                  v-model="restorePath"
                  type="text"
                  dir="ltr"
                  autocomplete="off"
                  :placeholder="ar.settingsView.pathPlaceholderOpen"
                  @input="onRestorePathInput"
                />
                <button type="button" class="btn btn-outline" :disabled="validating || restoring" @click="browseRestoreFile">
                  {{ ar.buttons.browse }}
                </button>
              </div>
            </div>

            <div class="form-actions">
              <button type="button" class="btn btn-primary-soft" :disabled="validating || restoring" @click="validateBackup">
                <Icon name="search" :size="17" />
                <span>{{ validating ? ar.messages.loading : ar.buttons.validateBackup }}</span>
              </button>
            </div>

            <div v-if="validationResult && isCurrentPathValidated" class="validation-box alert alert-success">
              <Icon name="shield" :size="20" />
              <div style="flex: 1">
                <p class="text-strong" style="margin-top: 0">{{ ar.messages.backupValidatedOk }}</p>
                <div class="kv-stack">
                  <div class="kv-row">
                    <span class="kv-label">{{ ar.messages.integrityLabel }}</span>
                    <span class="kv-value">{{ ar.messages.integrityOk }}</span>
                  </div>
                  <div class="kv-row">
                    <span class="kv-label">{{ ar.messages.accountsChecked }}</span>
                    <span class="kv-value num" dir="ltr">{{ validationResult.accounts_count }}</span>
                  </div>
                  <div class="kv-row">
                    <span class="kv-label">{{ ar.messages.entriesChecked }}</span>
                    <span class="kv-value num" dir="ltr">{{ validationResult.journal_check?.checked ?? 0 }}</span>
                  </div>
                </div>

                <label class="checkbox-field highlight-check restore-confirm-check">
                  <input v-model="confirmReplace" type="checkbox" />
                  <span>{{ ar.settingsView.confirmReplaceLabel }}</span>
                </label>

                <div class="form-actions" style="margin-top: 12px">
                  <button
                    type="button"
                    class="btn btn-danger"
                    :disabled="!confirmReplace || restoring"
                    @click="openRestoreConfirm"
                  >
                    <Icon name="alert" :size="17" />
                    <span>{{ ar.buttons.restoreBackup }}</span>
                  </button>
                </div>
              </div>
            </div>
            <p v-else class="form-hint" style="margin-top: 10px">
              {{ ar.messages.backupValidateFirst }}
            </p>
          </div>
        </div>

        <!-- Scheduled daily automatic backup -->
        <div class="sub-card auto-backup-card">
          <h4 class="sub-card-title">{{ ar.settingsView.autoBackupCard }}</h4>
          <label class="checkbox-field highlight-check">
            <input
              type="checkbox"
              :checked="autoBackupEnabled"
              :disabled="autoBackupSaving"
              @change="toggleAutoBackup"
            />
            <span>{{ ar.settingsView.autoBackupEnable }}</span>
          </label>
          <div class="kv-stack" style="margin-top: 12px">
            <div class="kv-row">
              <span class="kv-label">{{ ar.settingsView.autoBackupFolder }}</span>
              <strong class="kv-value num path-value" dir="ltr">{{ appState.settings.auto_backup_folder || 'C:\\Backup' }}</strong>
            </div>
            <div class="kv-row">
              <span class="kv-label">{{ ar.settingsView.autoBackupTime }}</span>
              <strong class="kv-value num" dir="ltr">{{ appState.settings.auto_backup_time || '13:00' }}</strong>
            </div>
            <div class="kv-row">
              <span class="kv-label">{{ ar.settingsView.autoBackupLast }}</span>
              <strong class="kv-value">{{ autoBackupLastText }} — {{ autoBackupStatus }}</strong>
            </div>
            <div v-if="appState.settings.last_auto_backup_path" class="kv-row">
              <span class="kv-label">{{ ar.messages.savePath }}</span>
              <span class="kv-value num path-value" dir="ltr">{{ appState.settings.last_auto_backup_path }}</span>
            </div>
          </div>
          <div
            v-if="appState.settings.last_auto_backup_status === 'failed' && appState.settings.last_auto_backup_error_ar"
            class="alert alert-danger"
            style="margin-top: 12px; margin-bottom: 0"
          >
            {{ appState.settings.last_auto_backup_error_ar }}
          </div>
          <p class="form-hint" style="margin-top: 10px">{{ ar.settingsView.autoBackupHint }}</p>
        </div>
      </div>
    </div>

    <!-- Process / error log -->
    <div class="card">
      <div class="card-header">
        <h3 class="card-title">
          <Icon name="alert" :size="20" />
          <span>{{ ar.settingsView.processLogTitle }}</span>
        </h3>
        <div class="inline-actions">
          <select v-model="processLogFilter" class="input-compact" :disabled="processLogLoading">
            <option value="errors">{{ ar.settingsView.processLogFilterErrors }}</option>
            <option value="all">{{ ar.settingsView.processLogFilterAll }}</option>
          </select>
          <button type="button" class="btn btn-sm btn-outline" :disabled="processLogLoading" @click="loadProcessLog">
            <Icon name="refresh" :size="15" />
            <span>{{ ar.settingsView.processLogRefresh }}</span>
          </button>
          <button type="button" class="btn btn-sm btn-outline" :disabled="processLogLoading || processLogRows.length === 0" @click="clearProcessLog">
            {{ ar.settingsView.processLogClear }}
          </button>
        </div>
      </div>
      <div class="card-body">
        <p class="form-hint" style="margin-top: 0">{{ ar.settingsView.processLogHint }}</p>
        <div v-if="processLogLoading" class="loading-panel">
          <span class="spinner" />
          <span>{{ ar.messages.loading }}</span>
        </div>
        <div v-else-if="filteredProcessLog.length === 0" class="empty-state">
          <p>{{ ar.settingsView.processLogEmpty }}</p>
        </div>
        <div v-else class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>{{ ar.settingsView.processLogTime }}</th>
                <th>{{ ar.settingsView.processLogLevel }}</th>
                <th>{{ ar.settingsView.processLogCommand }}</th>
                <th>{{ ar.settingsView.processLogStatus }}</th>
                <th>{{ ar.settingsView.processLogMessage }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in filteredProcessLog" :key="row.id">
                <td class="num" dir="ltr" style="white-space: nowrap;">{{ formatLogTime(row.occurred_at) }}</td>
                <td>
                  <span class="badge" :class="processLogLevelClass(row.level)">{{ processLogLevelLabel(row.level) }}</span>
                </td>
                <td class="num" dir="ltr">{{ row.command || '-' }}</td>
                <td class="num" dir="ltr">{{ row.status || '-' }}</td>
                <td>{{ row.message_ar || '-' }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
    <!-- Money / stock change audit trail -->
    <div class="card">
      <div class="card-header">
        <h3 class="card-title">
          <Icon name="shield" :size="20" />
          <span>{{ ar.settingsView.moneyAuditTitle }}</span>
        </h3>
        <div class="inline-actions">
          <button type="button" class="btn btn-sm btn-outline" :disabled="moneyAuditLoading" @click="loadMoneyAudit">
            <Icon name="refresh" :size="15" />
            <span>{{ ar.settingsView.moneyAuditRefresh }}</span>
          </button>
        </div>
      </div>
      <div class="card-body">
        <p class="form-hint" style="margin-top: 0">{{ ar.settingsView.moneyAuditHint }}</p>
        <div v-if="moneyAuditLoading" class="loading-panel">
          <span class="spinner" />
          <span>{{ ar.messages.loading }}</span>
        </div>
        <div v-else-if="moneyAuditRows.length === 0" class="empty-state">
          <p>{{ ar.settingsView.moneyAuditEmpty }}</p>
        </div>
        <div v-else class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>{{ ar.settingsView.moneyAuditTime }}</th>
                <th>{{ ar.settingsView.moneyAuditUser }}</th>
                <th>{{ ar.settingsView.moneyAuditAction }}</th>
                <th>{{ ar.settingsView.moneyAuditAmount }}</th>
                <th>{{ ar.settingsView.moneyAuditReference }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in moneyAuditRows" :key="row.id">
                <td class="num" dir="ltr" style="white-space: nowrap;">{{ formatLogTime(row.occurred_at) }}</td>
                <td>{{ moneyAuditActor(row) }}</td>
                <td>{{ row.summary_ar || row.command }}</td>
                <td class="num">{{ moneyAuditAmount(row) }}</td>
                <td>{{ moneyAuditReference(row) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
    <!-- Restore confirmation modal -->
    <Modal :open="restoreModalOpen" :title="ar.messages.restoreConfirmTitle" size="sm" :persistent="restoring" @close="restoreModalOpen = false">
      <div class="alert alert-danger">
        <Icon name="alert" :size="22" />
        <p style="margin: 0">{{ ar.messages.restoreConfirmWarning }}</p>
      </div>
      <p class="form-hint">الملف الذي سيتم الاستعادة منه:</p>
      <p class="num path-value restore-target-path" dir="ltr">{{ validatedPath }}</p>
      <template #footer>
        <button type="button" class="btn btn-outline" :disabled="restoring" @click="restoreModalOpen = false">
          {{ ar.buttons.cancel }}
        </button>
        <button type="button" class="btn btn-danger" :disabled="restoring" @click="executeRestore">
          <Icon name="check" :size="17" />
          <span>{{ restoring ? ar.messages.loading : ar.settingsView.confirmRestoreBtn }}</span>
        </button>
      </template>
    </Modal>
  </section>
</template>

