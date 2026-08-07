"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  acceptInviteAction,
  signUpFromInviteAction,
} from "@/app/invite/actions";
import { ButtonSpinner } from "@/components/ui/Spinner";

export function InviteSignupCard({
  token,
  email,
  teamName,
  roleName,
}: {
  token: string;
  email: string;
  teamName: string;
  roleName: string;
}) {
  const router = useRouter();
  const [fullName, setFullName] = React.useState("");
  const [phone, setPhone] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [confirm, setConfirm] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  const loginHref = `/login?next=${encodeURIComponent(`/invite/${token}`)}&email=${encodeURIComponent(email)}`;

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    const fd = new FormData();
    fd.set("token", token);
    fd.set("fullName", fullName);
    fd.set("phone", phone);
    fd.set("password", password);
    fd.set("confirm", confirm);
    const res = await signUpFromInviteAction(fd);
    setBusy(false);
    if (res?.error) setError(res.error);
  }

  return (
    <div className="w-full rounded-3xl border border-[var(--color-border-soft)] bg-white p-8 shadow-[0_4px_24px_rgba(15,17,21,0.06)]">
      <h1 className="text-center text-[20px] font-bold text-[var(--color-fg)]">
        הצטרפות ל{teamName}
      </h1>
      <p className="mt-2 text-center text-[13px] text-[var(--color-fg-muted)]">
        צור חשבון עם <span dir="ltr">{email}</span>
        {roleName ? ` · ${roleName}` : ""}
      </p>

      <form onSubmit={(e) => void onSubmit(e)} className="mt-6 space-y-4">
        <label className="block text-right">
          <span className="text-[12px] font-medium text-[var(--color-fg-muted)]">
            שם מלא
          </span>
          <input
            type="text"
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            className="mt-1 h-11 w-full rounded-xl border border-[var(--color-border)] px-4 text-[14px] outline-none focus:border-[var(--color-primary)]"
            autoComplete="name"
            required
          />
        </label>
        <label className="block text-right">
          <span className="text-[12px] font-medium text-[var(--color-fg-muted)]">
            מספר טלפון
          </span>
          <input
            type="tel"
            dir="ltr"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            className="mt-1 h-11 w-full rounded-xl border border-[var(--color-border)] px-4 text-right text-[14px] outline-none focus:border-[var(--color-primary)]"
            autoComplete="tel"
            required
          />
        </label>
        <label className="block text-right">
          <span className="text-[12px] font-medium text-[var(--color-fg-muted)]">
            סיסמא
          </span>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="mt-1 h-11 w-full rounded-xl border border-[var(--color-border)] px-4 text-[14px] outline-none focus:border-[var(--color-primary)]"
            autoComplete="new-password"
            required
            minLength={8}
          />
        </label>
        <label className="block text-right">
          <span className="text-[12px] font-medium text-[var(--color-fg-muted)]">
            אימות סיסמא
          </span>
          <input
            type="password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            className="mt-1 h-11 w-full rounded-xl border border-[var(--color-border)] px-4 text-[14px] outline-none focus:border-[var(--color-primary)]"
            autoComplete="new-password"
            required
            minLength={8}
          />
        </label>

        {error && (
          <p className="rounded-lg bg-[#FFE0E2] px-3 py-2 text-[12px] font-medium text-[var(--color-fg)]">
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={busy}
          className="relative mt-2 w-full rounded-full bg-[var(--color-primary)] px-6 py-3 text-[14px] font-semibold text-white disabled:opacity-70"
        >
          <span className={busy ? "invisible" : ""}>יצירת חשבון והמשך</span>
          <ButtonSpinner loading={busy} />
        </button>
      </form>

      <p className="mt-5 text-center text-[13px] text-[var(--color-fg-muted)]">
        כבר יש לך חשבון?{" "}
        <Link
          href={loginHref}
          className="font-semibold text-[var(--color-primary-strong)]"
        >
          התחברות
        </Link>
      </p>

      <button
        type="button"
        onClick={() => router.push("/")}
        className="mt-3 w-full text-[12px] text-[var(--color-fg-muted)] hover:underline"
      >
        חזרה לדף הבית
      </button>
    </div>
  );
}

export function InviteAcceptCard({
  token,
  teamName,
  email,
  roleName,
}: {
  token: string;
  teamName: string;
  email: string;
  roleName: string;
}) {
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function onAccept() {
    setError(null);
    setBusy(true);
    const res = await acceptInviteAction(token);
    if (res.error) {
      setError(res.error);
      setBusy(false);
      return;
    }
    window.location.href = "/dashboard";
  }

  return (
    <div className="w-full rounded-3xl border border-[var(--color-border-soft)] bg-white p-8 text-center shadow-[0_4px_24px_rgba(15,17,21,0.06)]">
      <h1 className="text-[20px] font-bold text-[var(--color-fg)]">הוזמנת לצוות</h1>
      <p className="mt-2 text-[15px] font-semibold">{teamName}</p>
      <p className="text-[13px] text-[var(--color-fg-muted)]">
        <span dir="ltr">{email}</span>
        {roleName ? ` · ${roleName}` : ""}
      </p>
      {error && (
        <p className="mt-4 rounded-lg bg-[#FFE0E2] px-3 py-2 text-[12px] font-medium">
          {error}
        </p>
      )}
      <button
        type="button"
        onClick={() => void onAccept()}
        disabled={busy}
        className="relative mt-6 w-full rounded-full bg-[var(--color-primary)] px-6 py-3 text-[14px] font-semibold text-white disabled:opacity-70"
      >
        <span className={busy ? "invisible" : ""}>הצטרפות לצוות</span>
        <ButtonSpinner loading={busy} />
      </button>
    </div>
  );
}
