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
      <div className="rounded-2xl border border-slate-800 bg-[#0E1525] p-6 shadow-xl">
        <div className="flex items-center gap-2 text-lime-400">
          <LogIn className="h-5 w-5" />
          <h1 className="font-display text-xl font-bold text-white">Sign in to Krikbuzz Live</h1>
        </div>
        <p className="mt-1 text-xs text-slate-400">
          Join live over predictions, fan chat, and leaderboards.
        </p>

        {serverError && (
          <div className="mt-4 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
            {serverError}
          </div>
        )}

        <form onSubmit={handleSubmit(onSubmit)} className="mt-5 space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-300">Email</label>
            <input
              type="email"
              {...register('email')}
              placeholder="fan@example.com"
              className="mt-1 w-full rounded-xl border border-slate-700 bg-[#070B14] px-3 py-2.5 text-sm text-white outline-none focus:border-lime-400"
            />
            {errors.email && <p className="mt-1 text-xs text-rose-400">{errors.email.message}</p>}
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300">Password</label>
            <input
              type="password"
              {...register('password')}
              placeholder="••••••••"
              className="mt-1 w-full rounded-xl border border-slate-700 bg-[#070B14] px-3 py-2.5 text-sm text-white outline-none focus:border-lime-400"
            />
            {errors.password && (
              <p className="mt-1 text-xs text-rose-400">{errors.password.message}</p>
            )}
          </div>

          <button
            type="submit"
            disabled={isSubmitting}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-lime-400 px-4 py-2.5 text-sm font-bold text-slate-950 hover:bg-lime-300 disabled:opacity-60"
          >
            {isSubmitting && <Loader2 className="h-4 w-4 animate-spin" />}
            Sign In
          </button>
        </form>

        <p className="mt-4 text-center text-xs text-slate-400">
          New fan?{' '}
          <Link to="/signup" className="font-semibold text-lime-400 hover:underline">
            Create an account
          </Link>
        </p>
      </div>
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
      <div className="rounded-2xl border border-slate-800 bg-[#0E1525] p-6 shadow-xl">
        <div className="flex items-center gap-2 text-lime-400">
          <UserPlus className="h-5 w-5" />
          <h1 className="font-display text-xl font-bold text-white">Create Fan Account</h1>
        </div>
        <p className="mt-1 text-xs text-slate-400">
          Compete on the live over-prediction leaderboard and join fan chat.
        </p>

        {serverError && (
          <div className="mt-4 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
            {serverError}
          </div>
        )}

        <form onSubmit={handleSubmit(onSubmit)} className="mt-5 space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-300">Display Name</label>
            <input
              type="text"
              {...register('name')}
              placeholder="Cricket Fan"
              className="mt-1 w-full rounded-xl border border-slate-700 bg-[#070B14] px-3 py-2.5 text-sm text-white outline-none focus:border-lime-400"
            />
            {errors.name && <p className="mt-1 text-xs text-rose-400">{errors.name.message}</p>}
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300">Email</label>
            <input
              type="email"
              {...register('email')}
              placeholder="fan@example.com"
              className="mt-1 w-full rounded-xl border border-slate-700 bg-[#070B14] px-3 py-2.5 text-sm text-white outline-none focus:border-lime-400"
            />
            {errors.email && <p className="mt-1 text-xs text-rose-400">{errors.email.message}</p>}
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300">Password</label>
            <input
              type="password"
              {...register('password')}
              placeholder="At least 8 characters"
              className="mt-1 w-full rounded-xl border border-slate-700 bg-[#070B14] px-3 py-2.5 text-sm text-white outline-none focus:border-lime-400"
            />
            {errors.password && (
              <p className="mt-1 text-xs text-rose-400">{errors.password.message}</p>
            )}
          </div>

          <button
            type="submit"
            disabled={isSubmitting}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-lime-400 px-4 py-2.5 text-sm font-bold text-slate-950 hover:bg-lime-300 disabled:opacity-60"
          >
            {isSubmitting && <Loader2 className="h-4 w-4 animate-spin" />}
            Create Account
          </button>
        </form>

        <p className="mt-4 text-center text-xs text-slate-400">
          Already have an account?{' '}
          <Link to="/login" className="font-semibold text-lime-400 hover:underline">
            Sign in
          </Link>
        </p>
      </div>
    </div>
  );
}
