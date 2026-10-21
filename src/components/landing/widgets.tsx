"use client";

import * as React from "react";
import Link from "next/link";
import Image from "next/image";
import {
  ChevronDownIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  XIcon,
} from "@/components/icons";
import { Logo, SoftCta } from "./primitives";
import { Stagger } from "./Stagger";
import {
  NAV_LINKS,
  TESTIMONIALS,
  PLANS,
  PLAN_SEAT_NOTE,
  PLAN_FAIR_USE_NOTE,
  FAQ,
} from "./data";

/* ============================ Navbar ============================ */

export function LandingNav() {
  const [open, setOpen] = React.useState(false);
  const [scrolled, setScrolled] = React.useState(false);

  React.useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // while the mobile drawer is open: freeze the page behind it and let Esc close
  React.useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <header
      // Spec 8 §22 — clears the status bar when iOS reports a top inset.
      className={`sticky top-0 z-50 pt-[env(safe-area-inset-top)] transition-colors ${
        scrolled
          ? "border-b border-[var(--color-border-soft)] bg-white/80 backdrop-blur-md"
          : "bg-transparent"
      }`}
    >
      {/* Dev Corrections (10) §5 — below lg the bar is a three-column grid:
          logo, the trial CTA in the middle, the menu toggle. Hidden children
          take no grid cell, so the same markup is a plain flex row on lg. */}
      <div className="mx-auto grid h-[72px] w-full max-w-[1600px] grid-cols-[1fr_auto_1fr] items-center gap-2 px-4 min-[380px]:px-5 sm:px-10 lg:flex lg:justify-between lg:gap-4">
        <Link href="/" aria-label="Label" className="shrink-0 justify-self-start">
          {/* A size step down on phones buys the CTA its room. */}
          <Logo size={26} className="lg:hidden" />
          <Logo className="hidden lg:block" />
        </Link>

        <nav className="hidden items-center gap-8 lg:flex">
          {NAV_LINKS.map((l) => (
            <a
              key={l.label}
              href={l.href}
              className="text-[15px] text-[var(--color-fg-muted)] transition-colors hover:text-[var(--color-fg)]"
            >
              {l.label}
            </a>
          ))}
        </nav>

        <div className="hidden items-center gap-3 lg:flex">
          <Link
            href="/login"
            className="text-[15px] font-medium text-[var(--color-fg)] transition-opacity hover:opacity-70"
          >
            כניסה למערכת
          </Link>
          {/* §4/§6 — marketing CTAs never name the number of trial days. */}
          <Link
            href="/onboarding/profile"
            className="inline-flex h-11 items-center gap-2 rounded-[23px] border-[0.5px] border-black bg-white px-6 text-[14px] font-medium text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
          >
            נסו עכשיו בחינם
            <ArrowLeftIcon size={16} />
          </Link>
        </div>

        {/* §5 — on mobile the trial CTA lives in the bar itself, not behind
            the menu, dressed as the hero's lavender button at header scale. */}
        <SoftCta
          href="/onboarding/profile"
          compact
          className="justify-self-center lg:hidden"
        >
          נסו עכשיו בחינם
        </SoftCta>

        {/* Mobile toggle */}
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-label="תפריט"
          aria-expanded={open}
          className="grid h-11 w-11 place-items-center justify-self-end rounded-xl border border-[var(--color-border)] bg-white lg:hidden"
        >
          <span className="relative block h-3.5 w-5">
            <span
              className={`absolute inset-x-0 top-0 h-0.5 rounded bg-[var(--color-fg)] transition-transform ${
                open ? "top-1.5 rotate-45" : ""
              }`}
            />
            <span
              className={`absolute inset-x-0 top-1.5 h-0.5 rounded bg-[var(--color-fg)] transition-opacity ${
                open ? "opacity-0" : ""
              }`}
            />
            <span
              className={`absolute inset-x-0 top-3 h-0.5 rounded bg-[var(--color-fg)] transition-transform ${
                open ? "top-1.5 -rotate-45" : ""
              }`}
            />
          </span>
        </button>
      </div>

      {/* Mobile menu — full overlay drawer so it sits above the page rather
          than pushing the sticky header around */}
      {open && (
        <div className="fixed inset-0 z-[60] lg:hidden">
          <button
            type="button"
            aria-label="סגירת תפריט"
            onClick={() => setOpen(false)}
            className="dialog-anim-backdrop absolute inset-0 cursor-default bg-[rgba(14,16,21,0.45)]"
          />

          {/* Spec 8 §22 — safe-area floors on the edges the panel touches, and
              it scrolls within the viewport: in landscape (~390px tall) the
              CTAs sat below the fold, unreachable with the page scroll-locked. */}
          <div className="menu-anim-panel absolute inset-x-0 top-0 max-h-dvh overflow-y-auto rounded-b-[28px] bg-white pb-7 pl-[max(1.5rem,env(safe-area-inset-left))] pr-[max(1.5rem,env(safe-area-inset-right))] pt-[max(1.25rem,calc(env(safe-area-inset-top)+0.5rem))] shadow-[0_28px_70px_-30px_rgba(20,20,40,0.5)]">
            <div className="flex items-center justify-between">
              <Logo size={28} />
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="סגירה"
                className="grid h-11 w-11 place-items-center rounded-full border border-[var(--color-border)] bg-white text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
              >
                <XIcon size={18} />
              </button>
            </div>

            <nav className="mt-6 flex flex-col">
              {NAV_LINKS.map((l, i) => (
                <a
                  key={l.label}
                  href={l.href}
                  onClick={() => setOpen(false)}
                  className="menu-anim-item flex items-center justify-between border-b border-[var(--color-border-soft)] py-4 text-[17px] font-medium text-[var(--color-fg)] transition-colors hover:text-[var(--color-primary)]"
                  style={{ animationDelay: `${60 + i * 45}ms` }}
                >
                  <span>{l.label}</span>
                  <ArrowLeftIcon size={16} />
                </a>
              ))}
            </nav>

            {/* §5 — the trial CTA moved out of the menu into the bar; the
                sign-in link is all that is left here. */}
            <div className="mt-7 flex flex-col gap-3">
              <Link
                href="/login"
                onClick={() => setOpen(false)}
                className="inline-flex h-[52px] items-center justify-center rounded-[23px] border-[0.5px] border-black bg-white text-[15px] font-medium text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
              >
                כניסה למערכת
              </Link>
            </div>
          </div>
        </div>
      )}
    </header>
  );
}

/* ========================= Testimonials ========================= */

// Fully opaque between the arrows, fading to fully transparent just outside
// them. `50% ∓ 600px` lines up with the arrows' centred 1240px band.
const TRACK_MASK =
  "linear-gradient(to right, transparent calc(50% - 740px), black calc(50% - 600px), black calc(50% + 600px), transparent calc(50% + 740px))";

export function TestimonialsCarousel() {
  const trackRef = React.useRef<HTMLDivElement>(null);
  const wrapRef = React.useRef<HTMLDivElement>(null);
  // timestamp until which the auto-drift stays out of the way
  const pauseUntilRef = React.useRef(0);
  const setWidthRef = React.useRef(0);
  // three copies so the track can wrap around seamlessly in either direction
  const items = React.useMemo(
    () => [...TESTIMONIALS, ...TESTIMONIALS, ...TESTIMONIALS],
    [],
  );

  // Exact width of one copy = distance between card 0 and card N. Deriving it
  // from scrollWidth/3 would be off, because the track's inline padding is
  // counted once but the inter-copy gaps aren't — that error compounds on
  // every wrap and makes the loop drift.
  const measure = React.useCallback(() => {
    const el = trackRef.current;
    if (!el) return 0;
    const cards = el.querySelectorAll<HTMLElement>("[data-card]");
    const first = cards[0];
    const nth = cards[TESTIMONIALS.length];
    if (!first || !nth) return 0;
    return Math.abs(nth.offsetLeft - first.offsetLeft);
  }, []);

  // start in the middle copy so there's content to scroll to on both sides
  React.useEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    const place = () => {
      const set = measure();
      if (!set) return;
      setWidthRef.current = set;
      const rtl = getComputedStyle(el).direction === "rtl";
      el.scrollLeft = rtl ? -set : set;
    };
    // wait a frame so card widths are laid out before measuring
    const raf = requestAnimationFrame(place);
    window.addEventListener("resize", place);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", place);
    };
  }, [measure]);

  // when a copy boundary is crossed, jump one copy back — the content is
  // identical, so the loop is invisible. Assigning scrollLeft is instant here
  // because the track deliberately has no `scroll-behavior: smooth`.
  const onScroll = () => {
    const el = trackRef.current;
    if (!el) return;
    const set = setWidthRef.current || measure();
    if (!set) return;
    setWidthRef.current = set;
    const sign = el.scrollLeft < 0 ? -1 : 1;
    const pos = Math.abs(el.scrollLeft);
    if (pos < set * 0.5) el.scrollLeft = sign * (pos + set);
    else if (pos > set * 1.5) el.scrollLeft = sign * (pos - set);
  };

  /* Continuous drift, so the carousel is never sitting still. The wrap logic in
   * onScroll already handles crossing a copy boundary, so this only has to nudge
   * scrollLeft every frame.
   *
   * Sub-pixel deltas are accumulated and applied as whole pixels: at this speed
   * a frame is ~0.5px, and browsers that round scrollLeft would swallow that
   * every time and never move. Pauses on hover and while dragging so it can't
   * fight the user, and stays off entirely for reduced-motion. */
  React.useEffect(() => {
    const el = trackRef.current;
    const wrap = wrapRef.current;
    if (!el || !wrap) return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;

    const PX_PER_SEC = 26;
    // drifts so cards travel in the page's reading direction: in RTL the next
    // card comes in from the left and the track advances towards positive
    // scrollLeft (RTL scrollLeft runs negative, so this is the "forward" sign)
    const dir = getComputedStyle(el).direction === "rtl" ? 1 : -1;
    let raf = 0;
    let last = 0;
    let carry = 0;
    let held = 0;

    const frame = (now: number) => {
      // `last` still advances while paused, so resuming can't produce a jump
      if (last && !held && now >= pauseUntilRef.current) {
        carry += ((now - last) / 1000) * PX_PER_SEC * dir;
        const whole = Math.trunc(carry);
        if (whole) {
          el.scrollLeft += whole;
          carry -= whole;
        }
      } else {
        carry = 0;
      }
      last = now;
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);

    // Listen on the wrapper, not the track: the arrows are absolutely
    // positioned siblings of the track, so hovering one would otherwise leave
    // the drift running underneath the pointer.
    const hold = () => { held += 1; };
    const release = () => { held = Math.max(0, held - 1); };
    wrap.addEventListener("pointerenter", hold);
    wrap.addEventListener("pointerleave", release);
    wrap.addEventListener("pointerdown", hold);
    window.addEventListener("pointerup", release);
    return () => {
      cancelAnimationFrame(raf);
      wrap.removeEventListener("pointerenter", hold);
      wrap.removeEventListener("pointerleave", release);
      wrap.removeEventListener("pointerdown", hold);
      window.removeEventListener("pointerup", release);
    };
  }, []);

  const scrollByCard = (dir: 1 | -1) => {
    const el = trackRef.current;
    if (!el) return;
    const card = el.querySelector<HTMLElement>("[data-card]");
    const amount = card ? card.offsetWidth + 24 : 360;
    /* Hold the drift off until the smooth scroll has landed. Writing
     * `scrollLeft` cancels an in-flight smooth scroll, so without this the very
     * next animation frame aborted the arrow's scroll and the carousel barely
     * moved — which is what made the buttons feel broken. */
    pauseUntilRef.current = performance.now() + 900;
    // RTL: positive scrollLeft moves content; scrollBy respects direction.
    el.scrollBy({ left: dir * amount, behavior: "smooth" });
  };

  return (
    <div ref={wrapRef} className="relative">
      <div
        ref={trackRef}
        onScroll={onScroll}
        className="flex gap-6 overflow-x-auto py-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        style={{
          // centre the active card, and fade the track out at both edges
          paddingInline: "max(16px, calc(50% - 262px))",
          maskImage: TRACK_MASK,
          WebkitMaskImage: TRACK_MASK,
        }}
      >
        {items.map((t, i) => (
          <article
            key={i}
            data-card
            className="flex min-h-[345px] w-[86%] shrink-0 snap-center flex-col items-start gap-[19px] rounded-[20px] bg-white px-7 pb-8 pt-9 sm:px-14 sm:pb-10 sm:pt-[52px] text-right shadow-[0px_1px_2px_rgba(0,0,0,0.1),0px_4px_20px_rgba(0,0,0,0.05)] sm:w-[524px]"
          >
            <p className="min-h-[120px] w-full text-[18px] font-light leading-[1.35] text-[#1C1934]">
              {t.quote}
            </p>
            <div className="w-full text-right">
              <span className="inline-flex gap-[3px]" style={{ color: "#FFB99B" }}>
                {Array.from({ length: 5 }).map((_, s) => (
                  <Star key={s} />
                ))}
              </span>
            </div>
            <div className="mt-auto w-full text-right">
              <span className="inline-flex items-center gap-4">
                <span className="relative h-16 w-16 shrink-0 overflow-hidden rounded-full bg-[#F5F5F5]">
                  <Image src={t.img} alt={t.name} fill sizes="64px" className="object-cover" />
                </span>
                <span className="text-right">
                  <span className="block text-[16px] font-semibold text-[#1C1934]">
                    {t.name}
                  </span>
                  <span className="block text-[14px] text-[var(--color-fg-subtle)]">
                    {t.role}
                  </span>
                </span>
              </span>
            </div>
          </article>
        ))}
      </div>

      {/* side navigation arrows — kept within a centred band on wide screens */}
      <div className="pointer-events-none absolute inset-0 mx-auto max-w-[1240px]">
        <button
          type="button"
          onClick={() => scrollByCard(-1)}
          aria-label="הבא"
          className="pointer-events-auto absolute left-2 top-1/2 z-20 grid h-12 w-12 -translate-y-1/2 sm:h-[70px] sm:w-[70px] place-items-center rounded-full bg-white text-[#1C1934] shadow-[0px_1.15px_2.3px_rgba(0,0,0,0.1),0px_4.6px_23px_rgba(0,0,0,0.05)] transition-colors hover:bg-[var(--color-bg-soft)]"
        >
          <ArrowLeftIcon size={19} />
        </button>
        <button
          type="button"
          onClick={() => scrollByCard(1)}
          aria-label="הקודם"
          className="pointer-events-auto absolute right-2 top-1/2 z-20 grid h-12 w-12 -translate-y-1/2 sm:h-[70px] sm:w-[70px] place-items-center rounded-full bg-white text-[#1C1934] shadow-[0px_1.15px_2.3px_rgba(0,0,0,0.1),0px_4.6px_23px_rgba(0,0,0,0.05)] transition-colors hover:bg-[var(--color-bg-soft)]"
        >
          <ArrowRightIcon size={19} />
        </button>
      </div>
    </div>
  );
}

function Star() {
  return (
    <svg width={18} height={18} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 2.5l2.9 5.9 6.5.95-4.7 4.58 1.1 6.47L12 17.9 6.1 20.9l1.1-6.47-4.7-4.58 6.5-.95L12 2.5z" />
    </svg>
  );
}

/* =========================== Pricing =========================== */

export function PricingCards() {
  const [yearly, setYearly] = React.useState(false);

  return (
    <div>
      {/* header — heading (right) + billing toggle (left) */}
      <div className="mb-14 flex flex-col items-center justify-between gap-6 sm:flex-row">
        <h2 className="text-center text-[27px] font-semibold leading-tight tracking-tight text-[var(--color-fg)] sm:text-right sm:text-[36px]">
          יש לנו מסלול שמתאים לך!
        </h2>
        <div className="inline-flex shrink-0 items-center rounded-full border border-[var(--color-border)] bg-white p-1 text-[14px]">
          <button
            type="button"
            onClick={() => setYearly(false)}
            className={`rounded-full px-5 py-2 font-medium transition-colors ${
              !yearly ? "bg-[var(--color-primary)] text-white" : "text-[var(--color-fg-muted)]"
            }`}
          >
            חודשי
          </button>
          <button
            type="button"
            onClick={() => setYearly(true)}
            className={`rounded-full px-5 py-2 font-medium transition-colors ${
              yearly ? "bg-[var(--color-primary)] text-white" : "text-[var(--color-fg-muted)]"
            }`}
          >
            שנתי (חיסכון של 40%)
          </button>
        </div>
      </div>

      <Stagger variant="scale" step={110} className="grid items-stretch gap-4 lg:grid-cols-3">
        {PLANS.map((plan) => {
          const price = yearly ? plan.monthly * 0.6 : plan.monthly;
          const priceLabel = price.toFixed(2).replace(/\.00$/, "");
          return (
            <div
              key={plan.name}
              className={`hover-lift flex flex-col rounded-[24px] p-6 ${
                plan.featured
                  ? "border-[8px] border-[rgba(52,82,255,0.2)] bg-white shadow-[0_30px_70px_-40px_rgba(139,155,255,0.9)] lg:p-7"
                  : "border border-[rgba(36,36,36,0.1)] bg-[#f6f6fb]"
              }`}
            >
              {/* price header (nested card on the featured plan) */}
              <div
                className={plan.featured ? "p-5 text-right" : "text-right"}
                style={
                  plan.featured
                    ? {
                        background:
                          "linear-gradient(180deg, #F3F5FF 0%, rgba(243, 245, 249, 0) 100%)",
                        border: "1px solid rgba(139, 155, 255, 0.12)",
                        borderRadius: "17px",
                      }
                    : undefined
                }
              >
                <h3 className="text-center text-[18px] font-semibold text-[var(--color-fg)]">
                  {plan.name}
                </h3>
                <div className="mt-3 flex items-baseline justify-start gap-1.5">
                  <span
                    className="text-[42px] leading-none tracking-tight text-[var(--color-fg)] sm:text-[46px]"
                    style={{ fontWeight: 700 }}
                  >
                    {priceLabel}
                  </span>
                  <span className="text-[26px] font-bold text-[var(--color-fg)]">
                    ₪
                  </span>
                  <span className="text-[13px] text-[var(--color-fg-subtle)]">
                    / חודשי
                  </span>
                </div>
                <p className="mt-2 text-[13px] leading-relaxed text-[var(--color-fg-muted)] lg:whitespace-nowrap">
                  {plan.tagline}
                </p>
              </div>

              <ul
                className={`mb-8 flex flex-col gap-3.5 ${
                  plan.featured
                    ? "mt-6"
                    : "mt-6 border-t border-[rgba(36,36,36,0.1)] pt-6"
                }`}
              >
                {plan.features.map((f) => (
                  <li key={f.text} className="flex items-center gap-2.5 text-[14px]">
                    {f.included ? (
                      <Image
                        src="/landing/pricing/check.svg"
                        alt=""
                        aria-hidden
                        width={20}
                        height={20}
                        className="h-5 w-5 shrink-0"
                      />
                    ) : (
                      <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-[var(--color-border-soft)] text-[var(--color-fg-subtle)]">
                        <XIcon size={12} />
                      </span>
                    )}
                    <span className={f.included ? "text-[var(--color-fg)]" : "text-[var(--color-fg-subtle)]"}>
                      {f.text}
                    </span>
                  </li>
                ))}
              </ul>

              <Link
                href="/onboarding/profile"
                className={`mt-auto inline-flex h-[52px] w-full items-center justify-center gap-2 rounded-full pt-0 text-[15px] font-medium transition-colors ${
                  plan.featured
                    ? "border border-black bg-[var(--color-primary)] text-white hover:opacity-90"
                    : "border border-[var(--color-border)] bg-white text-[var(--color-fg)] hover:bg-white/60"
                }`}
              >
                {plan.cta}
                {plan.featured && <ArrowLeftIcon size={16} />}
              </Link>
            </div>
          );
        })}
      </Stagger>

      {/* QA 31/08 §2 — the two qualifiers the in-app cards carry travel with
          the packages. The seat line is part of the advertised price (§11) and
          the fair-use note is what the "ללא הגבלה*" asterisks refer to (§6);
          showing the tiers without them would make the landing page a
          different offer from the one the app actually sells. */}
      <div className="mt-8 flex flex-col items-center gap-1.5 text-center">
        <p className="text-[13px] font-medium text-[var(--color-fg-muted)]">
          {PLAN_SEAT_NOTE}
        </p>
        <p className="max-w-[640px] text-[12px] leading-relaxed text-[var(--color-fg-subtle)]">
          {PLAN_FAIR_USE_NOTE}
        </p>
      </div>
    </div>
  );
}

/* ============================= FAQ ============================= */

export function FaqAccordion() {
  const [open, setOpen] = React.useState<number | null>(0);

  return (
    <Stagger variant="up" step={80} className="mx-auto flex max-w-[860px] flex-col gap-4">
      {FAQ.map((item, i) => {
        const isOpen = open === i;
        return (
          <div
            key={i}
            className="overflow-hidden rounded-[20px] border border-[var(--color-border-soft)] bg-white transition-shadow hover:shadow-[0_10px_30px_-18px_rgba(20,20,40,0.35)]"
          >
            <button
              type="button"
              onClick={() => setOpen(isOpen ? null : i)}
              aria-expanded={isOpen}
              className="flex w-full items-center gap-4 px-6 py-5 text-right"
            >
              <span className="flex-1 text-[17px] font-semibold text-[var(--color-fg)]">
                {item.q}
              </span>
              <span
                className={`grid h-8 w-8 shrink-0 place-items-center rounded-full transition-colors ${
                  isOpen
                    ? "bg-[var(--color-primary)] text-white"
                    : "bg-[var(--color-primary-bg)] text-[var(--color-primary)]"
                }`}
              >
                <ChevronDownIcon
                  size={18}
                  className={`transition-transform ${isOpen ? "rotate-180" : ""}`}
                />
              </span>
            </button>
            <div
              className={`grid transition-all duration-300 ${
                isOpen ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"
              }`}
            >
              <div className="overflow-hidden">
                <div className="mx-6 border-t border-[var(--color-border-soft)]" />
                <p className="px-6 pb-6 pt-5 text-[15px] leading-[1.8] text-[var(--color-fg-muted)]">
                  {item.a}
                </p>
              </div>
            </div>
          </div>
        );
      })}
    </Stagger>
  );
}
