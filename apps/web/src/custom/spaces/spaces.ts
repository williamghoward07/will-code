import * as Schema from "effect/Schema";

export const Space = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  projectKeys: Schema.Array(Schema.String),
});
export type Space = typeof Space.Type;
export const Spaces = Schema.Array(Space);

/** The space's projects that can be shown now. A computer that is off takes its projects with it. */
export const availableKeys = (space: Space, listed: ReadonlyArray<string>) =>
  space.projectKeys.filter((key) => listed.includes(key));

/** The space whose projects are exactly the ones the sidebar shows. */
export function openSpace(
  spaces: ReadonlyArray<Space>,
  shown: ReadonlyArray<string>,
  listed: ReadonlyArray<string>,
): Space | null {
  if (shown.length === 0) return null;
  const visible = shown.filter((key) => listed.includes(key));
  return (
    spaces.find((space) => {
      const keys = availableKeys(space, listed);
      return (
        keys.length > 0 &&
        keys.length === visible.length &&
        keys.every((key) => visible.includes(key))
      );
    }) ?? null
  );
}

export function withSpace(spaces: ReadonlyArray<Space>, space: Space): ReadonlyArray<Space> {
  return spaces.some(({ id }) => id === space.id)
    ? spaces.map((other) => (other.id === space.id ? space : other))
    : [...spaces, space];
}
