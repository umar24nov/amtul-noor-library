"use client";

import { useMemo, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { Popover as PopoverPrimitive } from "radix-ui";
import {
  Armchair,
  Bell,
  CheckCheck,
  ChevronRight,
  Clock3,
  Inbox,
  Loader2,
  ReceiptText,
  ShieldCheck,
  UserRound,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { markAllNotificationsReadAction, markNotificationReadAction } from "@/app/pay/[token]/notifications/actions";

export type NotificationItem = {
  id: number;
  kind: string;
  title: string;
  body: string;
  href: string | null;
  readAt: string | null;
  /** A stable, server-rendered label so hydration never disagrees. */
  timeLabel: string;
};

const STYLES: Record<string, { icon: LucideIcon; tone: string }> = {
  RECEIPT: {
    icon: ReceiptText,
    tone: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  },
  FEE_DUE: {
    icon: Clock3,
    tone: "bg-amber-500/10 text-amber-700 dark:text-amber-300",
  },
  SEAT: {
    icon: Armchair,
    tone: "bg-sky-500/10 text-sky-700 dark:text-sky-300",
  },
  FEE: {
    icon: Wallet,
    tone: "bg-violet-500/10 text-violet-700 dark:text-violet-300",
  },
  DETAILS: {
    icon: UserRound,
    tone: "bg-indigo-500/10 text-indigo-700 dark:text-indigo-300",
  },
  SECURITY: {
    icon: ShieldCheck,
    tone: "bg-rose-500/10 text-rose-700 dark:text-rose-300",
  },
  GENERAL: {
    icon: Bell,
    tone: "bg-muted text-muted-foreground",
  },
};

/**
 * The member portal's notification bell. Data is read on the server; only the
 * open state and optimistic read markers live here. Staff previews stay read-only.
 */
export function MemberNotificationsBell({
  token,
  initialItems,
  readOnly = false,
}: {
  token: string;
  initialItems: NotificationItem[];
  readOnly?: boolean;
}) {
  const [overrides, setOverrides] = useState<Record<number, string>>({});
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();

  // The panel only opens after hydration, so checking for `document` here cannot
  // change the server-rendered HTML.
  const canPortal = typeof document !== "undefined";

  // Server data is the source of truth. Only the read markers changed locally
  // are overlaid, so a revalidated list always wins without an effect.
  const items = useMemo(
    () =>
      initialItems.map((item) =>
        overrides[item.id] ? { ...item, readAt: overrides[item.id] } : item,
      ),
    [initialItems, overrides],
  );
  const unread = items.filter((item) => !item.readAt).length;

  function markRead(item: NotificationItem) {
    if (readOnly || item.readAt) return;
    const now = new Date().toISOString();
    setOverrides((current) => ({ ...current, [item.id]: now }));
    startTransition(async () => {
      const result = await markNotificationReadAction(token, item.id);
      if (!result.ok) {
        setOverrides((current) => {
          const next = { ...current };
          delete next[item.id];
          return next;
        });
      }
    });
  }

  function markAllRead() {
    if (readOnly || unread === 0) return;
    const now = new Date().toISOString();
    const changed = initialItems.filter((item) => !item.readAt).map((item) => item.id);
    setOverrides((current) => ({
      ...current,
      ...Object.fromEntries(changed.map((id) => [id, now])),
    }));
    startTransition(async () => {
      const result = await markAllNotificationsReadAction(token);
      if (!result.ok) {
        setOverrides((current) => {
          const next = { ...current };
          for (const id of changed) delete next[id];
          return next;
        });
      }
    });
  }

  return (
    <PopoverPrimitive.Root open={open} onOpenChange={setOpen}>
      <PopoverPrimitive.Trigger asChild>
        <Button
          type="button"
          variant="outline"
          size="icon"
          className={cn(
            "relative size-9 shrink-0 rounded-full transition-colors",
            unread > 0 && "border-primary/40 text-primary hover:text-primary",
          )}
          aria-label={unread > 0 ? `Notifications, ${unread} unread` : "Notifications"}
        >
          <Bell className="size-[18px]" aria-hidden="true" />
          {unread > 0 && (
            <span
              className="absolute -right-1 -top-1 grid min-w-5 place-items-center rounded-full bg-rose-500 px-1 text-[10px] font-bold leading-5 text-white ring-2 ring-background"
              aria-hidden="true"
            >
              {unread > 9 ? "9+" : unread}
            </span>
          )}
        </Button>
      </PopoverPrimitive.Trigger>

      {open && canPortal && createPortal(
        <>
          {/* Radix's Popover.Portal renders through an `asChild` div slot, which
              rejects the scrim and panel as separate children. Portalling them
              ourselves keeps the mobile card centred without that slot. */}
          {/* A centred card on a phone needs a visible boundary; a tap on the
              scrim is also an obvious way to dismiss it. Hidden from the laptop
              popover, which stays anchored to the bell. */}
          <div
            className="fixed inset-0 z-40 bg-black/40 backdrop-blur-[2px] sm:hidden"
            aria-hidden="true"
            onClick={() => setOpen(false)}
          />
          <PopoverPrimitive.Content
            align="end"
            sideOffset={10}
            collisionPadding={12}
            data-notification-popover=""
            aria-labelledby="member-notifications-title"
            className="z-50 flex max-h-[calc(100dvh-2rem)] w-[min(21rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl border border-border bg-popover text-popover-foreground shadow-2xl shadow-black/15 outline-none ring-1 ring-foreground/5 sm:max-h-[min(32rem,calc(100dvh-4rem))] sm:w-[23rem] data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95"
          >
            <header className="flex items-center gap-3 border-b border-border bg-muted/30 px-4 py-3.5">
              <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
                <Bell className="size-[18px]" aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1">
                <span
                  id="member-notifications-title"
                  className="block text-sm font-semibold tracking-tight"
                >
                  Notifications
                </span>
                <span className="mt-0.5 block text-[11px] text-muted-foreground">
                  {unread > 0 ? `${unread} unread message${unread === 1 ? "" : "s"}` : "You're all caught up"}
                </span>
              </span>
              {!readOnly && unread > 0 && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={markAllRead}
                  disabled={pending}
                  className="h-8 shrink-0 gap-1.5 px-2.5 text-[11px] font-semibold"
                >
                  {pending ? (
                    <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <CheckCheck className="size-3.5" aria-hidden="true" />
                  )}
                  Mark all read
                </Button>
              )}
            </header>

            {items.length === 0 ? (
              <div className="grid place-items-center gap-2 px-6 py-10 text-center">
                <span className="grid size-12 place-items-center rounded-full bg-muted text-muted-foreground ring-1 ring-border">
                  <Inbox className="size-5" aria-hidden="true" />
                </span>
                <p className="text-sm font-medium">Nothing here yet</p>
                <p className="max-w-56 text-xs leading-relaxed text-muted-foreground">
                  Receipts, fee reminders and seat changes will appear here.
                </p>
              </div>
            ) : (
              <ul className="min-h-0 flex-1 space-y-1 overflow-y-auto overscroll-contain p-2">
                {items.map((item) => {
                  const style = STYLES[item.kind] ?? STYLES.GENERAL;
                  const Icon = style.icon;
                  return (
                    <li key={item.id}>
                      <Link
                        href={item.href ?? "#"}
                        onClick={() => markRead(item)}
                        className={cn(
                          "group relative flex touch-manipulation items-start gap-3 rounded-xl p-3 outline-none transition-colors hover:bg-muted/70 active:bg-muted/70 focus-visible:ring-2 focus-visible:ring-ring",
                          !item.readAt && "bg-primary/[0.04]",
                        )}
                      >
                        <span
                          className={cn(
                            "grid size-9 shrink-0 place-items-center rounded-lg",
                            style.tone,
                          )}
                        >
                          <Icon className="size-[18px]" aria-hidden="true" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-start gap-2">
                            <span className="min-w-0 flex-1 text-sm font-semibold leading-snug">
                              {item.title}
                            </span>
                            {!item.readAt && (
                              <span
                                className="mt-1.5 size-2 shrink-0 rounded-full bg-emerald-500"
                                aria-label="Unread"
                              />
                            )}
                          </span>
                          <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">
                            {item.body}
                          </span>
                          <span className="mt-2 block text-[11px] font-medium text-muted-foreground/80">
                            {item.timeLabel}
                          </span>
                        </span>
                        <ChevronRight
                          className="mt-2 size-4 shrink-0 text-muted-foreground/50 transition-transform group-hover:translate-x-0.5"
                          aria-hidden="true"
                        />
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}

            <footer className="border-t border-border bg-muted/20 px-4 py-2.5 text-center text-[11px] text-muted-foreground">
              {readOnly ? "Staff preview · read only" : "Recent notifications are kept for 90 days."}
            </footer>
          </PopoverPrimitive.Content>
        </>,
        document.body,
      )}
    </PopoverPrimitive.Root>
  );
}
