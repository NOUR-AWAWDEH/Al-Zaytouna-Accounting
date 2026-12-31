import { reactive } from 'vue';

export const authState = reactive({
  accessToken: '',
  user: null,
  permissions: null,
});

export function clearAuthState() {
  authState.accessToken = '';
  authState.user = null;
  authState.permissions = null;
}

export function setAuthState({ access_token, user, permissions }) {
  authState.accessToken = String(access_token || '');
  authState.user = user || null;
  authState.permissions = permissions || null;
}
