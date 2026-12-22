import { useEffect, useId, useRef, type ReactNode } from "react";
import styles from "./workspace.module.css";

export function Modal({
  title,
  children,
  close,
  pending,
  wide,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
  pending: boolean;
  wide?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-labelledby={heading}
      className={styles.modal}
      data-wide={wide}
      onCancel={(event) => {
        event.preventDefault();
        if (!pending) close();
      }}
    >
      <header className={styles.row}>
        <h2 id={heading}>{title}</h2>
        <button
          type="button"
          aria-label="Close"
          className={styles.close}
          onClick={close}
          disabled={pending}
        >
          ×
        </button>
      </header>
      {children}
    </dialog>
  );
}
