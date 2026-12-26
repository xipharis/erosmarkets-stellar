"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { ArrowRight, ArrowUpRight, CirclePlay } from "lucide-react";
import { EventScene } from "./event-scene";
import { MarketIcon } from "./market-icon";
import { useHead, useMarket } from "@/lib/stellar/reads";
import { markets } from "@/config/deployment";
import { isSpotOnly } from "@/config/native";
import { PRICING, STAGE } from "@/lib/enums";
import { fmtDuration, lotsToClaims, wadToUnit } from "@/lib/units";
import { readUnavailable } from "./ui";
import { EventPerpDemo } from "./event-perp-demo";
import { MarketLifecycle } from "./market-lifecycle";
import { OracleLayers } from "./oracle-layers";
import { chainCopy } from "@/config/chain";

const LISTED = markets.filter((market) => !market.archived && !isSpotOnly(market.engine));
const ACTIVE_MARKET = LISTED.find((market) => !market.fixture) ?? LISTED[0];

/** Wall clock in seconds, offset to chain time when known, ticking every second. */
function useClock(chainNow?: bigint) {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const id = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(id);
  }, []);
  return chainNow ?? BigInt(now);
}

/* ------------------------------------------------------------------ hero */

const GLYPHS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789#%&*+=<>/";

/** Resolve each headline line from left to right on load and on hover. */
function Scramble({ text, accent = "" }: { text: string; accent?: string }) {
  const line = text + accent;
  const [out, setOut] = useState(line);
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const span = ref.current!;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0;
    function run() {
      cancelAnimationFrame(frame);
      if (motion.matches) {
        setOut(line);
        return;
      }
      const start = performance.now();
      function tick(now: number) {
        const progress = Math.min(1, (now - start) / 650);
        const settled = Math.floor(progress * line.length);
        setOut(Array.from(line, (ch, i) =>
          i < settled || ch === " " || ch === "." ? ch : GLYPHS[Math.floor(Math.random() * GLYPHS.length)]
        ).join(""));
        if (progress < 1) frame = requestAnimationFrame(tick);
      }
      frame = requestAnimationFrame(tick);
    }
    run();
    span.addEventListener("mouseenter", run);
    motion.addEventListener("change", run);
    return () => {
      cancelAnimationFrame(frame);
      span.removeEventListener("mouseenter", run);
      motion.removeEventListener("change", run);
    };
  }, [line]);

  return (
    <span ref={ref}>
      <span className="sr-only">{line}</span>
      <span aria-hidden>
        {out.slice(0, text.length)}
        {accent && <span className="text-signal">{out.slice(text.length)}</span>}
      </span>
    </span>
  );
}

function Hero() {
  function showMechanism() {
    const section = document.getElementById("how-it-works");
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    section?.focus({ preventScroll: true });
    section?.scrollIntoView({ behavior: reduced ? "instant" : "smooth" });
  }

  return (
    <section className="mx-auto grid max-w-[1280px] items-center gap-y-4 px-5 py-7 md:grid-cols-[48%_52%] md:px-8 md:py-10 [@media(min-height:850px)]:md:py-14">
      <div className="relative z-10">
        <p className="label mb-4 md:mb-6 font-medium text-fg-2">
          Built on {chainCopy.builtOn}
        </p>
        <h1 className="display text-[min(15.3vw,5.25rem)] leading-[0.97] whitespace-nowrap text-fg md:text-[clamp(3.5rem,7.25vw,5.875rem)]">
          <Scramble text="PERPETUAL" /><br />
          <Scramble text="FUTURES" /><br />
          <Scramble text="ON " accent="EVENTS." />
        </h1>
        <p className="mt-4 max-w-[42ch] md:mt-6 text-sm leading-relaxed text-pretty text-fg-2 md:pr-5 lg:text-base xl:pr-0">
          Go long or short with up to 5× leverage on a fully on-chain order book.
        </p>
        <div className="@container mt-5 flex flex-wrap items-stretch gap-2.5 md:mt-7 lg:mt-8 lg:gap-3">
          <Link href="/markets" className="ui-button group label inline-flex min-h-12 items-stretch">
            <span className="ui-arrow flex w-12 shrink-0 items-center justify-center bg-signal text-on-signal @max-[375px]:w-10" aria-hidden>
              <ArrowRight size={15} strokeWidth={2} />
            </span>
            <span className="ui-button-label ui-sweep flex items-center bg-action px-5 text-on-action group-hover:bg-action-hover @max-[375px]:px-3 @max-[375px]:tracking-normal @max-[300px]:px-1.5">
              Explore markets
            </span>
          </Link>
          <Link href="#how-it-works" scroll={false} onNavigate={showMechanism} className="ui-button label frame inline-flex min-h-12 items-center justify-center gap-2.5 bg-ground px-3 font-medium text-fg hover:bg-hover lg:px-4 lg:text-xs">
            <CirclePlay size={16} className="max-[370px]:hidden" aria-hidden /> How it works
          </Link>
        </div>
      </div>
      <EventScene />
    </section>
  );
}

function Mechanism() {
  return (
    <section id="how-it-works" tabIndex={-1} className="mx-auto max-w-[1280px] scroll-mt-10 px-5 pb-16 outline-none md:px-8 md:pb-24">
      <div data-scroll-reveal className="grid items-center gap-x-12 gap-y-4 lg:grid-cols-[2fr_3fr]">
        <div>
          <h2 className="display text-[clamp(2rem,4vw,3.5rem)] leading-tight text-fg uppercase">How it works.</h2>
          <p className="mt-3 max-w-[52ch] text-sm leading-relaxed text-fg-2">
            A YES price of 0.60 implies a 60% chance of the event happening.
            Go long if you expect the odds to rise, or short if you expect them to fall.
          </p>
        </div>
        <MarketLifecycle />
      </div>
      <EventPerpDemo />
    </section>
  );
}

function Resolution() {
  return (
    <section id="resolution" className="mx-auto max-w-[1280px] scroll-mt-10 px-5 pb-16 md:px-8 md:pb-24">
      <div data-scroll-reveal className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <h2 className="display text-[clamp(2rem,4vw,3.5rem)] leading-tight text-fg uppercase">How events settle.</h2>
        <Link href="/resolution" className="label inline-flex min-h-10 items-center gap-2 text-fg-2 hover:text-signal-text">
          View resolution <ArrowUpRight size={15} className="ui-nudge-up" aria-hidden />
        </Link>
      </div>
      <OracleLayers />
    </section>
  );
}

function FeaturedMarket() {
  return ACTIVE_MARKET ? <MarketPreview listing={ACTIVE_MARKET} /> : null;
}

function MarketPreview({ listing }: { listing: (typeof markets)[number] }) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const query = useHead();
  const snapshot = useMarket(listing.engine, query.data?.number);
  const failed = mounted && (readUnavailable(query) || readUnavailable(snapshot));
  const head = mounted && !failed ? query.data : undefined;
  const m = mounted && !failed ? snapshot.data : undefined;
  const now = useClock(head ? head.timestamp + BigInt(Math.floor((Date.now() - head.at) / 1000)) : undefined);
  const T = m?.listing.scheduledT;
  const price = m?.risk.indexAvailable ? m.risk.indexWad : m?.risk.markAvailable ? m.risk.markWad : undefined;
  const items = [
    head && `Block ${head.number.toLocaleString("en-US")}`,
    m && `Stage ${STAGE[m.risk.stage]}`,
    m && `Pricing ${PRICING[m.risk.pricingMode]}`,
    m && `Traders ${m.participants}/${m.listing.maxTraders}`,
    m && `Open interest ${lotsToClaims(m.oiLots)}`,
    T !== undefined && `To halt ${T > now ? fmtDuration(T - now) : "passed"}`,
  ].filter(Boolean);

  return (
    <section aria-label="Featured market" className="mx-auto max-w-[1280px] px-5 pb-12 md:px-8">
      <div data-scroll-reveal className="frame bg-ground">
        <Link href={`/m/${listing.engine}`} className="group flex flex-wrap items-center gap-4 p-4 hover:bg-panel focus-visible:outline-offset-[-3px] md:gap-6 md:p-6">
          <MarketIcon {...listing} />
          <div className="min-w-0 flex-[1_0_65%] md:flex-[1_0_45%]">
            <p className="label mb-1.5 text-signal-text">Featured · {listing.category ?? "Event"} · Perp</p>
            <h2 className="max-w-[60ch] text-sm leading-snug font-medium text-balance sm:text-lg">{listing.title}</h2>
          </div>
          <div className="mr-auto flex flex-col gap-1 md:mr-0 md:items-end md:pl-3">
            <span className="label text-fg-3">{price === undefined ? "YES price" : m?.risk.indexAvailable ? "YES index" : "YES mark"}</span>
            {price !== undefined
              ? <span className="tnum text-2xl font-semibold">{(wadToUnit(price) * 100).toFixed(1)}%</span>
              : <span className="text-xs text-fg-2">{failed || m ? "Unavailable" : "—"}</span>}
          </div>
          <span className="ui-lift label inline-flex min-h-11 items-center gap-3 rounded-control bg-action px-4 font-medium text-on-action group-hover:bg-action-hover">
            Open market <ArrowRight size={15} className="ui-nudge" aria-hidden />
          </span>
        </Link>
        {items.length > 0 && (
          <div className="label tnum flex flex-wrap justify-between gap-x-5 gap-y-3 border-t border-line bg-panel px-4 py-3 text-fg-3 md:px-6">
            {items.map((item) => <span key={String(item)}>{item}</span>)}
          </div>
        )}
      </div>
    </section>
  );
}

export function Landing() {
  const main = useRef<HTMLElement>(null);
  useEffect(() => {
    const page = main.current!;
    gsap.registerPlugin(ScrollTrigger);
    const motion = gsap.matchMedia();
    motion.add("(prefers-reduced-motion: no-preference)", () => {
      // Move the stage separately from the deck's interactive tilt.
      const stage = page.querySelector("[data-trade-stage]")!;
      gsap.to(stage, {
        yPercent: -7, rotation: -1.5, ease: "none",
        scrollTrigger: { trigger: stage, start: "top top", end: "bottom top", scrub: 0.4 },
      });
      page.querySelectorAll("[data-scroll-reveal]").forEach((block) => {
        gsap.fromTo(block, { y: 24, opacity: 0.55 }, {
          y: 0, opacity: 1, ease: "power2.out",
          scrollTrigger: { trigger: block, start: "top bottom", end: "clamp(top 74%)", scrub: 0.32 },
        });
      });
      const stack = page.querySelector("[data-oracle-stack]")!;
      gsap.fromTo(stack, { "--layer-inset": 1 }, {
        "--layer-inset": 0, ease: "power2.out",
        scrollTrigger: { trigger: stack, start: "top 90%", end: "clamp(center 60%)", scrub: 0.4 },
      });
    });
    return () => motion.revert();
  }, []);

  return (
    <main ref={main} className="overflow-x-clip">
      <Hero />
      <FeaturedMarket />
      <Mechanism />
      <Resolution />
    </main>
  );
}
