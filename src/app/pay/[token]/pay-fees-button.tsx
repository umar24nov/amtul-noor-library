"use client";

import { Landmark, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatMonth } from "@/lib/format";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

/**
 * A single, obvious way into the NEFT details. The dialog keeps the numbers
 * readable on a phone without making the fees page itself wide or cluttered.
 * It is rendered only for members who actually have a fee to pay, so a ₹0
 * member never receives bank details in the page payload.
 */
export function PayFeesButton({
  amount,
  month,
  bank,
}: {
  amount: string;
  month: string;
  bank: { accountHolder: string; accountNumber: string; ifsc: string };
}) {
  // Build the list of the last 12 months (YYYY-MM) including the current month.
  const now = new Date();
  const months: Array<{ value: string; label: string }> = [];
  for (let i = 11; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    months.push({ value: `${y}-${m}`, label: formatMonth(`${y}-${m}`) });
  }

  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button
          size="sm"
          className="h-9 w-full bg-emerald-600 text-white shadow-lg shadow-emerald-600/20 hover:bg-emerald-700 sm:w-auto"
        >
          <Landmark className="size-3.5" aria-hidden="true" />
          Pay fees
        </Button>
      </DialogTrigger>

      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Pay fees by NEFT</DialogTitle>
          <DialogDescription>
            Use these bank details for {month} ({amount}). After the transfer, confirm it on
            WhatsApp from the fees page.
          </DialogDescription>
        </DialogHeader>

        <dl className="grid gap-3 rounded-xl border border-border bg-muted/50 p-4 text-sm text-foreground">
          <div className="min-w-0">
            <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              Month
            </dt>
            <dd className="mt-1 break-words font-medium">
              <Select defaultValue={month}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {months.map((m) => (
                    <SelectItem key={m.value} value={m.value}>
                      {m.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              Account holder
            </dt>
            <dd className="mt-1 break-words font-medium">{bank.accountHolder}</dd>
          </div>
          <div className="min-w-0">
            <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              Account number
            </dt>
            <dd className="mt-1 break-all font-mono font-medium">{bank.accountNumber}</dd>
          </div>
          <div className="min-w-0">
            <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              IFSC code
            </dt>
            <dd className="mt-1 break-all font-mono font-medium">{bank.ifsc}</dd>
          </div>
        </dl>

        <DialogFooter className="sm:justify-between">
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground sm:mr-auto">
            <ShieldCheck className="size-3.5 shrink-0" aria-hidden="true" />
            NEFT only
          </p>
          <DialogClose asChild>
            <Button variant="outline" size="sm">
              Close
            </Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
