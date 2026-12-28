/* oxlint-disable t3code/no-untranslated-copy -- FORK.md: this fork is English only. */
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { hasUnseenCompletion } from "@t3tools/client-runtime/state/thread-status";
import { useRouter } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { ProviderInstanceIcon } from "~/components/chat/ProviderInstanceIcon";
import { DialogDescription, DialogPopup, DialogTitle } from "~/components/ui/dialog";
import { useNowMinute } from "~/hooks/useNowMinute";
import { useProjects } from "~/state/entities";
import { useEnvironmentProvidersIgnoringCheckedAt, useEnvironments } from "~/state/environments";
import { formatElapsedDurationLabel, formatRelativeTimeLabel } from "~/timestampFormat";

import { ThreadBurnPanel } from "../burn/ThreadBurnPanel";
import { finishedAt, shellKey, startedAt, WAIT_LABELS } from "./attention";
import { useBoard } from "./NeedsYouButton";
import { openThread } from "./openWaiting";

function Column(props: {
  readonly title: string;
  readonly dot: string;
  readonly count: number;
  readonly empty: string;
  readonly children: ReactNode;
}) {
  return (
    <section
      aria-label={props.title}
      className="flex min-h-48 min-w-0 flex-col rounded-xl bg-muted/50 md:min-h-0"
    >
      <h3 className="flex items-center gap-2 px-4 pt-3 pb-2 font-medium text-sm">
        <span aria-hidden className={`size-2 rounded-full ${props.dot}`} />
        {props.title}
        <span className="text-muted-foreground tabular-nums">{props.count}</span>
      </h3>
      {props.count === 0 ? (
        <p className="px-4 text-muted-foreground text-sm">{props.empty}</p>
      ) : (
        <ul className="min-h-0 flex-1 space-y-2 overflow-y-auto px-2 pb-2">{props.children}</ul>
      )}
    </section>
  );
}

function Card(props: {
  readonly thread: EnvironmentThreadShell;
  readonly status: string;
  readonly unread?: boolean;
  readonly children?: ReactNode;
}) {
  const { thread } = props;
  const router = useRouter();
  const { environments } = useEnvironments();
  const project = useProjects().find(
    ({ environmentId, id }) => environmentId === thread.environmentId && id === thread.projectId,
  );
  const provider = useEnvironmentProvidersIgnoringCheckedAt()
    .get(thread.environmentId)
    ?.find(({ instanceId }) => instanceId === thread.modelSelection.instanceId);
  const { model } = thread.modelSelection;
  const place = [
    project?.title,
    environments.length > 1
      ? environments.find(({ environmentId }) => environmentId === thread.environmentId)?.label
      : undefined,
    provider?.models.find(({ slug }) => slug === model)?.name ?? model,
  ].filter((part) => part !== undefined);
  return (
    <li className="rounded-lg border bg-card">
      <button
        type="button"
        onClick={() => openThread(router, thread)}
        className="block w-full cursor-pointer rounded-lg p-3 text-start outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <span className="flex items-start gap-2">
          <span className="line-clamp-2 min-w-0 flex-1 break-words font-medium text-sm">
            {thread.title}
          </span>
          {props.unread ? (
            <span
              role="img"
              aria-label="Not read yet"
              className="mt-1.5 size-2 rounded-full bg-success"
            />
          ) : null}
        </span>
        <span className="mt-1 flex items-center gap-1.5 text-muted-foreground text-xs">
          {provider === undefined ? null : (
            <ProviderInstanceIcon
              driverKind={provider.driver}
              displayName={provider.displayName ?? provider.driver}
              size="compact"
            />
          )}
          <span className="truncate">{place.join(" · ")}</span>
        </span>
        <span className="mt-2 block text-xs">{props.status}</span>
      </button>
      {props.children}
    </li>
  );
}

/** Every chat on every connected computer, sorted by what it needs from you. */
export function BoardWindow() {
  const { waiting, running, finished } = useBoard();
  const now = Date.parse(`${useNowMinute()}:00.000Z`);
  const ago = (at: number) => formatRelativeTimeLabel(new Date(at).toISOString(), now);
  return (
    <DialogPopup className="h-[calc(100dvh-2rem)] max-w-none">
      <div className="flex h-full min-h-0 flex-col p-4">
        <div className="mb-4 px-2">
          <DialogTitle>All chats</DialogTitle>
          <DialogDescription>
            Click a chat to open it. Settled and snoozed chats are left out.
          </DialogDescription>
        </div>
        <div className="grid min-h-0 flex-1 gap-3 overflow-y-auto md:grid-cols-3 md:overflow-hidden">
          <Column
            title="Needs you"
            dot="bg-warning"
            count={waiting.length}
            empty="Nothing is waiting for you."
          >
            {waiting.map(({ thread, reason, since }) => (
              <Card
                key={shellKey(thread)}
                thread={thread}
                status={`${WAIT_LABELS[reason]} · ${ago(since)}`}
              />
            ))}
          </Column>
          <Column title="Running" dot="bg-info" count={running.length} empty="Nothing is running.">
            {running.map((thread) => {
              const at = startedAt(thread);
              return (
                <Card
                  key={shellKey(thread)}
                  thread={thread}
                  status={
                    at === null
                      ? "Working"
                      : `Working · ${formatElapsedDurationLabel(new Date(at).toISOString(), now)}`
                  }
                >
                  <div className="px-3 [--sidebar-row-content-inset:0px]">
                    <ThreadBurnPanel thread={thread} />
                  </div>
                </Card>
              );
            })}
          </Column>
          <Column
            title="Finished"
            dot="bg-success"
            count={finished.length}
            empty="Nothing has finished in the last 24 hours."
          >
            {finished.map((thread) => (
              <Card
                key={shellKey(thread)}
                thread={thread}
                unread={hasUnseenCompletion(thread)}
                status={`Finished · ${ago(finishedAt(thread))}`}
              />
            ))}
          </Column>
        </div>
      </div>
    </DialogPopup>
  );
}
