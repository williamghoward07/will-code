/* oxlint-disable t3code/no-untranslated-copy -- FORK.md: this fork is English only. */
import { ChevronDownIcon, LayersIcon, PencilIcon, PlusIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "~/components/ui/menu";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { randomUUID } from "~/lib/utils";
import type { SidebarProjectSnapshot } from "~/sidebarProjectGrouping";

import { availableKeys, openSpace, type Space, Spaces, withSpace } from "./spaces";

const NO_SPACES: ReadonlyArray<Space> = [];
const ALL = "all";

function SpaceForm(props: {
  readonly space: Space;
  readonly isNew: boolean;
  readonly projects: ReadonlyArray<SidebarProjectSnapshot>;
  readonly onSave: (space: Space) => void;
  readonly onDelete: () => void;
}) {
  const [name, setName] = useState(props.space.name);
  const [keys, setKeys] = useState<ReadonlyArray<string>>(props.space.projectKeys);
  const chosen = props.projects.some(({ projectKey }) => keys.includes(projectKey));
  const ready = name.trim() !== "" && chosen;
  return (
    <form
      className="contents"
      onSubmit={(event) => {
        event.preventDefault();
        if (ready) props.onSave({ ...props.space, name: name.trim(), projectKeys: keys });
      }}
    >
      <DialogHeader>
        <DialogTitle>{props.isNew ? "New space" : "Edit space"}</DialogTitle>
        <DialogDescription>
          The sidebar shows only these projects while the space is open. Nothing is moved.
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <Input
          autoFocus
          aria-label="Name"
          placeholder="Name, such as Uni"
          value={name}
          onChange={(event) => setName(event.currentTarget.value)}
        />
        <fieldset>
          <legend className="mb-1 font-medium text-sm">Projects</legend>
          {props.projects.map(({ displayName, projectKey }) => (
            <label
              key={projectKey}
              className="flex min-h-8 cursor-pointer items-center gap-2 rounded-md px-2 text-sm hover:bg-accent"
            >
              <Checkbox
                checked={keys.includes(projectKey)}
                onCheckedChange={(checked) =>
                  setKeys(
                    checked ? [...keys, projectKey] : keys.filter((key) => key !== projectKey),
                  )
                }
              />
              <span className="min-w-0 truncate">{displayName}</span>
            </label>
          ))}
        </fieldset>
      </DialogPanel>
      <DialogFooter>
        {props.isNew ? null : (
          <Button type="button" variant="destructive-outline" onClick={props.onDelete}>
            Delete space
          </Button>
        )}
        <Button type="submit" disabled={!ready}>
          Save
        </Button>
      </DialogFooter>
    </form>
  );
}

/** Switches the sidebar between named sets of projects, using T3's own project filter. */
export function SpaceSwitcher(props: {
  readonly projects: ReadonlyArray<SidebarProjectSnapshot>;
  readonly shownKeys: ReadonlyArray<string>;
  readonly onShow: (keys: ReadonlyArray<string>) => void;
}) {
  const [spaces, setSpaces] = useLocalStorage("will-code:spaces", NO_SPACES, Spaces);
  const [editing, setEditing] = useState<{ readonly space: Space; readonly isNew: boolean }>();
  const [formOpen, setFormOpen] = useState(false);
  const listed = props.projects.map(({ projectKey }) => projectKey);
  const active = openSpace(spaces, props.shownKeys, listed);
  const edit = (space: Space, isNew: boolean) => {
    setEditing({ space, isNew });
    setFormOpen(true);
  };
  return (
    <>
      <Menu>
        <MenuTrigger
          render={
            <Button
              size="xs"
              variant="ghost"
              className="min-w-0 shrink"
              aria-label="Switch space"
            />
          }
        >
          <LayersIcon />
          <span className="min-w-0 truncate">
            {active?.name ?? (props.shownKeys.length === 0 ? "All projects" : "Filtered")}
          </span>
          <ChevronDownIcon />
        </MenuTrigger>
        <MenuPopup align="start">
          <MenuRadioGroup
            value={active?.id ?? (props.shownKeys.length === 0 ? ALL : null)}
            onValueChange={(id) => {
              const space = spaces.find((other) => other.id === id);
              props.onShow(space === undefined ? [] : space.projectKeys);
            }}
          >
            <MenuRadioItem closeOnClick value={ALL}>
              All projects
            </MenuRadioItem>
            {spaces.map((space) => (
              <MenuRadioItem
                closeOnClick
                key={space.id}
                value={space.id}
                disabled={availableKeys(space, listed).length === 0}
              >
                {space.name}
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
          <MenuSeparator />
          <MenuItem
            onClick={() => edit({ id: randomUUID(), name: "", projectKeys: props.shownKeys }, true)}
          >
            <PlusIcon />
            New space…
          </MenuItem>
          {active === null ? null : (
            <MenuItem onClick={() => edit(active, false)}>
              <PencilIcon />
              Edit {active.name}…
            </MenuItem>
          )}
        </MenuPopup>
      </Menu>
      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogPopup>
          {editing === undefined ? null : (
            <SpaceForm
              key={editing.space.id}
              space={editing.space}
              isNew={editing.isNew}
              projects={props.projects}
              onSave={(space) => {
                setSpaces((all) => withSpace(all, space));
                props.onShow(space.projectKeys);
                setFormOpen(false);
              }}
              onDelete={() => {
                setSpaces((all) => all.filter(({ id }) => id !== editing.space.id));
                props.onShow([]);
                setFormOpen(false);
              }}
            />
          )}
        </DialogPopup>
      </Dialog>
    </>
  );
}
