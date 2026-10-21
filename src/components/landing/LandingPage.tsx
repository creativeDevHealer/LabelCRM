import type { CSSProperties } from "react";
import Image from "next/image";
import Link from "next/link";
import { HScroll } from "./HScroll";
import {
  Container,
  Eyebrow,
  SectionHeading,
  Hi,
  LimeCta,
  SoftCta,
  Logo,
} from "./primitives";
import {
  LandingNav,
  TestimonialsCarousel,
  PricingCards,
  FaqAccordion,
} from "./widgets";
import { Reveal } from "./Reveal";
import { RowHighlight } from "./RowHighlight";
import { WhyAfter, WhyBefore } from "./WhyArt";
import { BannerArt, BelowBannerArt } from "./BannerArt";
import { FlowArt } from "./FlowArt";
import { Stagger } from "./Stagger";
import { CountUp } from "./CountUp";
import {
  LEAD_CARDS,
  BENTO_ROWS,
  STATS,
  COMPARISON,
  FOOTER_LINKS,
} from "./data";

/* small icon resolver for card grids */

/* ======================================================================= */

export default function LandingPage() {
  return (
    /* `overflow-x: clip` rather than `hidden`: `hidden` makes this a scroll
       container, which silently breaks `position: sticky` on the nav inside it.
       `clip` contains the same horizontal overflow without that side effect. */
    <div className="overflow-x-clip bg-[#f8f9fc] text-[var(--color-fg)]">
      <LandingNav />
      <Hero />
      {/* hidden until the client supplies the final logos — the section itself
          is finished (multi-logo list + marquee), just not rendered yet */}
      {/* <LogosStrip /> */}
      <ProblemSection />
      <AssistantSection />
      <LeadSourcesSection />
      <BentoSection />
      <FinalCta />
      <StatsSection />
      <AudienceSection />
      <ComparisonSection />
      <TestimonialsSection />
      <PricingSection />
      <FaqSection />
      <BelowBanner />
      <Footer />
    </div>
  );
}

/* ============================== Hero ============================== */

function Hero() {
  return (
    <section className="relative pb-44 pt-10 sm:pb-40">
      {/* full-bleed backdrop from the design (gradient wash + pastel hills).
          Extends 72px above the section so it also sits behind the sticky nav. */}
      <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 -top-[72px]">
        <Image
          src="/landing/hero/bg.png"
          alt=""
          fill
          priority
          sizes="100vw"
          className="object-cover object-bottom"
        />
      </div>

      {/* birds — anchored to the centred 1440 canvas so they stay near the text */}
      <div aria-hidden className="pointer-events-none absolute inset-0 mx-auto hidden max-w-[1440px] xl:block">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/landing/hero/asset2.svg" alt="" className="float-slow absolute left-[300px] top-[118px] w-[106px]" />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/landing/hero/asset1.svg" alt="" className="float-slower absolute right-[300px] top-[128px] w-[122px]" />
      </div>

      {/* avatar clusters (dashed arcs + labels baked in) — pinned to the
          viewport's left/right edges so they hug the device border */}
      <div aria-hidden className="pointer-events-none absolute inset-0 hidden xl:block">
        <Image
          src="/landing/hero/cluster-left.png"
          alt=""
          width={391}
          height={340}
          className="float-slow absolute left-0 top-[196px]"
        />
        <Image
          src="/landing/hero/cluster-right.png"
          alt=""
          width={342}
          height={338}
          className="float-slower absolute right-0 top-[224px]"
        />
      </div>

      <HeroMobileArt />

      <Container className="relative">
        <div className="relative mx-auto max-w-[720px] pt-20 text-center sm:pt-24">
          <p
            className="hero-rise mb-5 inline-block rounded-[52px] border border-[#FAFAFA] px-4 py-1.5 text-[15px] font-medium text-[var(--color-fg-muted)] shadow-[0_2px_10px_-6px_rgba(20,20,40,0.3)]"
            style={{
              animationDelay: "60ms",
              background:
                "linear-gradient(180deg, rgba(255,255,255,0.94) 0%, rgba(247,247,247,0.2444) 100%)",
            }}
          >
            עצמאים, פרילנסרים וצוותים
          </p>
          <h1
            className="hero-rise text-[44px] leading-[1.1] tracking-tight text-[var(--color-fg)] sm:text-[64px]"
            style={{ fontWeight: 600, animationDelay: "160ms" }}
          >
            הופכים את ניהול
            <br />
            <Hi>העסק לפשוט יותר.</Hi>
          </h1>
          {/* text-balance evens the line lengths so the last line can't be left
              with a single orphaned word ("מיותרים"), which is what the client
              flagged. Widened slightly so balancing has room to work. */}
          <p className="hero-rise mx-auto mt-6 max-w-[560px] text-balance text-[17px] leading-[1.7] text-[var(--color-fg-muted)]" style={{ animationDelay: "260ms" }}>
            כל הלידים, המשימות והתהליכים שלכם במקום אחד. מערכת ניהול קלילה
            בעברית שפשוט עובדת, בלי הגדרות מסובכות או פיצ׳רים מיותרים.
          </p>
          <div className="hero-rise mt-9 flex justify-center" style={{ animationDelay: "360ms" }}>
            <SoftCta className="cta-arrow">נסו את Label בחינם</SoftCta>
          </div>
        </div>
      </Container>
    </section>
  );
}

/* ------------------------- Hero, below desktop ------------------------- */

/*
 * Dev Corrections (10) §8 — the desktop hero's birds, dashed arcs and people,
 * re-set for screens without room beside the headline.
 *
 * On desktop the people sit in the gutters left and right of the copy. A phone
 * has no gutters, so here they move into the two bands the copy leaves free:
 * the ~120px above the eyebrow pill, and the section's 176px bottom padding
 * under the CTA. Nothing is placed beside the headline, paragraph or button,
 * which is what keeps them clear of the text at every width from 320px up.
 *
 * The avatars are cut from the desktop composites (with their arcs removed) by
 * scripts/build-hero-mobile-avatars.mjs, shown at ~65% of desktop size. The
 * arcs are redrawn here per group so each one can run behind its own avatars;
 * every disc is 52px, centred 26px in from its crop's disc-side edge, and the
 * paths below are routed through those centres.
 *
 * Entrance (`hero-rise`) and drift (`float-*`) are on separate nested wrappers
 * because both animate `transform`.
 */
type HeroAvatar = {
  /** File in /landing/hero/mobile — named for the label baked into it. */
  key: string;
  /** Display width in CSS px (all are 52px tall). */
  w: number;
  pos: CSSProperties;
};

const ARC = {
  fill: "none",
  stroke: "#8B9BFF",
  strokeWidth: 1.3,
  strokeDasharray: "6 5",
  strokeLinecap: "round" as const,
};

function HeroAvatarImg({ a }: { a: HeroAvatar }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={`/landing/hero/mobile/${a.key}.webp`}
      alt=""
      width={a.w}
      height={52}
      className="absolute h-[52px] w-auto max-w-none select-none"
      style={a.pos}
      draggable={false}
    />
  );
}

function HeroMobileArt() {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 xl:hidden">
      {/* birds, flanking the centre line above the pill */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/landing/hero/asset2.svg"
        alt=""
        className="float-slow absolute left-[calc(50%-44px)] top-[40px] w-[40px]"
      />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/landing/hero/asset1.svg"
        alt=""
        className="float-slower absolute left-[calc(50%+22px)] top-[18px] w-[46px]"
      />

      {/* top band, start side (left): AI expert, arc sweeping off the edge */}
      <div className="hero-rise absolute left-0 top-0 h-[104px] w-[112px]" style={{ animationDelay: "420ms" }}>
        <div className="float-slow absolute inset-0">
          <svg className="absolute left-0 top-0 overflow-visible" width="60" height="104">
            <path d="M -8 0 Q 62 46 -8 104" {...ARC} />
          </svg>
          <HeroAvatarImg a={{ key: "ai", w: 99, pos: { left: 8, top: 14 } }} />
        </div>
      </div>

      {/* top band, end side (right): campaign manager */}
      <div className="hero-rise absolute right-0 top-0 h-[132px] w-[104px]" style={{ animationDelay: "500ms" }}>
        <div className="float-slower absolute inset-0">
          <svg className="absolute right-0 top-0 overflow-visible" width="60" height="132" viewBox="0 0 60 132">
            <path d="M 68 18 Q -2 76 68 134" {...ARC} />
          </svg>
          <HeroAvatarImg a={{ key: "campaigns", w: 92, pos: { right: 8, top: 50 } }} />
        </div>
      </div>

      {/* bottom band, left: marketing agency → web builder, then off the edge */}
      <div className="hero-rise absolute bottom-0 left-0 h-[176px] w-[170px]" style={{ animationDelay: "580ms" }}>
        <div className="float-slower absolute inset-0">
          <svg className="absolute bottom-0 left-0 overflow-visible" width="170" height="176" viewBox="0 0 170 176">
            <path d="M -8 10 Q 26 22 32 50 Q 38 104 96 132 Q 60 170 -8 170" {...ARC} />
          </svg>
          <HeroAvatarImg a={{ key: "marketing", w: 105, pos: { left: 6, bottom: 100 } }} />
          <HeroAvatarImg a={{ key: "web", w: 93, pos: { left: 70, bottom: 18 } }} />
        </div>
      </div>

      {/* bottom band, right: designer → lawyer, mirrored */}
      <div className="hero-rise absolute bottom-0 right-0 h-[176px] w-[170px]" style={{ animationDelay: "660ms" }}>
        <div className="float-slow absolute inset-0">
          <svg className="absolute bottom-0 right-0 overflow-visible" width="170" height="176" viewBox="0 0 170 176">
            <path d="M 178 4 Q 144 20 138 44 Q 132 100 68 128 Q 110 168 178 168" {...ARC} />
          </svg>
          <HeroAvatarImg a={{ key: "designer", w: 88, pos: { right: 6, bottom: 106 } }} />
          <HeroAvatarImg a={{ key: "lawyer", w: 75, pos: { right: 76, bottom: 22 } }} />
        </div>
      </div>
    </div>
  );
}

/* ============================ Logos strip ============================ */

/* Placeholder until the client supplies the final logos. Replace these entries
 * with one per logo (any width) — the marquee measures nothing and just loops
 * whatever the track contains. */
const LOGOS = [{ src: "/landing/brand/brand.svg", width: 1440, height: 60 }];

// kept build-ready while the section is hidden — see the call site in LandingPage
// eslint-disable-next-line @typescript-eslint/no-unused-vars
function LogosStrip() {
  return (
    <section className="pb-8 pt-12 sm:pt-16">
      <Container>
        <p className="mb-8 text-center text-[22px] text-[var(--color-fg-muted)]">
          המערכת המועדפת על עסקים עצמאים בישראל
        </p>
      </Container>
      {/* Marquee: the track holds the logo strip twice and slides by exactly one
          copy, so the loop is seamless. LOGOS is a list, so swapping the placeholder
          strip for the client's individual files later means editing that array
          only — the marquee needs no change. */}
      <div
        className="flex w-full overflow-hidden"
        style={{
          maskImage:
            "linear-gradient(to right, transparent 0%, black 8%, black 92%, transparent 100%)",
          WebkitMaskImage:
            "linear-gradient(to right, transparent 0%, black 8%, black 92%, transparent 100%)",
        }}
      >
        <div className="marquee-track flex w-max shrink-0 items-center">
          {[0, 1].map((copy) =>
            LOGOS.map((logo) => (
              <Image
                key={`${copy}-${logo.src}`}
                src={logo.src}
                alt=""
                aria-hidden
                width={logo.width}
                height={logo.height}
                className="h-auto w-[1440px] max-w-none"
              />
            )),
          )}
        </div>
      </div>
    </section>
  );
}

/* =========================== Problem section =========================== */

function ProblemSection() {
  return (
    <section className="pb-4 pt-12 sm:pb-6 sm:pt-16">
      <Container>
        <div className="grid items-center gap-12 lg:grid-cols-2">
          {/* illustration */}
          <WhyBefore className="relative order-2 mx-auto w-full max-w-[540px] lg:order-1" />

          {/* copy */}
          <Stagger variant="start" className="order-1 text-center lg:order-2 lg:text-right">
            {/* broken exactly as the client specified — one clause per line, so
                the Hebrew reads as deliberate phrasing rather than reflow */}
            <h2 className="text-[30px] leading-[1.25] tracking-tight sm:text-[40px]" style={{ fontWeight: 600 }}>
              לקוחות בוואטסאפ,
              <br />
              משימות בראש,
              <br />
              הצעות מחיר במייל.
              <br />
              <Hi>נשמע לך מוכר?</Hi>
            </h2>
            <p className="mx-auto mt-6 max-w-[480px] text-[16px] leading-[1.8] text-[var(--color-fg-muted)] lg:mr-0">
              בהתחלה זה מסתדר, אבל אז מגיע עוד לקוח ועוד פרויקט ופתאום אתם עסוקים
              רק בלכבות שריפות. הפיזור הזה עולה לכם בזמן יקר ובעסקאות שפשוט נופלות
              בין הכיסאות.
            </p>
          </Stagger>
        </div>
      </Container>
    </section>
  );
}

/* ========================== Assistant section ========================== */

function AssistantSection() {
  return (
    <section className="pb-8 pt-6 sm:pb-12 sm:pt-8">
      <Container>
        <div className="grid items-center gap-12 lg:grid-cols-2">
          {/* copy */}
          <Stagger variant="start" className="text-center lg:text-right">
            <h2 className="text-[30px] leading-[1.25] tracking-tight sm:text-[40px]" style={{ fontWeight: 600 }}>
              מערכת ניהול חכמה
              <br />
              <Hi>שפשוט מדברים איתה.</Hi>
            </h2>
            <p className="mx-auto mt-6 max-w-[480px] text-[16px] leading-[1.8] text-[var(--color-fg-muted)] lg:mr-0">
              הגיע הזמן לדבר עם העסק שלכם.{" "}
              <span className="font-semibold text-[var(--color-fg)]">
                Label מבוססת על עוזר חכם שעושה את העבודה השחורה.
              </span>{" "}
              אתם רק כותבים לו מה צריך — והוא כבר ימלא ויעדכן הכל בשבילכם.
            </p>
            <div className="mt-8 flex justify-center lg:justify-start">
              <SoftCta className="cta-arrow">נסו את Label בחינם</SoftCta>
            </div>
          </Stagger>

          {/* illustration */}
          <WhyAfter className="relative mx-auto w-full max-w-[540px]" />
        </div>
      </Container>
    </section>
  );
}

/* ========================= Lead sources section ========================= */

function LeadSourcesSection() {
  return (
    <section className="pb-12 pt-6 sm:pb-16 sm:pt-8">
      <Container>
        <Stagger variant="blur" step={120}>
        <SectionHeading>
          כל מקורות הלידים מתחברים
          <br />
          <Hi>למקום אחד.</Hi>
        </SectionHeading>
        </Stagger>

        <div className="mt-10 grid gap-10 md:grid-cols-3">
          {LEAD_CARDS.map((c, i) => (
            <Reveal key={c.title} delay={i * 90} variant="scale">
            <article className="flow-card text-right">
              <div className="relative">
                <FlowArt index={i} />
                {/* connector arrow — centered on the panel, sitting in the gap
                    to the inline-start (left in RTL) of every card but the first */}
                {i > 0 && (
                  <Image
                    aria-hidden
                    src="/landing/flow/arrow.svg"
                    alt=""
                    width={48}
                    height={48}
                    className="absolute top-1/2 hidden h-12 w-12 -translate-y-1/2 md:block"
                    style={{
                      insetInlineStart: "-2.75rem",
                      border: "0.979592px solid #E9E9E9",
                      borderRadius: "5.50971px",
                    }}
                  />
                )}
              </div>
              <h3 className="mx-6 mt-6 text-[19px] font-semibold text-[var(--color-fg)]">
                {c.title}
              </h3>
              <p className="mx-auto mt-2 max-w-[300px] text-[15px] leading-relaxed text-[var(--color-fg-muted)]">
                {c.body}
              </p>
            </article>
            </Reveal>
          ))}
        </div>
      </Container>
    </section>
  );
}

/* ============================ Bento section ============================ */

function BentoSection() {
  return (
    <section id="features" className="py-12 sm:py-16">
      <Container>
        <Stagger variant="blur" step={120}>
        <Eyebrow>לא פחות ולא יותר</Eyebrow>
        <SectionHeading>
          בדיוק מה <Hi>שהעסק שלך צריך</Hi>
        </SectionHeading>
        </Stagger>

        <div className="mt-10 flex flex-col gap-[39px]">
          {BENTO_ROWS.map((row, ri) => (
            <div
              key={ri}
              className={`grid gap-[28px] ${
                row.length === 3 ? "md:grid-cols-2 lg:grid-cols-3" : "md:grid-cols-2"
              }`}
            >
              {/* BENTO_ROWS is authored in the design's left→right order; the
                  page is RTL, so reverse it to land each card on its design side */}
              {[...row].reverse().map((card, ci) => (
                <Reveal key={card.title} delay={ci * 90} variant="scale">
                  <BentoCardView card={card} index={ri * 3 + ci} />
                </Reveal>
              ))}
            </div>
          ))}
        </div>
      </Container>
    </section>
  );
}

function BentoCardView({
  card,
  index,
}: {
  card: (typeof BENTO_ROWS)[number][number];
  index: number;
}) {
  // wide cards are 606×247 with the copy on the right; the 395×255 cards put
  // the copy across the top — both measured off the Figma frames
  const wide = card.layout === "side";
  return (
    // bg matches the artwork's own backdrop (#f5f6ff) so on mobile the copy
    // reads as part of the same surface instead of a separate white block
    <article className="hover-lift relative h-[260px] overflow-hidden rounded-[24px] bg-[#f5f6ff] md:h-auto">
      {/*
        Mobile: every card is a fixed height with the artwork cropped to fill,
        and the copy overlaid across the top — uniform cards, readable type.
        md+: the image returns to natural aspect and the copy drops into the
        empty area the artwork reserves (right column / top band).
      */}
      {/* mobile only: fade the artwork out behind the copy so it stays legible
          over busy illustrations (avatars, chat bubbles, tables) */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 z-[5] h-[70%] bg-gradient-to-b from-[#f5f6ff] from-45% to-transparent md:hidden"
      />
      <div
        className={`absolute inset-x-0 top-0 z-10 px-6 pt-5 text-right ${
          wide
            ? "md:inset-y-0 md:left-auto md:right-0 md:flex md:w-[46%] md:flex-col md:justify-center md:px-0 md:pl-2 md:pr-[5%] md:pt-0"
            : "md:px-[7.5%] md:pt-[7%]"
        }`}
      >
        <h3 className="text-[17px] font-semibold leading-tight text-[var(--color-fg)] md:text-[19px]">
          {card.title}
        </h3>
        <p
          className="mt-2 text-[14px] leading-relaxed text-[var(--color-fg-muted)] md:text-[15px] md:max-w-[var(--body-w)]"
          style={{ "--body-w": card.bodyWidth } as CSSProperties}
        >
          {card.body}
        </p>
      </div>
      {/* the wrapper carries the motion so the hover zoom on the <img> survives */}
      <div
        className="la-breathe absolute inset-0 md:static"
        style={BENTO_BREATH[index % BENTO_BREATH.length] as CSSProperties}
      >
        {/* §7 — `sizes` states the RENDERED width. Below md the card is
            260px tall with the art cover-cropped, which draws a wide card
            ~640px wide and a small one ~410px — wider than the phone. Saying
            "100vw" there made the browser fetch an image too small for its
            box, which is half of why the section looked soft. q90: these are
            UI screenshots with small type, where q75 visibly smears. */}
        <Image
          src={card.img}
          alt=""
          aria-hidden
          width={wide ? 606 : 395}
          height={wide ? 247 : 255}
          quality={90}
          sizes={
            wide
              ? "(max-width: 767px) 640px, (max-width: 1023px) 50vw, 606px"
              : "(max-width: 767px) 410px, (max-width: 1023px) 50vw, 395px"
          }
          className={`h-full w-full object-cover md:h-auto md:object-contain ${
            wide ? "object-left" : "object-center"
          }`}
        />
      </div>
    </article>
  );
}

/* Staggered periods and negative delays so no two cards pulse together. */
const BENTO_BREATH = [
  { "--dur": "9.2s", "--delay": "-0.6s", "--peak": "1.014" },
  { "--dur": "10.6s", "--delay": "-3.1s", "--peak": "1.012" },
  { "--dur": "8.4s", "--delay": "-5.2s", "--peak": "1.016" },
  { "--dur": "11.3s", "--delay": "-1.8s", "--peak": "1.011" },
  { "--dur": "9.8s", "--delay": "-4.4s", "--peak": "1.015" },
  { "--dur": "12.1s", "--delay": "-2.3s", "--peak": "1.012" },
  { "--dur": "8.9s", "--delay": "-6.1s", "--peak": "1.014" },
];

/* ============================ CTA banner ============================ */

/* ============================ Stats section ============================ */

function StatsSection() {
  return (
    <section className="py-12 sm:py-16">
      <Container>
        <Stagger variant="blur" step={120}>
        <Eyebrow className="!font-normal">ומה יוצא לכם מזה?</Eyebrow>
        <SectionHeading>
          <span className="font-normal text-[var(--color-fg)]">
            פחות לרדוף אחרי העסק.
          </span>
          <br />
          <span className="font-bold text-[var(--color-fg)]">
            יותר לנהל אותו.
          </span>
        </SectionHeading>
        </Stagger>

        <Stagger
          variant="scale"
          step={110}
          className="mt-10 grid grid-cols-2 gap-y-10 rounded-[13px] border border-[rgba(36,36,36,0.15)] bg-transparent px-6 py-10 lg:grid-cols-4"
        >
          {[...STATS].reverse().map((s, i) => (
            <div
              key={s.value}
              className={`px-4 text-center ${
                i !== STATS.length - 1
                  ? "lg:border-e lg:border-dashed lg:border-[var(--color-border)]"
                  : ""
              }`}
            >
              <div className="text-[32px] leading-none tracking-tight text-[var(--color-primary)] sm:text-[38px]" style={{ fontWeight: 600 }}>
                <CountUp value={s.value} />
              </div>
              <p className="mx-auto mt-3 max-w-[200px] text-[14px] leading-relaxed text-[var(--color-fg-muted)]">
                {s.label}
              </p>
            </div>
          ))}
        </Stagger>
      </Container>
    </section>
  );
}

/* ========================== Audience section ========================== */

// RTL grid order: top-right, top-left, bottom-right, bottom-left
const AUDIENCE_CARDS = [
  { n: 3, alt: "עצמאים ופרילנסרים" },
  { n: 1, alt: "צוותים קטנים וסוכנויות" },
  { n: 4, alt: "משרדים ונותני שירות" },
  { n: 2, alt: "עסקים מקומיים" },
];

/* Deliberately co-prime-ish periods with negative offsets, so the four cards
 * never line up into a single pulse the way equal timings would. */
const AUDIENCE_DRIFT = [
  { "--dur": "8.6s", "--amp": "-9px", "--delay": "-0.7s" },
  { "--dur": "10.2s", "--amp": "-7px", "--delay": "-3.4s" },
  { "--dur": "9.4s", "--amp": "-8px", "--delay": "-5.6s" },
  { "--dur": "11.1s", "--amp": "-6px", "--delay": "-2.1s" },
];

function AudienceSection() {
  return (
    <section className="py-12 sm:py-16">
      <div className="mx-auto w-full max-w-[1500px] px-5 sm:px-8">
        <Stagger variant="blur" step={120}>
        {/* the words were in reversed order — this is the string exactly as it
            appears in the Figma text layer (135:6520) */}
        <Eyebrow>סיכוי גבוהה שיש ביננו מאץ׳</Eyebrow>
        <SectionHeading>
          כי עשינו מקום <Hi>בדיוק בשבילכם.</Hi>
        </SectionHeading>
        <p className="mx-auto mt-5 max-w-[560px] text-center text-[16px] leading-relaxed text-[var(--color-fg-muted)]">
          וואן פרסון שואו, צוותים קטנים, נותני שירות, מסעדות ועסקים מקומיים. מי
          שצריך סדר מהיר סביב לקוחות, שיחות ומשימות.
        </p>
        </Stagger>

        <div className="relative mt-10">
          {/* 2×2 grid of audience cards; RTL order = TR, TL, BR, BL */}
          {/* the wide centre gap only opens up once there's room for the
              emblem between the columns, otherwise it squeezes the cards */}
          <div className="grid grid-cols-1 gap-8 sm:grid-cols-2 lg:gap-x-16 lg:gap-y-12 xl:gap-x-[440px]">
            {AUDIENCE_CARDS.map((c, i) => (
              // even = right column → hug left (inner); odd = left column → hug right (inner)
              <Reveal
                key={c.n}
                delay={i * 90}
                variant="scale"
                className={
                  i % 2 === 0 ? "sm:justify-self-end" : "sm:justify-self-start"
                }
              >
                {/* each card drifts on its own cycle so the four move
                    independently around the emblem rather than as one block.
                    The float sits on the image, not on <Reveal>'s wrapper,
                    because that wrapper already animates `transform` for the
                    scroll entrance and an animation would override it. */}
                <Image
                  src={`/landing/process/${c.n}.png`}
                  alt={c.alt}
                  width={784}
                  height={556}
                  className="la-float h-auto w-full max-w-[430px]"
                  style={AUDIENCE_DRIFT[i] as CSSProperties}
                />
              </Reveal>
            ))}
          </div>

          {/* central emblem with dashed connectors — desktop only */}
          <div className="pointer-events-none absolute inset-0 hidden items-center justify-center xl:flex">
            {/* the emblem only breathes — it bakes its four connector spurs
                into the same PNG, so rotating it would swing them off the cards
                they point at. Scaling is rotation-free and safe. */}
            <Image
              src="/landing/process/circle.png"
              alt=""
              aria-hidden
              width={730}
              height={732}
              className="la-breathe h-auto w-[250px]"
              style={{ "--dur": "7.4s", "--peak": "1.05" } as CSSProperties}
            />
          </div>
        </div>
      </div>
    </section>
  );
}

/* ========================= Comparison section ========================= */

// feature-row icons (right column), matched to COMPARISON order
const FEATURE_ICONS = [
  "plug",
  "global",
  "repeat",
  "grid-square-plus",
  "cursor-click",
  "user-settings",
];

function ComparisonSection() {
  return (
    <section className="py-12 sm:py-16">
      <Container>
        <SectionHeading>
          פשטות היא לא פשרה.
          <br />
          <Hi>היא הכלי המרכזי שלכם.</Hi>
        </SectionHeading>
        <p className="mx-auto mt-5 max-w-[560px] text-center text-[16px] leading-relaxed text-[var(--color-fg-muted)]">
          מערכות גדולות דורשות עבודה שחורה והדרכות ארוכות. ב‑Label הכל נקי, ממוקד
          בעברית ועובד בשבילכם מהשנייה הראשונה.
        </p>

        {/* the 3-column table can't compress below ~760px, so let it scroll
            horizontally on small screens instead of squashing */}
        <HScroll className="mt-10">
        <RowHighlight className="relative mx-auto flex min-w-[760px] max-w-[980px] items-start">
          {/* Features (right) — narrowest */}
          <Stagger step={70} className="flex-[0.8] overflow-hidden rounded-r-[24px] border border-l-0 border-[#D9D9D9] bg-[#F8F9FC]">
            <div className="flex h-20 items-center justify-start px-6 text-[15px] text-[var(--color-fg)]">
              מאפיינים
            </div>
            {COMPARISON.map((row, i) => (
              <div
                key={row.feature}
                data-row={i}
                className="flex h-[68px] items-center justify-start gap-3 border-t border-[rgba(36,36,36,0.06)] px-6 text-right text-[14px] text-[var(--color-fg)]"
              >
                <Image
                  src={`/landing/tool/${FEATURE_ICONS[i]}.svg`}
                  alt=""
                  aria-hidden
                  width={24}
                  height={24}
                  className="h-6 w-6 shrink-0 opacity-70"
                />
                <span>{row.feature}</span>
              </div>
            ))}
          </Stagger>

          {/* Label (center) — widest, elevated card (square top, no row dividers) */}
          <Stagger
            step={70}
            className="relative z-10 -mx-4 flex-[1.3] overflow-hidden rounded-b-[20px]"
            style={{
              background: "linear-gradient(180deg, #F8F9FC 0%, #FFFFFF 100%)",
              border: "1px solid #D9D9D9",
              boxShadow: "0px 56px 60.8px -28px rgba(0, 0, 0, 0.06)",
              backdropFilter: "blur(15px)",
            }}
          >
            <div className="flex h-20 items-center justify-center">
              <Logo size={24} />
            </div>
            {COMPARISON.map((row, i) => (
              <div
                key={row.feature}
                data-row={i}
                className="flex h-[68px] items-center justify-start gap-2 px-6 text-right text-[14px] font-medium text-[var(--color-fg)]"
              >
                <Image src="/landing/tool/face-smile.svg" alt="" aria-hidden width={30} height={30} className="h-[26px] w-[26px] shrink-0" />
                <span>{row.label}</span>
              </div>
            ))}
            <div className="p-4">
              {/* narrow column — keep the label on one line. Dev Corrections
                  (10) §6: marketing CTAs don't name the number of trial days. */}
              <SoftCta
                href="/onboarding/profile"
                className="w-full"
                style={{
                  whiteSpace: "nowrap",
                  paddingInline: "12px",
                  fontSize: "14px",
                  gap: "8px",
                }}
              >
                נסו עכשיו בחינם
              </SoftCta>
            </div>
          </Stagger>

          {/* CRM (left) — medium */}
          <Stagger step={70} className="flex-[1.1] overflow-hidden rounded-l-[24px] border border-r-0 border-[#D9D9D9] bg-[#F8F9FC]">
            <div className="flex h-20 items-center justify-center px-8 text-[20px] text-[var(--color-fg)]">
              מערכות CRM בשוק
            </div>
            {COMPARISON.map((row, i) => (
              <div
                key={row.feature}
                data-row={i}
                className="flex h-[68px] items-center justify-start gap-2 border-t border-[rgba(36,36,36,0.06)] px-8 text-right text-[14px]"
              >
                <Image src="/landing/tool/face-frown.svg" alt="" aria-hidden width={30} height={30} className="h-[26px] w-[26px] shrink-0" />
                <span>{row.other}</span>
              </div>
            ))}
          </Stagger>
        </RowHighlight>
        </HScroll>
      </Container>
    </section>
  );
}

/* ========================= Testimonials section ========================= */

function TestimonialsSection() {
  return (
    <section id="testimonials" className="py-12 sm:py-16">
      <Container>
        <Stagger variant="blur" step={120}>
        <SectionHeading>
          עסקים שכבר הפכו את ניהול
          <br />
          העסק ליעיל יותר
        </SectionHeading>
        </Stagger>
      </Container>
      {/* full-bleed carousel */}
      <div className="mt-10">
        <TestimonialsCarousel />
      </div>
    </section>
  );
}

/* =========================== Pricing section =========================== */

function PricingSection() {
  return (
    <section id="pricing" className="py-12 sm:py-16">
      <div className="mx-auto w-full max-w-[1440px] px-5 sm:px-8">
        <div className="relative overflow-hidden bg-[#F0F2FF] px-4 py-12 sm:px-10 sm:py-16">
          {/* patterned background — fills the square block */}
          <Image
            src="/landing/pricing/back.svg"
            alt=""
            aria-hidden
            width={1240}
            height={713}
            className="absolute inset-0 h-full w-full object-cover"
          />
          <div className="relative">
            <PricingCards />
          </div>
        </div>
      </div>
    </section>
  );
}

/* ============================= FAQ section ============================= */

function FaqSection() {
  return (
    <section className="py-12 sm:py-16">
      <Container>
        <Stagger variant="blur" step={120}>
        <Eyebrow>שאלות ותשובות</Eyebrow>
        <SectionHeading className="mb-10">אנחנו אוהבים שאלות</SectionHeading>
        </Stagger>
        <FaqAccordion />
      </Container>
    </section>
  );
}

/* ============================= Final CTA ============================= */

function FinalCta() {
  return (
    <section id="footer-cta" className="py-10">
      <Container>
        {/* the panel itself reveals as one block; the avatars inside then deal
            themselves in on top of it */}
        <Reveal variant="scale">
        <div className="relative min-h-[240px] overflow-hidden rounded-[12px] sm:min-h-0 sm:aspect-[1240/142]">
          {/* patterned background — the avatar stack on the right deals itself
              in once the banner scrolls into view */}
          <BannerArt />

          {/* content overlay — right padding reserves the baked-in avatar area */}
          <Stagger
            variant="blur"
            step={140}
            className="absolute inset-0 flex flex-col items-center justify-center gap-5 px-8 py-6 text-center sm:flex-row sm:justify-between sm:gap-6 sm:pe-14 sm:ps-[25%] sm:text-right"
          >
            <div>
              <h2
                className="text-[22px] leading-snug tracking-tight text-[var(--color-fg)] sm:whitespace-nowrap sm:text-[28px]"
                style={{ fontWeight: 600 }}
              >
                עסקים שמנהלים חכם, עובדים עם Label
              </h2>
              <p className="mt-2 text-[15px] text-[var(--color-fg)] sm:whitespace-nowrap sm:text-[16px]">
                קבלו חודש התנסות במערכת שלנו ללא עלות וללא התחייבות
              </p>
            </div>

            <LimeCta
              className="cta-arrow h-[52px] shrink-0 px-8 text-[16px] shadow-none"
              style={{
                background: "#D4FF45",
                border: "1.01641px solid #000000",
                borderRadius: "46.755px",
              }}
            >
              התחילו בחינם
            </LimeCta>
          </Stagger>
        </div>
        </Reveal>
      </Container>
    </section>
  );
}

/* ===================== Below-FAQ closing banner ===================== */

function BelowBanner() {
  return (
    <section className="py-10">
      <Container>
        {/* the panel itself reveals as one block; the people, bubbles and
            pointers inside then pop in around the copy */}
        <Reveal variant="scale">
        <div className="relative min-h-[460px] overflow-hidden rounded-[22px] sm:min-h-0 sm:aspect-[1280/530]">
          {/* patterned background — each person, speech bubble and pointer
              drifts as one group and pops in around the copy */}
          <BelowBannerArt />

          {/* centred content overlay */}
          <Stagger
            variant="blur"
            step={130}
            className="absolute inset-0 flex flex-col items-center justify-center gap-6 px-6 text-center"
          >
            <h2
              className="text-[28px] leading-[1.2] tracking-tight text-[var(--color-fg)] sm:text-[40px]"
              style={{ fontWeight: 600 }}
            >
              עסקים שמתנהלים חכם,
              <br />
              עובדים עם Label
            </h2>
            <p className="max-w-[340px] text-[15px] leading-relaxed text-[var(--color-fg-muted)] sm:text-[16px]">
              קבלו חודש התנסות במערכת שלנו ללא עלות וללא התחייבות
            </p>
            <LimeCta
              className="cta-arrow mt-2 h-[56px] px-10 text-[17px] shadow-none"
              style={{
                background: "#D4FF45",
                border: "1.01641px solid #000000",
                borderRadius: "46.755px",
              }}
            >
              התחילו בחינם
            </LimeCta>
          </Stagger>
        </div>
        </Reveal>
      </Container>
    </section>
  );
}

/* ============================== Footer ============================== */

function Footer() {
  return (
    <footer id="footer" className="border-t border-[var(--color-border-soft)] py-10">
      <Container className="flex flex-col items-center justify-between gap-6 sm:flex-row">
        <Logo size={26} />
        <p className="text-[13px] text-[var(--color-fg-subtle)]">
          © 2026 Label. כל הזכויות שמורות.
        </p>
        <div className="flex items-center gap-6 text-[14px] text-[var(--color-fg-muted)]">
          {FOOTER_LINKS.map((l) => (
            <Link
              key={l.href}
              href={l.href}
              className="transition-colors hover:text-[var(--color-fg)]"
            >
              {l.label}
            </Link>
          ))}
        </div>
      </Container>
    </footer>
  );
}
