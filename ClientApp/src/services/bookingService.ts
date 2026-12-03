import { apiClient, cleanParams } from './apiClient';
import type {
  AvailabilityResult, Booking, BookingDetails, BookingInput, BookingStatus, CommandResponse, GroundType, Paged, PaymentInput, PaymentStatusKey,
} from '../types/api';

export interface BookingListQuery {
  search?: string | null;
  date?: string | null;
  status?: BookingStatus | null;
  groundType?: GroundType | null;
  paymentStatus?: PaymentStatusKey | null;
  page?: number;
}

export interface AvailabilityQuery {
  startDate: string;
  startTime?: string | null;
  endDate?: string | null;
  endTime?: string | null;
  excludeId?: number | null;
}

export const bookingService = {
  list: (q: BookingListQuery) =>
    apiClient.get<Paged<Booking>>('/bookings', { params: cleanParams({ ...q }) }).then((r) => r.data),
  get: (id: number) => apiClient.get<BookingDetails>(`/bookings/${id}`).then((r) => r.data),
  create: (input: BookingInput) => apiClient.post<CommandResponse<Booking>>('/bookings', input).then((r) => r.data),
  update: (id: number, input: BookingInput) =>
    apiClient.put<CommandResponse<Booking>>(`/bookings/${id}`, input).then((r) => r.data),
  /** Cancels a booking; `refund` optionally records money paid back to the customer at the same time. */
  cancel: (id: number, reason: string | null, refund?: PaymentInput | null) =>
    apiClient.post<CommandResponse<Booking>>(`/bookings/${id}/cancel`, { reason, refund: refund ?? null }).then((r) => r.data),
  complete: (id: number) => apiClient.post<CommandResponse<Booking>>(`/bookings/${id}/complete`).then((r) => r.data),
  availability: (q: AvailabilityQuery, signal?: AbortSignal) =>
    apiClient
      .get<AvailabilityResult>('/bookings/availability', { params: cleanParams({ ...q }), signal })
      .then((r) => r.data),
};
