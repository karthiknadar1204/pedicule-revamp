import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { Brand } from "./brand";
import { GoogleSignIn } from "./google-sign-in";
import { VisibilityDemo } from "./landing-demo";
import styles from "./landing.module.css";

function Contours() {
  return (
    <svg
      className={styles.contours}
      viewBox="0 0 1440 720"
      preserveAspectRatio="none"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient
          id="ridge"
          x2="0"
          y2="720"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="#eea47c" stopOpacity=".05" />
          <stop offset=".52" stopColor="#ee7950" stopOpacity=".42" />
          <stop offset=".86" stopColor="#dc5524" stopOpacity=".25" />
          <stop offset="1" stopColor="#b44327" stopOpacity="0" />
        </linearGradient>
      </defs>
      <g stroke="url(#ridge)" strokeWidth="1">
        {Array.from({ length: 68 }, (_, i) => {
          const bend = Math.round(48 * Math.sin(i / 13));
          return (
            <path
              key={i}
              d={`M-40 ${68 + 9 * i}
                C${180 + bend} ${95 + 9 * i} ${112 - bend} ${311 + 2 * i} ${291 + 2 * i} ${347 + 3 * i}
                S${459 - bend} ${465 + 4 * i} 661 ${518 + 5 * i}
                M1480 ${102 + 8 * i}
                C${1270 + bend} ${81 + 9 * i} ${1274 - bend} ${226 + 3 * i} ${1170 - 2 * i} ${306 + 4 * i}
                S${1074 + bend} ${471 + 4 * i} 816 ${506 + 5 * i}`}
            />
          );
        })}
      </g>
    </svg>
  );
}

export default function Home() {
  return (
    <div className={styles.page} id="top">
      <header className={styles.header}>
        <Brand />
        <nav aria-label="Main">
          <a href="#demo">Product demo</a>
          <a href="#how-it-works">How it works</a>
        </nav>
        <GoogleSignIn variant="compact" />
      </header>
      <main>
        <div className={styles.showcase}>
          <Contours />
          <section className={styles.hero}>
            <h1>
              Does AI recommend
              <br />
              <span>your brand?</span>
            </h1>
            <p>
              Track what AI assistants tell buyers about your products and which
              sources they cite.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3">
              <Link
                href="/start"
                prefetch={false}
                className={buttonVariants({
                  size: "lg",
                  className:
                    "h-[46px] rounded-[10px] px-5 text-white! text-[15px]! font-medium!",
                })}
              >
                Set up your website <ArrowRight />
              </Link>
              <GoogleSignIn />
            </div>
          </section>
          <VisibilityDemo />
        </div>
        <section className={styles.guide} id="how-it-works">
          <h2>How it works</h2>
          <div>
            <details>
              <summary>What counts as a brand mention?</summary>
              <p>
                An answer counts once when it names your brand, even if the name
                appears several times. If 60 out of 100 eligible answers mention
                your brand, your mention rate is 60%.
              </p>
            </details>
            <details>
              <summary>How is a citation different?</summary>
              <p>
                A citation means the answer links to a page on your website as a
                source. An answer can recommend your brand while linking to a
                third-party review. That counts as a mention, but your site gets
                no citation.
              </p>
            </details>
            <details>
              <summary>Where do the demo numbers come from?</summary>
              <p>
                The demo uses 100 sample answers per platform each day. The
                chart shows the daily rate across all three platforms. Select a
                date to compare them. Your project lists the providers available
                for live checks.
              </p>
            </details>
          </div>
        </section>
      </main>
      <footer className={styles.footer}>
        <Brand />
        <a href="/status">System status</a>
        <a href="#top">Back to top ↑</a>
      </footer>
    </div>
  );
}
