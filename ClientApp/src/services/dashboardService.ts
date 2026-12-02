import { apiClient, cleanParams } from './apiClient';
import type { Dashboard } from '../types/api';

export const dashboardService = {
  get: (year: number | null) => apiClient.get<Dashboard>('/dashboard', { params: cleanParams({ year }) }).then((r) => r.data),
};
