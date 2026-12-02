import { apiClient } from './apiClient';
import type { User } from '../types/api';

export const authService = {
  /** Current admin, or rejects with 401. Also refreshes the CSRF cookie. */
  me: () => apiClient.get<User>('/auth/me').then((r) => r.data),
  login: (userNameOrEmail: string, password: string, rememberMe: boolean) =>
    apiClient.post<User>('/auth/login', { userNameOrEmail, password, rememberMe }).then((r) => r.data),
  logout: () => apiClient.post<void>('/auth/logout').then(() => undefined),
};
