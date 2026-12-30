/* oxlint-disable shadcn/no-unknown-classes -- the slider's own look is in effortSlider.css */
import {
  isReasoningSelect,
  selectableProviderOptionChoices,
} from "@t3tools/client-runtime/model-traits";
import { WorkflowIcon } from "lucide-react";
import { useState } from "react";

import { ComposerControl } from "~/components/chat/ComposerControl";
import {
  getTraitsSectionVisibility,
  type TraitsSelectionInput,
  useTraitsSelection,
} from "~/components/chat/TraitsPicker";
import { cn } from "~/lib/utils";

import "./effortSlider.css";

/** The levels a slider can cover, or null when the model has fewer than two to choose from. */
function sliderLevels(visibility: ReturnType<typeof getTraitsSectionVisibility>) {
  const descriptor = visibility.selectDescriptors.find(isReasoningSelect);
  if (!descriptor || visibility.modelIsUnavailable) return null;
  const choices = selectableProviderOptionChoices(descriptor);
  return choices.length < 2 ? null : { descriptor, choices };
}

export function hasEffortSlider(traits: TraitsSelectionInput | null): boolean {
  return traits !== null && sliderLevels(getTraitsSectionVisibility(traits)) !== null;
}

/** The track gradient's color at `ratio`, for the thumb's ring. */
function levelColor(ratio: number) {
  return ratio < 0.5
    ? `color-mix(in oklab, var(--effort-mid) ${ratio * 200}%, var(--effort-low))`
    : `color-mix(in oklab, var(--effort-high) ${ratio * 200 - 100}%, var(--effort-mid))`;
}

/**
 * A focused control would swallow typing. The wrapper is not one, so keys go to the message box,
 * and it keeps focus inside the composer, which collapses without it in a narrow window.
 */
function releaseFocus(control: HTMLElement) {
  control.closest<HTMLElement>("[data-effort-slider]")?.focus({ preventScroll: true });
}

/** A slider over the effort levels, in the message box beside the model name. */
export function EffortSlider(props: { traits: TraitsSelectionInput; disabled: boolean }) {
  const traits = useTraitsSelection(props.traits);
  // One composer serves every chat, so `target` tells a level change from a chat or model switch.
  const [seen, setSeen] = useState<{ target: string; position: number; arrived: boolean } | null>(
    null,
  );
  const levels = sliderLevels(traits);
  if (!levels) return null;
  const { descriptor, choices } = levels;
  const isPrimary = descriptor.id === traits.primarySelectDescriptor?.id;
  const ultrathink = isPrimary && traits.ultrathinkPromptControlled;
  const locked = isPrimary && traits.ultrathinkInBodyText;
  const last = choices.length - 1;
  const value = traits.selectValue(descriptor);
  // A typed Ultrathink is not one of the choices; it sits above them all.
  const index = ultrathink
    ? last
    : Math.max(
        0,
        choices.findIndex((choice) => choice.id === value),
      );
  const label = ultrathink ? "Ultrathink" : (traits.currentLabel(descriptor) ?? descriptor.label);
  const ratio = index / last;
  const disabled = props.disabled || locked;
  const target = JSON.stringify([
    props.traits.threadRef,
    "draftId" in props.traits ? props.traits.draftId : null,
    props.traits.instanceId,
    props.traits.model,
  ]);
  const position = ultrathink ? -1 : index;
  if (seen?.target !== target || seen.position !== position) {
    const arrived = seen?.target === target && position === last;
    setSeen({ target, position, arrived });
  }
  const celebrating = seen?.arrived === true;
  const ultracode = traits.booleanDescriptors.find((option) => option.id === "ultracode");
  const ultracodeOn = ultracode?.currentValue === true;
  const pick = (picked: number) => {
    const next = choices[picked];
    if (next && next.id !== value) traits.changeSelect(descriptor, next.id);
  };
  return (
    <div
      data-effort-slider
      tabIndex={-1}
      className="outline-none flex shrink-0 items-center gap-2 px-1.5 text-muted-foreground text-xs"
    >
      {ultracode ? (
        <ComposerControl
          size="xs"
          aria-label={ultracode.label}
          aria-pressed={ultracodeOn}
          className="aria-pressed:bg-primary/15 aria-pressed:text-primary aria-pressed:hover:bg-primary/25 dark:aria-pressed:text-primary forced-colors:aria-pressed:outline-2 forced-colors:aria-pressed:outline-solid forced-colors:aria-pressed:-outline-offset-2"
          disabled={props.disabled}
          onClick={(event) => {
            traits.changeBoolean(ultracode.id, !ultracodeOn);
            // Keyboard presses have no click count and keep their place.
            if (event.detail > 0) releaseFocus(event.currentTarget);
          }}
        >
          <WorkflowIcon aria-hidden="true" />
          <span className="@max-[560px]/composer-surface:hidden">{ultracode.label}</span>
        </ComposerControl>
      ) : null}
      {/* Every level is laid out in one cell, so the label keeps the widest one's width. */}
      <span
        aria-hidden="true"
        className="grid justify-items-end whitespace-nowrap @max-[400px]/composer-surface:hidden"
      >
        {choices.map((choice) => (
          <span key={choice.id} className="invisible col-start-1 row-start-1">
            {choice.label}
          </span>
        ))}
        <span className="col-start-1 row-start-1">{label}</span>
      </span>
      <div
        className={cn(
          "effort-slider relative h-6 w-28 @max-[480px]/composer-surface:w-16",
          disabled && "opacity-64",
        )}
      >
        <input
          type="range"
          // Only high contrast mode shows the native slider; its 1rem thumb sets the drag geometry.
          className="settings-slider absolute inset-0 z-10 m-0 size-full opacity-0 disabled:cursor-not-allowed forced-colors:opacity-100"
          aria-label={descriptor.label}
          aria-valuetext={label}
          min={0}
          max={last}
          step={1}
          value={index}
          disabled={disabled}
          onPointerUp={(event) => {
            // A press where the thumb already sits fires no change, but the level may not be picked yet.
            pick(event.currentTarget.valueAsNumber);
            releaseFocus(event.currentTarget);
          }}
          onChange={(event) => pick(event.currentTarget.valueAsNumber)}
        />
        <div
          aria-hidden="true"
          className="absolute inset-x-0 top-1/2 h-2 -translate-y-1/2 overflow-hidden rounded-full bg-muted-foreground/20 forced-colors:hidden"
        >
          {/* The gradient spans the whole track and the clip reveals it, so each level has its own color. */}
          <div
            className="effort-slider-fill absolute inset-0 transition-[clip-path] duration-200 ease-out motion-reduce:transition-none"
            style={{ clipPath: `inset(0 calc(${1 - ratio} * (100% - 1rem) + 0.5rem) 0 0)` }}
          />
          {celebrating ? (
            <div className="effort-slider-sheen absolute inset-y-0 left-0 w-1/2" />
          ) : null}
        </div>
        {/* Inset so each dot's center matches where the thumb stops. */}
        <div
          aria-hidden="true"
          className="absolute inset-x-1.5 inset-y-0 flex items-center justify-between forced-colors:hidden"
        >
          {choices.map((choice, position) => (
            <span
              key={choice.id}
              className={cn(
                "size-1 rounded-full",
                position < index ? "bg-white/90" : "bg-muted-foreground/60",
              )}
            />
          ))}
        </div>
        <div
          aria-hidden="true"
          className="absolute top-1/2 size-4 -translate-y-1/2 rounded-full transition-[left] duration-200 ease-out motion-reduce:transition-none forced-colors:hidden"
          style={{ left: `calc(${ratio} * (100% - 1rem))`, color: levelColor(ratio) }}
        >
          {celebrating ? (
            <span className="effort-slider-burst absolute inset-0 rounded-full" />
          ) : null}
          <span
            data-top={index === last || undefined}
            className="effort-slider-thumb absolute inset-0 rounded-full"
          />
        </div>
      </div>
    </div>
  );
}
