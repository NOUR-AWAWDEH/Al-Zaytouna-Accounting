<script setup>
import { computed, onMounted, ref } from 'vue';
import { call } from '../api/bridge.js';
import { authState } from '../auth/state.js';
import { ar } from '../i18n/ar.js';
import { notifyError, notifySuccess } from '../stores/app.js';
import PageHeader from '../components/PageHeader.vue';
import PasswordInput from '../components/PasswordInput.vue';
import Icon from '../components/Icon.vue';

const timestampFormatter = new Intl.DateTimeFormat('ar', { dateStyle: 'medium', timeStyle: 'short' });
const users = ref([]);
const auditRows = ref([]);
const loading = ref(false);
const saving = ref(false);
const form = ref({ username: '', display_name: '', password: '', role: 'accountant' });
const roleOptions = computed(() => [
  { value: 'owner', label: ar.auth.owner },
  { value: 'accountant', label: ar.auth.accountant },
  { value: 'read_only', label: ar.auth.readOnly },
]);

async function loadUsers() {
  loading.value = true;
  try {
    [users.value, auditRows.value] = await Promise.all([
      call('list_users'),
      call('list_auth_audit', { limit: 100 }),
    ]);
  } catch (error) {
    notifyError(error);
  } finally {
    loading.value = false;
  }
}

async function addUser() {
  saving.value = true;
  try {
    await call('create_user', form.value);
    form.value = { username: '', display_name: '', password: '', role: 'accountant' };
    notifySuccess(ar.auth.userCreated);
    await loadUsers();
  } catch (error) {
    notifyError(error);
  } finally {
    saving.value = false;
  }
}

async function setUserStatus(user, active) {
  try {
    await call('update_user', {
      id: user.id,
      display_name: user.display_name,
      role: user.role,
      is_active: active,
    });
    notifySuccess(ar.auth.userUpdated);
    await loadUsers();
  } catch (error) {
    notifyError(error);
  }
}

async function setUserRole(user, role) {
  try {
    await call('update_user', {
      id: user.id,
      display_name: user.display_name,
      role,
      is_active: user.is_active,
    });
    notifySuccess(ar.auth.userUpdated);
    await loadUsers();
  } catch (error) {
    notifyError(error);
    await loadUsers();
  }
}

async function revokeSessions(user) {
  try {
    await call('revoke_user_sessions', { user_id: user.id });
    notifySuccess(ar.auth.sessionsRevoked);
  } catch (error) {
    notifyError(error);
  }
}

async function deleteUser(user) {
  const message = ar.auth.deleteUserConfirm.replace('{username}', user.username);
  if (!window.confirm(message)) return;
  try {
    await call('delete_user', { user_id: user.id });
    notifySuccess(ar.auth.userDeleted);
    await loadUsers();
  } catch (error) {
    notifyError(error);
  }
}

async function clearAudit() {
  if (!window.confirm(ar.auth.auditClearConfirm)) return;
  loading.value = true;
  try {
    const result = await call('clear_auth_audit', {});
    auditRows.value = [];
    notifySuccess(`${ar.auth.auditCleared}${result?.deleted ? ` (${result.deleted})` : ''}`);
  } catch (error) {
    notifyError(error);
  } finally {
    loading.value = false;
  }
}

function formatLastLogin(timestamp) {
  if (!timestamp) return ar.auth.neverLoggedIn;
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? '—' : timestampFormatter.format(date);
}
function auditEventLabel(eventType) {
  return ar.auth.auditEventLabels[eventType] || ar.auth.genericAuditEvent;
}

onMounted(loadUsers);
</script>

<template>
  <section class="view-section">
    <PageHeader
      :title="ar.auth.usersTitle"
      :subtitle="ar.auth.usersSubtitle"
      icon="user"
      :loading="loading"
      @refresh="loadUsers"
    />

    <div class="card">
      <div class="card-header">
        <h3 class="card-title">
          <Icon name="plus" :size="20" />
          <span>{{ ar.auth.createUser }}</span>
        </h3>
      </div>
      <form class="auth-user-form card-body" @submit.prevent="addUser">
        <label class="form-field">
          <span class="field-caption">{{ ar.auth.username }}</span>
          <input v-model.trim="form.username" type="text" required minlength="3" maxlength="64" autocomplete="off" dir="ltr">
        </label>
        <label class="form-field">
          <span class="field-caption">{{ ar.auth.displayName }}</span>
          <input v-model.trim="form.display_name" type="text" required maxlength="100" autocomplete="off">
        </label>
        <PasswordInput
          v-model="form.password"
          :label="ar.auth.password"
          autocomplete="new-password"
          required
          :minlength="10"
          :maxlength="1024"
        />
        <label class="form-field">
          <span class="field-caption">{{ ar.auth.role }}</span>
          <select v-model="form.role">
            <option v-for="role in roleOptions" :key="role.value" :value="role.value">{{ role.label }}</option>
          </select>
        </label>
        <button class="btn btn-primary" type="submit" :disabled="saving">
          {{ saving ? ar.messages.loading : ar.auth.createUser }}
        </button>
      </form>
    </div>

    <div class="card">
      <div class="card-header">
        <h3 class="card-title">
          <Icon name="user" :size="20" />
          <span>{{ ar.auth.usersTitle }}</span>
        </h3>
        <span v-if="!loading" class="badge badge-olive">{{ users.length }}</span>
      </div>
      <div v-if="loading" class="empty-state">{{ ar.messages.loading }}</div>
      <div v-else-if="!users.length" class="empty-state"><p>{{ ar.auth.noUsers }}</p></div>
      <div v-else class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>{{ ar.auth.username }}</th>
              <th>{{ ar.auth.displayName }}</th>
              <th>{{ ar.auth.role }}</th>
              <th>{{ ar.auth.status }}</th>
              <th>{{ ar.auth.lastLogin }}</th>
              <th>{{ ar.auth.actions }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="user in users" :key="user.id" :class="{ 'row-muted': !user.is_active }">
              <td class="num" dir="ltr">{{ user.username }}</td>
              <td>{{ user.display_name }}</td>
              <td>
                <select
                  class="input-compact"
                  :value="user.role"
                  :disabled="!user.is_active"
                  @change="setUserRole(user, $event.target.value)"
                >
                  <option v-for="role in roleOptions" :key="role.value" :value="role.value">{{ role.label }}</option>
                </select>
              </td>
              <td>
                <span class="badge" :class="user.is_active ? 'badge-success' : 'badge-muted'">
                  {{ user.is_active ? ar.auth.active : ar.auth.inactive }}
                </span>
              </td>
              <td>{{ formatLastLogin(user.last_login_at) }}</td>
              <td class="table-actions">
                <button
                  type="button"
                  class="btn btn-sm btn-outline"
                  :disabled="user.id === authState.user?.id && user.is_active"
                  @click="setUserStatus(user, !user.is_active)"
                >{{ user.is_active ? ar.auth.deactivate : ar.auth.activate }}</button>
                <button type="button" class="btn btn-sm btn-outline" @click="revokeSessions(user)">
                  {{ ar.auth.revokeSessions }}
                </button>
                <button
                  type="button"
                  class="btn btn-sm btn-danger-outline"
                  :disabled="user.id === authState.user?.id"
                  @click="deleteUser(user)"
                >
                  {{ ar.auth.deleteUser }}
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <div class="card">
      <div class="card-header">
        <h3 class="card-title">
          <Icon name="shield" :size="20" />
          <span>{{ ar.auth.auditTitle }}</span>
        </h3>
        <button
          type="button"
          class="btn btn-sm btn-outline"
          :disabled="loading || auditRows.length === 0"
          @click="clearAudit"
        >
          {{ ar.auth.auditClear }}
        </button>
      </div>
      <div v-if="!auditRows.length" class="empty-state"><p>{{ ar.messages.emptyTable }}</p></div>
      <div v-else class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>{{ ar.fields.date }}</th>
              <th>{{ ar.auth.auditUser }}</th>
              <th>{{ ar.auth.actions }}</th>
              <th>{{ ar.auth.status }}</th>
              <th>{{ ar.fields.notes }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="event in auditRows" :key="event.id">
              <td>{{ formatLastLogin(event.occurred_at) }}</td>
              <td dir="ltr">{{ event.username || '—' }}</td>
              <td>{{ auditEventLabel(event.event_type) }}</td>
              <td>
                <span class="badge" :class="event.success ? 'badge-success' : 'badge-danger'">
                  {{ event.success ? ar.auth.active : ar.auth.inactive }}
                </span>
              </td>
              <td>{{ event.message_ar }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </section>
</template>
