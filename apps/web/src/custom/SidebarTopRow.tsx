import type { ComponentProps } from "react";

import { NeedsYouButton } from "./attention/NeedsYouButton";
import { SpaceSwitcher } from "./spaces/SpaceSwitcher";

/** The open space on the left, and the chats that need you on the right. */
export function SidebarTopRow(props: ComponentProps<typeof SpaceSwitcher>) {
  return (
    <div data-fork-top-row="" className="flex shrink-0 items-center justify-between gap-1 px-2">
      <div className="flex min-w-0">
        <SpaceSwitcher {...props} />
      </div>
      <div className="flex shrink-0">
        <NeedsYouButton />
      </div>
    </div>
  );
}
