import {
  isReasoningSelect,
  selectableProviderOptionChoices,
} from "@t3tools/client-runtime/model-traits";
import { useMessages } from "gt-react";
import { type CSSProperties, useRef } from "react";

import { ComposerControl, type ComposerControlSize } from "~/components/chat/ComposerControl";
import { useComposerMenuProps } from "~/components/chat/composerEventScope";
import {
  getTraitsSectionVisibility,
  type TraitsSelectionInput,
  ULTRATHINK_IN_BODY_NOTE,
  useTraitsSelection,
} from "~/components/chat/TraitsPicker";
import { useComposerMenuState } from "~/components/chat/useComposerMenuState";
import { Popover, PopoverPopup, PopoverTrigger } from "~/components/ui/popover";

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

/** Names the effort level beside the model; clicking it opens a slider over the levels. */
export function EffortSlider(props: {
  traits: TraitsSelectionInput;
  size: ComposerControlSize;
  hidden: boolean;
  disabled: boolean;
}) {
  const traits = useTraitsSelection(props.traits);
  const messages = useMessages();
  const menuProps = useComposerMenuProps();
  const [open, setOpen] = useComposerMenuState(props.hidden || props.disabled);
  const inputRef = useRef<HTMLInputElement>(null);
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
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <ComposerControl
            data-effort-slider
            size={props.size}
            disabled={props.disabled}
            aria-label={`${descriptor.label}: ${label}`}
            className="data-popup-open:bg-accent data-popup-open:text-foreground"
          />
        }
      >
        {/* Every level is laid out in one cell, so the button keeps the widest one's width. */}
        <span className="grid justify-items-center">
          {choices.map((choice) => (
            <span
              key={choice.id}
              aria-hidden="true"
              data-composer-control-label
              className="invisible col-start-1 row-start-1"
            >
              {choice.label}
            </span>
          ))}
          <span data-composer-control-label className="col-start-1 row-start-1">
            {label}
          </span>
        </span>
      </PopoverTrigger>
      <PopoverPopup
        side="top"
        align="center"
        width="sm"
        padding="compact"
        {...menuProps}
        initialFocus={inputRef}
      >
        <div className="flex items-center justify-between gap-2 text-sm">
          <span className="text-muted-foreground">{descriptor.label}</span>
          <span className="font-medium">{label}</span>
        </div>
        <input
          ref={inputRef}
          type="range"
          className="settings-slider mt-1 block w-full disabled:cursor-not-allowed disabled:opacity-64"
          aria-label={descriptor.label}
          aria-valuetext={label}
          min={0}
          max={last}
          step={1}
          value={index}
          disabled={locked}
          style={
            {
              "--settings-slider-progress": `${ratio * 100}%`,
              "--settings-slider-fill-offset": `${0.5 - ratio}rem`,
            } as CSSProperties
          }
          onChange={(event) => {
            const next = choices[event.currentTarget.valueAsNumber];
            if (next) traits.changeSelect(descriptor, next.id);
          }}
        />
        <div aria-hidden="true" className="flex justify-between px-1.5">
          {choices.map((choice) => (
            <span key={choice.id} className="size-1 rounded-full bg-muted-foreground/50" />
          ))}
        </div>
        <div className="mt-1 flex justify-between text-muted-foreground text-xs">
          {locked ? (
            messages(ULTRATHINK_IN_BODY_NOTE)
          ) : (
            <>
              <span>{choices[0]?.label}</span>
              <span>{choices[last]?.label}</span>
            </>
          )}
        </div>
      </PopoverPopup>
    </Popover>
  );
}
