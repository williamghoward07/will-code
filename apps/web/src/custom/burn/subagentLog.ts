import { executeAtomQuery } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";

import { resolveAssetUrl } from "../../assets/assetUrls";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { assetEnvironment } from "../../state/assets";
import { readPreparedConnection } from "../../state/session";
import { addedByReading, type TokenEvent, type TokenParts, totalOf } from "./burnModel";

const CHUNK_BYTES = 4 * 1024 * 1024;
const NEWLINE = 10;

/** Where Claude Code keeps the log of a sub-agent. T3's server drops these agents' token counts. */
export function claudeSubagentLogPath(cwd: string, sessionId: string, agentId: string): string {
  return `~/.claude/projects/${cwd.replace(/[^a-zA-Z0-9]/g, "-")}/${sessionId}/subagents/agent-${agentId}.jsonl`;
}

const count = (value: unknown) => (typeof value === "number" && value > 0 ? value : 0);

/** Turns log lines into token events. One reply spans several lines that repeat its usage. */
export function createLogParser() {
  const seen = new Map<string, TokenParts>();
  return (text: string): ReadonlyArray<TokenEvent> => {
    const events: Array<TokenEvent> = [];
    for (const line of text.split("\n")) {
      if (!line.includes('"usage"') || !line.includes('"assistant"')) continue;
      let entry;
      try {
        entry = JSON.parse(line);
      } catch {
        continue;
      }
      const usage = entry?.message?.usage;
      const id = entry?.message?.id;
      const at = Date.parse(entry?.timestamp);
      if (entry?.type !== "assistant" || !usage || typeof id !== "string" || Number.isNaN(at)) {
        continue;
      }
      const parts: TokenParts = {
        reread: count(usage.cache_read_input_tokens),
        input: count(usage.input_tokens) + count(usage.cache_creation_input_tokens),
        output: count(usage.output_tokens),
      };
      const added = addedByReading(seen.get(id) ?? null, parts);
      seen.set(id, parts);
      if (totalOf(added) > 0) events.push({ at, ...added });
    }
    return events;
  };
}

/** Reads what was appended to a log since the last read. Returns null when nothing could be read. */
export function createLogReader(input: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly path: string;
}) {
  const parse = createLogParser();
  let offset = 0;
  let url: string | null = null;

  const mintUrl = async (): Promise<string | null> => {
    const connection = readPreparedConnection(input.environmentId);
    if (connection === null) return null;
    const result = await executeAtomQuery(
      appAtomRegistry,
      assetEnvironment.createUrl({
        environmentId: input.environmentId,
        input: {
          resource: {
            _tag: "media-file",
            threadId: input.threadId,
            path: input.path,
            disposition: "attachment",
          },
        },
      }),
      { refresh: true, reportFailure: false },
    );
    return result._tag === "Success"
      ? resolveAssetUrl(connection.httpBaseUrl, result.value.relativeUrl)
      : null;
  };

  return async (): Promise<ReadonlyArray<TokenEvent> | null> => {
    const events: Array<TokenEvent> = [];
    try {
      for (;;) {
        url ??= await mintUrl();
        if (url === null) return null;
        // A plain "bytes=a-b" range is the only form the browser sends without a CORS preflight.
        const response = await fetch(url, {
          cache: "no-store",
          headers: { Range: `bytes=${offset}-${offset + CHUNK_BYTES - 1}` },
        });
        if (response.status === 416) return events;
        if (response.status !== 206) {
          await response.body?.cancel();
          url = null;
          return events.length > 0 ? events : null;
        }
        const bytes = new Uint8Array(await response.arrayBuffer());
        const full = bytes.length === CHUNK_BYTES;
        const end = bytes.lastIndexOf(NEWLINE) + 1;
        if (end === 0) {
          if (!full) return events;
          offset += bytes.length;
          continue;
        }
        events.push(...parse(new TextDecoder().decode(bytes.subarray(0, end))));
        offset += end;
        if (!full) return events;
      }
    } catch {
      url = null;
      return events.length > 0 ? events : null;
    }
  };
}
