import { cn } from "~/lib/utils";

/** Told apart by people with any colour vision when side by side in this order. */
const CHAT_COLORS = [
  "bg-[#257de0] dark:bg-[#338ced]",
  "bg-[#f47230] dark:bg-[#e76624]",
  "bg-[#00b894] dark:bg-[#00a888]",
  "bg-[#f2a600] dark:bg-[#d28e05]",
  "bg-[#ee7fac] dark:bg-[#e24d8b]",
  "bg-[#008a17] dark:bg-[#0aac23]",
  "bg-[#6a4ce2] dark:bg-[#9887ef]",
  "bg-[#ec4647] dark:bg-[#eb6263]",
] as const;

export const chatColor = (slot: number) => CHAT_COLORS[slot] ?? "bg-muted-foreground/50";

export function ChatDot({ slot }: { readonly slot: number }) {
  return <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", chatColor(slot))} />;
}
