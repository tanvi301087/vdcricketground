import { Link, useNavigate, useParams } from 'react-router';
import { ErrorPanel, Spinner } from '../../components/common/Feedback';
import { CustomerForm } from '../../components/customers/CustomerForm';
import { useFlash } from '../../context/FlashContext';
import { usePageTitle } from '../../context/PageTitleContext';
import { useApiQuery } from '../../hooks/useApiQuery';
import { useQueryParams } from '../../hooks/useQueryParams';
import { customerService } from '../../services/customerService';
import { dateTimeText } from '../../utils/format';
import { emptyCustomer } from '../../validations/schemas';

function SubmitButton({ busy, children }: { busy: boolean; children: React.ReactNode }) {
  return (
    <button type="submit" className="btn btn-primary" disabled={busy}>
      {busy ? <span className="spinner-border spinner-border-sm me-1"></span> : <i className="bi bi-check-lg"></i>} {children}
    </button>
  );
}

/** /customers/new[?returnTo=booking] */
export function CustomerCreatePage() {
  usePageTitle('Add Customer');
  const navigate = useNavigate();
  const flash = useFlash();
  const { get } = useQueryParams();
  const toBooking = get('returnTo') === 'booking';

  return (
    <div className="row justify-content-center">
      <div className="col-xl-8">
        <div className="card border-0 shadow-sm">
          <div className="card-header bg-white fw-semibold"><i className="bi bi-person-plus"></i> New Customer</div>
          <div className="card-body">
            <CustomerForm
              initialValues={emptyCustomer}
              onSubmit={async (input) => {
                const result = await customerService.create(input);
                // After adding a customer from the booking form, continue straight to the booking.
                const target = toBooking ? `/bookings/new?customerId=${result.data.id}` : '/customers';
                flash.success(result.message ?? 'Customer added.', target);
                navigate(target);
              }}
              footer={(busy) => (
                <div className="d-flex gap-2 mt-4">
                  <SubmitButton busy={busy}>{toBooking ? 'Save & Continue to Booking' : 'Save Customer'}</SubmitButton>
                  <Link to="/customers" className="btn btn-light">Cancel</Link>
                </div>
              )}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

/** /customers/:id/edit */
export function CustomerEditPage() {
  usePageTitle('Edit Customer');
  const id = Number(useParams().id);
  const navigate = useNavigate();
  const flash = useFlash();
  const { data, loading, error, reload } = useApiQuery(() => customerService.get(id), [id]);

  if (error) return <ErrorPanel error={error} onRetry={reload} />;
  if (loading || !data) return <Spinner />;
  const c = data.customer;

  return (
    <div className="row justify-content-center">
      <div className="col-xl-8">
        <div className="card border-0 shadow-sm">
          <div className="card-header bg-white fw-semibold"><i className="bi bi-pencil-square"></i> Edit Customer</div>
          <div className="card-body">
            <CustomerForm
              initialValues={{
                customerName: c.customerName,
                mobileNumber: c.mobileNumber,
                email: c.email ?? '',
                city: c.city ?? '',
                address: c.address ?? '',
              }}
              onSubmit={async (input) => {
                const result = await customerService.update(id, input);
                flash.success(result.message ?? 'Customer details updated successfully.', `/customers/${id}`);
                navigate(`/customers/${id}`);
              }}
              footer={(busy) => (
                <>
                  <div className="small text-muted mt-3">Created on {dateTimeText(c.createdDate)}</div>
                  <div className="d-flex gap-2 mt-4">
                    <SubmitButton busy={busy}>Save Changes</SubmitButton>
                    <Link to={`/customers/${id}`} className="btn btn-light">Cancel</Link>
                  </div>
                </>
              )}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
