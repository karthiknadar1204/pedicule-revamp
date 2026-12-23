"use client";
import type { ReactNode } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import {
  DetailBody,
  DetailContent,
  DetailHeader,
  DetailSheet,
} from "@/components/ui/detail-sheet";
import { SheetTitle } from "@/components/ui/sheet";
import styles from "./workspace.module.css";

export function Modal({
  title,
  children,
  close,
  pending,
  wide,
  confirmation,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
  pending: boolean;
  wide?: boolean;
  confirmation?: boolean;
}) {
  function onOpenChange(open: boolean) {
    if (!open && !pending) close();
  }
  const dismiss = (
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
  );
  if (confirmation)
    return (
      <Dialog open onOpenChange={onOpenChange}>
        <DialogContent
          showCloseButton={false}
          className={styles.confirmation + " " + styles.modal}
        >
          <header className={styles.row}>
            <DialogTitle>{title}</DialogTitle>
            {dismiss}
          </header>
          {children}
        </DialogContent>
      </Dialog>
    );
  return (
    <DetailSheet open onOpenChange={onOpenChange}>
      <DetailContent
        showCloseButton={false}
        className={wide ? undefined : "data-[side=right]:sm:max-w-lg"}
      >
        <DetailHeader>
          <SheetTitle>{title}</SheetTitle>
        </DetailHeader>
        <div className="absolute top-3 right-3">{dismiss}</div>
        <DetailBody className={styles.modal}>{children}</DetailBody>
      </DetailContent>
    </DetailSheet>
  );
}
