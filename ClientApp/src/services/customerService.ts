import { apiClient, cleanParams } from './apiClient';
import type { CommandResponse, Customer, CustomerDetails, CustomerInput, CustomerListItem, LookupItem, Paged } from '../types/api';

export const customerService = {
  list: (search: string | null, page: number) =>
    apiClient.get<Paged<CustomerListItem>>('/customers', { params: cleanParams({ search, page }) }).then((r) => r.data),
  lookup: () => apiClient.get<LookupItem[]>('/customers/lookup').then((r) => r.data),
  get: (id: number) => apiClient.get<CustomerDetails>(`/customers/${id}`).then((r) => r.data),
  create: (input: CustomerInput) =>
    apiClient.post<CommandResponse<Customer>>('/customers', input).then((r) => r.data),
  update: (id: number, input: CustomerInput) =>
    apiClient.put<CommandResponse<Customer>>(`/customers/${id}`, input).then((r) => r.data),
  remove: (id: number) => apiClient.delete<CommandResponse<Customer>>(`/customers/${id}`).then((r) => r.data),
};
