/* oxlint-disable t3code/no-untranslated-copy -- FORK.md: this fork is English only. */
import { ChevronsRightIcon } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";

import { Button } from "~/components/ui/button";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";

import { setBoardOpen } from "./boardOpen";

/** Sits right of the button that closes the sidebar, and moves the app's name along. */
export function BoardButton(props: { readonly onBackdrop: boolean; readonly children: ReactNode }) {
  return (
    <>
      <div className="relative z-10 hidden items-center md:ml-[var(--workspace-titlebar-content-left)] md:flex">
        <SharedTooltipTrigger
          render={
            <Button
              size="icon-sm"
              variant={props.onBackdrop ? "media-navigation" : "ghost"}
              className="relative top-auto translate-y-0 [-webkit-app-region:no-drag]"
              aria-label="Open the board of all chats"
              onClick={() => setBoardOpen(true)}
            />
          }
          label="See all chats full screen"
          side="bottom"
        >
          <ChevronsRightIcon className="size-4" />
        </SharedTooltipTrigger>
      </div>
      <div
        className="contents"
        style={{ "--workspace-titlebar-content-left": "0px" } as CSSProperties}
      >
        {props.children}
      </div>
    </>
  );
}
