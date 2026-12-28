/* oxlint-disable t3code/no-untranslated-copy -- FORK.md: this fork is English only. */
import { formatShare, formatTokens, type TokenParts, totalOf } from "./burnModel";

export interface ReceiptAgent {
  readonly name: string;
  readonly tokens: number;
}

export interface Receipt {
  readonly key: string;
  readonly environmentId: string;
  readonly threadId: string;
  readonly title: string;
  readonly finishedAt: number;
  /** Tokens by when each task began, kept so that a long chat's older tasks stay in its total. */
  readonly tasks: Readonly<Record<string, number>>;
  /** Everything the chat has used, its sub-agents included. */
  readonly tokens: number;
  readonly lastTaskTokens: number;
  readonly summary: string;
}

/** One or two plain sentences on what a finished task spent its tokens on. */
export function receiptSummary(input: {
  readonly parts: TokenParts;
  readonly mainTokens: number;
  readonly helperTokens: number;
  readonly helpers: ReadonlyArray<ReceiptAgent>;
}): string {
  const total = input.mainTokens + input.helperTokens;
  if (total === 0) return "No token count was reported.";
  const helperShare = input.helperTokens / total;
  const biggest = input.helpers.toSorted((a, b) => b.tokens - a.tokens)[0];
  const sentences: Array<string> = [];
  if (helperShare >= 0.5) {
    const amount =
      input.helpers.length > 1
        ? `its ${input.helpers.length} sub-agents`
        : input.helpers.length === 1
          ? "its sub-agent"
          : "sub-agents";
    sentences.push(`Mostly ${amount}, at ${formatShare(helperShare)}.`);
    if (biggest && input.helpers.length > 1 && biggest.tokens > 0) {
      sentences.push(`The biggest was “${biggest.name}”, ${formatTokens(biggest.tokens)}.`);
    }
    return sentences.join(" ");
  }
  const known = totalOf(input.parts);
  const reread = known === 0 ? 0 : input.parts.reread / known;
  const fresh = known === 0 ? 0 : input.parts.input / known;
  if (reread >= 0.5) {
    sentences.push(`Mostly re-reading the chat at each step, at ${formatShare(reread)}.`);
  } else if (fresh >= 0.5) {
    sentences.push(`Mostly new files and messages it read, at ${formatShare(fresh)}.`);
  } else {
    sentences.push("Mostly its own writing and thinking.");
  }
  if (helperShare >= 0.1) sentences.push(`Sub-agents used ${formatShare(helperShare)}.`);
  return sentences.join(" ");
}

const STORAGE_KEY = "will-code:burn-receipts";
const KEEP = 20;

export function readReceipts(): ReadonlyArray<Receipt> {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]");
    return Array.isArray(stored) ? stored : [];
  } catch {
    return [];
  }
}

export function withReceipt(
  receipts: ReadonlyArray<Receipt>,
  receipt: Receipt,
): ReadonlyArray<Receipt> {
  return [receipt, ...receipts.filter((other) => other.key !== receipt.key)].slice(0, KEEP);
}

export function saveReceipts(receipts: ReadonlyArray<Receipt>) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(receipts));
  } catch {
    // The list still shows until the app reloads.
  }
}
