import { healthPath } from "@repo/contracts";
import styles from "../page.module.css";
import { ServiceStatus } from "../service-status";

export const metadata = { title: "System status | Pedicule" };

function Signal() {
  return (
    <svg
      className={styles.signal}
      viewBox="0 0 500 220"
      fill="none"
      aria-hidden="true"
    >
      {Array.from({ length: 31 }, (_, i) => (
        <path
          key={i}
          d={`M-30 ${200 - i * 4} C125 ${200 - i * 9}, 158 ${-100 + i * 13}, 292 ${93 + i * 3} S450 ${240 - i * 11}, 550 ${80 - i * 4}`}
          stroke="currentColor"
          strokeWidth="1.1"
        />
      ))}
    </svg>
  );
}

export default function Status() {
  return (
    <>
      <header className={styles.header}>
        <div className={styles.wrap}>
          <span className={styles.brand}>Pedicule</span>
          <a href={healthPath} className={styles.link}>
            View raw response
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              aria-hidden="true"
            >
              <path d="M5 19 19 5M5 5h14v14" />
            </svg>
          </a>
        </div>
      </header>
      <main className={styles.wrap}>
        <ServiceStatus>
          <Signal />
        </ServiceStatus>
      </main>
    </>
  );
}
