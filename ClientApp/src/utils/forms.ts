import type { FieldValues, Path, UseFormSetError } from 'react-hook-form';
import type { ApiError } from './errors';

/**
 * Puts server validation messages onto the matching form fields (like asp-validation-for)
 * and returns the form-level messages (like asp-validation-summary="ModelOnly").
 */
export function applyServerErrors<T extends FieldValues>(
  error: ApiError,
  setError: UseFormSetError<T>,
  knownFields: readonly string[],
): string[] {
  const formErrors = [...error.formErrors];
  for (const [field, messages] of Object.entries(error.fieldErrors)) {
    if (knownFields.includes(field)) setError(field as Path<T>, { type: 'server', message: messages.join(' ') });
    else formErrors.push(...messages);
  }
  if (formErrors.length === 0 && Object.keys(error.fieldErrors).length === 0) formErrors.push(error.message);
  return formErrors;
}
