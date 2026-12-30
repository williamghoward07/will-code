import {
  isReasoningSelect,
  selectableProviderOptionChoices,
} from "@t3tools/client-runtime/model-traits";
import { WorkflowIcon } from "lucide-react";
import type { CSSProperties } from "react";

import { ComposerControl } from "~/components/chat/ComposerControl";
import {
  getTraitsSectionVisibility,
  type TraitsSelectionInput,
  useTraitsSelection,
} from "~/components/chat/TraitsPicker";
import { cn } from "~/lib/utils";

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

/** A slider over the effort levels, in the message box beside the model name. */
export function EffortSlider(props: { traits: TraitsSelectionInput; disabled: boolean }) {
  const traits = useTraitsSelection(props.traits);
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
  const ultracode = traits.booleanDescriptors.find((option) => option.id === "ultracode");
  const ultracodeOn = ultracode?.currentValue === true;
  return (
    <div
      data-effort-slider
      className="flex shrink-0 items-center gap-2 px-1.5 text-muted-foreground text-xs"
    >
      {ultracode ? (
        <ComposerControl
          size="xs"
          aria-label={ultracode.label}
          aria-pressed={ultracodeOn}
          className="aria-pressed:bg-primary/15 aria-pressed:text-primary aria-pressed:hover:bg-primary/25 dark:aria-pressed:text-primary"
          disabled={props.disabled}
          onClick={() => traits.changeBoolean(ultracode.id, !ultracodeOn)}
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
      <div className="relative w-24 @max-[480px]/composer-surface:w-16">
        <input
          type="range"
          className="settings-slider block w-full disabled:cursor-not-allowed disabled:opacity-64"
          aria-label={descriptor.label}
          aria-valuetext={label}
          min={0}
          max={last}
          step={1}
          value={index}
          disabled={props.disabled || locked}
          style={
            {
              "--settings-slider-progress": `${ratio * 100}%`,
              "--settings-slider-fill-offset": `${0.5 - ratio}rem`,
            } as CSSProperties
          }
          // A focused slider would swallow typing; without focus, keys go to the message box.
          onPointerUp={(event) => event.currentTarget.blur()}
          onChange={(event) => {
            const next = choices[event.currentTarget.valueAsNumber];
            if (next) traits.changeSelect(descriptor, next.id);
          }}
        />
        {/* Inset so each dot's center matches where the thumb stops. */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-1.5 inset-y-0 flex items-center justify-between"
        >
          {choices.map((choice, position) => (
            <span
              key={choice.id}
              className={cn(
                "size-1 rounded-full",
                position < index ? "bg-primary-foreground" : "bg-muted-foreground",
                position === index && "invisible",
              )}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
