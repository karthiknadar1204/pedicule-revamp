"use client";
import type { ReactNode } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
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
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) close();
      }}
    >
      <DialogContent
        showCloseButton={false}
        className={styles.modal}
        data-wide={wide}
      >
        <header className={styles.row}>
          <DialogTitle>{title}</DialogTitle>
          <Button
            type="button"
            aria-label="Close"
            size="icon-sm"
            variant="ghost"
            onClick={close}
            disabled={pending}
          >
            <X />
          </Button>
        </header>
        {children}
      </DialogContent>
    </Dialog>
  );
}
