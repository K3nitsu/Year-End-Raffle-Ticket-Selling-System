import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useNavigate } from 'react-router-dom';
import { loginSchema, type LoginFormValues } from '../../lib/validation';
import { useAuth } from './AuthProvider';

export function LoginPage() {
  const { signIn, status, profile, notice } = useAuth();
  const navigate = useNavigate();
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginFormValues>({ resolver: zodResolver(loginSchema), defaultValues: { email: '', password: '' } });

  useEffect(() => {
    if (status === 'signed-in' && profile) navigate('/staff', { replace: true });
  }, [status, profile, navigate]);

  const onSubmit = async (values: LoginFormValues) => {
    setFormError(null);
    try {
      // The effect above redirects once the staff profile has loaded. Navigating
      // here raced the profile check and bounced back to this page.
      await signIn(values.email.trim(), values.password);
    } catch {
      setFormError('Sign in failed. Check your email and password.');
    }
  };

  return (
    <div className="container py-5" style={{ maxWidth: 460 }}>
      <div className="card-clean p-4">
        <h1 className="h4 fw-bold mb-1">Staff sign in</h1>
        <p className="small text-secondary mb-4">For authorized staff only. Buyers do not need an account.</p>

        {formError ? (
          <div className="alert alert-danger small py-2" role="alert">
            {formError}
          </div>
        ) : null}
        {notice ? (
          <div className="alert alert-warning small py-2" role="status">
            {notice}
          </div>
        ) : null}

        <form onSubmit={handleSubmit(onSubmit)} noValidate>
          <div className="mb-3">
            <label className="form-label small fw-semibold" htmlFor="email">
              Work email
            </label>
            <input
              id="email"
              type="email"
              autoComplete="username"
              className={`form-control ${errors.email ? 'is-invalid' : ''}`}
              {...register('email')}
            />
            {errors.email ? <div className="invalid-feedback d-block">{errors.email.message}</div> : null}
          </div>
          <div className="mb-4">
            <label className="form-label small fw-semibold" htmlFor="password">
              Password
            </label>
            <input
              id="password"
              type="password"
              autoComplete="current-password"
              className={`form-control ${errors.password ? 'is-invalid' : ''}`}
              {...register('password')}
            />
            {errors.password ? <div className="invalid-feedback d-block">{errors.password.message}</div> : null}
          </div>
          <button className="btn btn-primary w-100" type="submit" disabled={isSubmitting}>
            {isSubmitting ? 'Signing in\u2026' : 'Sign in'}
          </button>
        </form>

        <p className="small text-secondary mt-4 mb-0">
          Forgotten password? Ask the Super Admin to reset your staff account. Staff accounts are created by the Super
          Admin only.
        </p>
      </div>
    </div>
  );
}
