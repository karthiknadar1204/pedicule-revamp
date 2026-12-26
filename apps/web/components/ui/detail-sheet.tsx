"use client";

import { useRouter } from "next/navigation";
import { useRef, type ComponentProps, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";

export function DetailSheet(props: ComponentProps<typeof Sheet>) {
  return <Sheet {...props} disablePointerDismissal />;
}

export function DetailContent({
  className,
  ...props
}: Omit<ComponentProps<typeof SheetContent>, "side">) {
  return (
    <SheetContent
      {...props}
      side="right"
      className={cn(
        "gap-0 overflow-hidden leading-relaxed wrap-anywhere outline-none data-[side=right]:h-dvh data-[side=right]:w-full data-[side=right]:sm:max-w-[min(90vw,48rem)]",
        className,
      )}
    />
  );
}

export function DetailHeader({ className, ...props }: ComponentProps<"div">) {
  return (
    <SheetHeader
      {...props}
      className={cn(
        "max-h-[45dvh] shrink-0 gap-2 overflow-y-auto overscroll-contain border-b pt-5 pr-14 pb-4 pl-5 sm:pt-6 sm:pl-7",
        className,
      )}
    />
  );
}

export function DetailBody({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      {...props}
      className={cn(
        "grid min-h-0 flex-1 auto-rows-max grid-cols-1 gap-5 overflow-y-auto overscroll-contain px-5 py-5 sm:px-7",
        className,
      )}
    />
  );
}

export function ReportSheet({
  closeHref,
  title,
  navigation,
  description,
  children,
}: {
  closeHref: string;
  title: ReactNode;
  navigation?: ReactNode;
  description?: ReactNode;
  children: ReactNode;
}) {
  const router = useRouter();
  const heading = useRef<HTMLHeadingElement>(null);
  return (
    <DetailSheet
      defaultOpen
      onOpenChange={(open) => {
        if (!open) router.replace(closeHref, { scroll: false });
      }}
    >
      <DetailContent initialFocus={heading}>
        <DetailHeader>
          {navigation}
          <SheetTitle ref={heading} tabIndex={-1}>
            {title}
          </SheetTitle>
          {description && <SheetDescription>{description}</SheetDescription>}
        </DetailHeader>
        <DetailBody>{children}</DetailBody>
      </DetailContent>
    </DetailSheet>
  );
}
