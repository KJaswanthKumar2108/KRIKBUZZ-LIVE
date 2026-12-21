import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Link, useNavigate } from 'react-router-dom';
import { Loader2, LogIn, UserPlus } from 'lucide-react';
import {
  LoginRequestSchema,
  SignupRequestSchema,
  type AuthResponse,
  type LoginRequest,
  type SignupRequest,
} from '@krikbuzz/shared';
import { ApiError, apiFetch } from '../lib/api';
import { useAuthStore } from '../stores/authStore';
import { Panel } from '../components/ui';

const inputCls =
  'mt-1.5 w-full rounded-xl border border-edge bg-pitch px-3.5 py-2.5 text-sm text-ink-primary placeholder:text-ink-secondary/60 outline-none transition focus:border-boundary';

export function LoginPage() {
  const navigate = useNavigate();
  const setAuth = useAuthStore((s) => s.setAuth);
  const [serverError, setServerError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginRequest>({
    resolver: zodResolver(LoginRequestSchema),
  });

  const onSubmit = async (data: LoginRequest) => {
    setServerError(null);
    try {
      const res = await apiFetch<AuthResponse>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify(data),
      });
      setAuth(res.token, res.user);
      navigate('/match/demo');
    } catch (err) {
      setServerError(err instanceof ApiError ? err.message : 'Unable to sign in');
    }
  };

  return (
    <div className="mx-auto max-w-md py-8">
      <Panel className="p-6 shadow-2xl shadow-black/40">
        <div className="flex items-center gap-2.5 text-boundary">
          <LogIn className="h-5 w-5" aria-hidden="true" />
          <h1 className="font-display text-xl font-bold text-ink-primary">
            Sign in to Krikbuzz Live
          </h1>
        </div>
        <p className="mt-1 text-xs text-ink-secondary">
          Join live over predictions, fan chat, and tournament leaderboards.
        </p>

        {serverError && (
          <div
            role="alert"
            className="mt-4 rounded-xl border border-coral/35 bg-coral/12 px-3.5 py-2.5 text-xs font-medium text-coral"
          >
            {serverError}
          </div>
        )}

        <form onSubmit={handleSubmit(onSubmit)} className="mt-5 space-y-4">
          <div>
            <label htmlFor="login-email" className="block text-xs font-semibold text-ink-secondary">
              Email
            </label>
            <input
              id="login-email"
              type="email"
              {...register('email')}
              placeholder="fan@example.com"
              className={inputCls}
            />
            {errors.email && <p className="mt-1 text-xs text-coral">{errors.email.message}</p>}
          </div>

          <div>
            <label htmlFor="login-password" className="block text-xs font-semibold text-ink-secondary">
              Password
            </label>
            <input
              id="login-password"
              type="password"
              {...register('password')}
              placeholder="••••••••"
              className={inputCls}
            />
            {errors.password && (
              <p className="mt-1 text-xs text-coral">{errors.password.message}</p>
            )}
          </div>

          <button
            type="submit"
            disabled={isSubmitting}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-boundary px-4 py-2.5 text-sm font-bold text-ink-onLime transition hover:brightness-105 disabled:opacity-60"
          >
            {isSubmitting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            <span>Sign In</span>
          </button>
        </form>

        <p className="mt-5 text-center text-xs text-ink-secondary">
          New fan?{' '}
          <Link to="/signup" className="font-semibold text-boundary hover:underline">
            Create an account
          </Link>
        </p>
      </Panel>
    </div>
  );
}

export function SignupPage() {
  const navigate = useNavigate();
  const setAuth = useAuthStore((s) => s.setAuth);
  const [serverError, setServerError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<SignupRequest>({
    resolver: zodResolver(SignupRequestSchema),
  });

  const onSubmit = async (data: SignupRequest) => {
    setServerError(null);
    try {
      const res = await apiFetch<AuthResponse>('/api/auth/signup', {
        method: 'POST',
        body: JSON.stringify(data),
      });
      setAuth(res.token, res.user);
      navigate('/match/demo');
    } catch (err) {
      setServerError(err instanceof ApiError ? err.message : 'Unable to create account');
    }
  };

  return (
    <div className="mx-auto max-w-md py-8">
      <Panel className="p-6 shadow-2xl shadow-black/40">
        <div className="flex items-center gap-2.5 text-boundary">
          <UserPlus className="h-5 w-5" aria-hidden="true" />
          <h1 className="font-display text-xl font-bold text-ink-primary">Create Fan Account</h1>
        </div>
        <p className="mt-1 text-xs text-ink-secondary">
          Compete on the live over-prediction leaderboard and join match-day chat.
        </p>

        {serverError && (
          <div
            role="alert"
            className="mt-4 rounded-xl border border-coral/35 bg-coral/12 px-3.5 py-2.5 text-xs font-medium text-coral"
          >
            {serverError}
          </div>
        )}

        <form onSubmit={handleSubmit(onSubmit)} className="mt-5 space-y-4">
          <div>
            <label htmlFor="signup-name" className="block text-xs font-semibold text-ink-secondary">
              Display Name
            </label>
            <input
              id="signup-name"
              type="text"
              {...register('name')}
              placeholder="Cricket Fan"
              className={inputCls}
            />
            {errors.name && <p className="mt-1 text-xs text-coral">{errors.name.message}</p>}
          </div>

          <div>
            <label htmlFor="signup-email" className="block text-xs font-semibold text-ink-secondary">
              Email
            </label>
            <input
              id="signup-email"
              type="email"
              {...register('email')}
              placeholder="fan@example.com"
              className={inputCls}
            />
            {errors.email && <p className="mt-1 text-xs text-coral">{errors.email.message}</p>}
          </div>

          <div>
            <label htmlFor="signup-password" className="block text-xs font-semibold text-ink-secondary">
              Password
            </label>
            <input
              id="signup-password"
              type="password"
              {...register('password')}
              placeholder="At least 8 characters"
              className={inputCls}
            />
            {errors.password && (
              <p className="mt-1 text-xs text-coral">{errors.password.message}</p>
            )}
          </div>

          <button
            type="submit"
            disabled={isSubmitting}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-boundary px-4 py-2.5 text-sm font-bold text-ink-onLime transition hover:brightness-105 disabled:opacity-60"
          >
            {isSubmitting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            <span>Create Account</span>
          </button>
        </form>

        <p className="mt-5 text-center text-xs text-ink-secondary">
          Already have an account?{' '}
          <Link to="/login" className="font-semibold text-boundary hover:underline">
            Sign in
          </Link>
        </p>
      </Panel>
    </div>
  );
}
