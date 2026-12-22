import Image from "next/image";
import styles from "./landing.module.css";

export function Brand() {
  return (
    <span className={styles.brand}>
      <Image src="/icon.svg" alt="" width={25} height={25} unoptimized />
      Pedicule
    </span>
  );
}
