import { zodResolver } from '@hookform/resolvers/zod';
import { useState, type ReactNode } from 'react';
import { useForm } from 'react-hook-form';
import type { CustomerInput } from '../../types/api';
import { isApiError } from '../../utils/errors';
import { applyServerErrors } from '../../utils/forms';
import { customerSchema, type CustomerValues } from '../../validations/schemas';
import { FieldError, FormErrorSummary } from '../common/Feedback';

const FIELDS = ['customerName', 'mobileNumber', 'email', 'city', 'address'] as const;

interface CustomerFormProps {
  initialValues: CustomerValues;
  onSubmit: (input: CustomerInput) => Promise<void>;
  /** Buttons and any extra content shown below the fields. */
  footer: (isSubmitting: boolean) => ReactNode;
}

/** The customer fields (same layout as Customers/_Form.cshtml) with client + server validation. */
export function CustomerForm({ initialValues, onSubmit, footer }: CustomerFormProps) {
  const [formErrors, setFormErrors] = useState<string[]>([]);
  const { register, handleSubmit, setError, formState: { errors, isSubmitting } } = useForm<CustomerValues>({
    resolver: zodResolver(customerSchema),
    defaultValues: initialValues,
  });

  const submit = async (v: CustomerValues) => {
    setFormErrors([]);
    try {
      await onSubmit({
        customerName: v.customerName,
        mobileNumber: v.mobileNumber,
        email: v.email || null,
        address: v.address || null,
        city: v.city || null,
      });
    } catch (e) {
      if (isApiError(e)) setFormErrors(applyServerErrors(e, setError, FIELDS));
    }
  };

  const cls = (name: keyof CustomerValues) => `form-control ${errors[name] ? 'is-invalid' : ''}`;

  return (
    <form onSubmit={handleSubmit(submit)} noValidate>
      <FormErrorSummary errors={formErrors} />
      <div className="row g-3">
        <div className="col-md-6">
          <label htmlFor="CustomerName" className="form-label required">Customer Name</label>
          <input id="CustomerName" className={cls('customerName')} placeholder="e.g. Ramesh Patel" autoFocus maxLength={100} {...register('customerName')} />
          <FieldError message={errors.customerName?.message} />
        </div>
        <div className="col-md-6">
          <label htmlFor="MobileNumber" className="form-label required">Mobile Number</label>
          <input id="MobileNumber" className={cls('mobileNumber')} placeholder="e.g. 9876543210" inputMode="tel" maxLength={15} {...register('mobileNumber')} />
          <FieldError message={errors.mobileNumber?.message} />
        </div>
        <div className="col-md-6">
          <label htmlFor="Email" className="form-label">Email Address</label>
          <input id="Email" type="email" className={cls('email')} placeholder="optional" maxLength={100} {...register('email')} />
          <FieldError message={errors.email?.message} />
        </div>
        <div className="col-md-6">
          <label htmlFor="City" className="form-label">City</label>
          <input id="City" className={cls('city')} placeholder="optional" maxLength={50} {...register('city')} />
          <FieldError message={errors.city?.message} />
        </div>
        <div className="col-12">
          <label htmlFor="Address" className="form-label">Address</label>
          <textarea id="Address" className={cls('address')} rows={2} placeholder="optional" maxLength={250} {...register('address')}></textarea>
          <FieldError message={errors.address?.message} />
        </div>
      </div>
      {footer(isSubmitting)}
    </form>
  );
}
