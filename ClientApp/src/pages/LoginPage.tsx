import { zodResolver } from '@hookform/resolvers/zod';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { Navigate, useNavigate } from 'react-router';
import { FieldError } from '../components/common/Feedback';
import { useAuth } from '../context/AuthContext';
import { useFlash } from '../context/FlashContext';
import { useQueryParams } from '../hooks/useQueryParams';
import { safeReturnUrl } from '../routes/RequireAuth';
import { applyServerErrors } from '../utils/forms';
import { isApiError } from '../utils/errors';
import { loginSchema, type LoginValues } from '../validations/schemas';
import { BrandLogo } from '../components/common/Brand';
import { BRAND } from '../config/brand';

export function LoginPage() {
  const { status, login } = useAuth();
  const { get } = useQueryParams();
  const navigate = useNavigate();
  const flash = useFlash();
  const [formErrors, setFormErrors] = useState<string[]>([]);
  const returnUrl = safeReturnUrl(get('returnUrl'));

  const { register, handleSubmit, setError, formState: { errors, isSubmitting } } = useForm<LoginValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: { userNameOrEmail: '', password: '', rememberMe: false },
  });

  useEffect(() => {
    document.title = `Admin Login - ${BRAND.name}`;
  }, []);

  if (status === 'authenticated') return <Navigate to={returnUrl} replace />;

  const onSubmit = async (values: LoginValues) => {
    setFormErrors([]);
    try {
      await login(values.userNameOrEmail, values.password, values.rememberMe);
      navigate(returnUrl, { replace: true });
    } catch (e) {
      if (isApiError(e)) setFormErrors(applyServerErrors(e, setError, ['userNameOrEmail', 'password']));
    }
  };

  const message = flash.message?.path === '/login' ? flash.message : null;

  return (
    <div className="login-page">
      <div className="login-card card border-0 shadow">
        <div className="card-body p-4 p-md-5">
          <div className="text-center mb-4">
            <BrandLogo height={150} className="login-brand mb-3" />
            <h1 className="h5 mb-1">{BRAND.name}</h1>
            <p className="text-muted mb-0">Admin Login</p>
          </div>

          {message && <div className={`alert alert-${message.type === 'success' ? 'success' : 'danger'} py-2`}>{message.text}</div>}

          <form onSubmit={handleSubmit(onSubmit)} noValidate>
            {formErrors.length > 0 && (
              <div className="alert alert-danger py-2" role="alert">
                <ul className="mb-0">
                  {formErrors.map((e, i) => <li key={i}>{e}</li>)}
                </ul>
              </div>
            )}

            <div className="mb-3">
              <label htmlFor="UserNameOrEmail" className="form-label">Username or Email</label>
              <div className="input-group">
                <span className="input-group-text"><i className="bi bi-person"></i></span>
                <input id="UserNameOrEmail" className={`form-control ${errors.userNameOrEmail ? 'is-invalid' : ''}`}
                  autoComplete="username" autoFocus placeholder="admin" {...register('userNameOrEmail')} />
              </div>
              <FieldError message={errors.userNameOrEmail?.message} />
            </div>

            <div className="mb-3">
              <label htmlFor="Password" className="form-label">Password</label>
              <div className="input-group">
                <span className="input-group-text"><i className="bi bi-lock"></i></span>
                <input id="Password" type="password" className={`form-control ${errors.password ? 'is-invalid' : ''}`}
                  autoComplete="current-password" {...register('password')} />
              </div>
              <FieldError message={errors.password?.message} />
            </div>

            <div className="form-check mb-4">
              <input id="RememberMe" type="checkbox" className="form-check-input" {...register('rememberMe')} />
              <label htmlFor="RememberMe" className="form-check-label">Remember me</label>
            </div>

            <button type="submit" className="btn btn-primary w-100 py-2" disabled={isSubmitting}>
              {isSubmitting ? <span className="spinner-border spinner-border-sm me-1"></span> : <i className="bi bi-box-arrow-in-right"></i>} Login
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
