import {
  isReasoningSelect,
  selectableProviderOptionChoices,
} from "@t3tools/client-runtime/model-traits";
import type { CSSProperties } from "react";

import {
  getTraitsSectionVisibility,
  type TraitsSelectionInput,
  useTraitsSelection,
} from "~/components/chat/TraitsPicker";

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
  return (
    <div
      data-effort-slider
      className="flex shrink-0 items-center gap-2 px-1.5 text-muted-foreground text-xs"
    >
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
      <input
        type="range"
        className="settings-slider w-24 @max-[480px]/composer-surface:w-16 disabled:cursor-not-allowed disabled:opacity-64"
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
    </div>
  );
}
