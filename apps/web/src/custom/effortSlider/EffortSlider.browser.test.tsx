import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ProviderOptionSelection,
  type ServerProviderModel,
} from "@t3tools/contracts";
import { createModelCapabilities } from "@t3tools/shared/model";
import { useState } from "react";
import { expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { describeComposerEffort } from "~/components/chat/ComposerModelEffort";
import type { TraitsSelectionInput } from "~/components/chat/TraitsPicker";

import { render } from "../../../test/render";
import { EffortSlider, hasEffortSlider } from "./EffortSlider";

const models: ReadonlyArray<ServerProviderModel> = [
  {
    slug: "opus",
    name: "Opus",
    isCustom: false,
    capabilities: createModelCapabilities({
      optionDescriptors: [
        {
          id: "effort",
          label: "Reasoning",
          type: "select",
          options: [
            { id: "low", label: "Low" },
            { id: "medium", label: "Medium", isDefault: true },
            { id: "high", label: "High" },
            { id: "xhigh", label: "Extra High" },
            { id: "max", label: "Max" },
            { id: "ultrathink", label: "Ultrathink" },
          ],
          promptInjectedValues: ["ultrathink"],
        },
        { id: "ultracode", label: "Ultracode", type: "boolean" },
      ],
    }),
  },
];

function Harness(props: { draftId?: string; promptUltrathink?: "prefix" }) {
  const [options, setOptions] = useState<ReadonlyArray<ProviderOptionSelection>>([]);
  const [typed, setTyped] = useState(props.promptUltrathink);
  const traits: TraitsSelectionInput = {
    provider: ProviderDriverKind.make("claudeAgent"),
    instanceId: ProviderInstanceId.make("claudeAgent"),
    models,
    model: "opus",
    modelOptions: options,
    onModelOptionsChange: (next) => setOptions(next ?? []),
    promptUltrathink: typed ?? "none",
    onPromptEdit: () => setTyped(undefined),
    ...(props.draftId ? ({ draftId: props.draftId } as object) : {}),
  };
  return (
    <div className="flex h-80 items-end justify-center p-4">
      <EffortSlider traits={traits} disabled={false} />
      <button type="button" onClick={() => setOptions([{ id: "effort", value: "max" }])}>
        Menu max
      </button>
      <output>{JSON.stringify(options)}</output>
      <p data-testid="suffix">
        {describeComposerEffort(traits, "label", "sm", undefined, hasEffortSlider(traits)).suffix}
      </p>
    </div>
  );
}

it("changes the effort level from the slider and leaves the word off the model button", async () => {
  await using screen = await render(<Harness />, { router: false }); // no routes involved
  await expect.element(screen.getByTestId("suffix")).toHaveTextContent("");

  const slider = page.getByRole("slider", { name: "Reasoning" });
  await expect.element(slider).toHaveAttribute("aria-valuetext", "Medium");
  await userEvent.tab();
  await userEvent.tab();
  await expect.element(slider).toHaveFocus();
  await userEvent.keyboard("{ArrowRight}{ArrowRight}");
  await expect.element(slider).toHaveAttribute("aria-valuetext", "Extra High");
  await expect
    .element(screen.getByRole("status"))
    .toHaveTextContent(`[{"id":"effort","value":"xhigh"}]`);

  // Ultrathink is typed, not picked, so the top of the slider is Max.
  await userEvent.keyboard("{End}");
  await expect.element(slider).toHaveAttribute("aria-valuetext", "Max");
});

it("turns Ultracode on and off without marking the model button", async () => {
  await using screen = await render(<Harness />, { router: false }); // no routes involved
  const button = screen.getByRole("button", { name: "Ultracode" });
  await expect.element(button).toHaveAttribute("aria-pressed", "false");
  await userEvent.click(button);
  await expect.element(button).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByTestId("suffix").element().querySelector("svg")).toBeNull();
  await userEvent.click(button);
  await expect.element(button).toHaveAttribute("aria-pressed", "false");
});

const animating = () => document.querySelector(".effort-slider-burst") !== null;

it("animates on arriving at the top level by any route, but not on opening a chat already there", async () => {
  await using screen = await render(<Harness draftId="a" />, { router: false }); // no routes involved
  expect(animating()).toBe(false);
  await userEvent.click(screen.getByRole("button", { name: "Menu max" }));
  await expect.poll(animating).toBe(true);
  await screen.rerender(<Harness draftId="b" />);
  await expect.poll(animating).toBe(false);
});

it("picks the top level with a click while a typed Ultrathink holds the thumb there", async () => {
  await using screen = await render(<Harness promptUltrathink="prefix" />, { router: false }); // no routes involved
  const slider = page.getByRole("slider", { name: "Reasoning" });
  await expect.element(slider).toHaveAttribute("aria-valuetext", "Ultrathink");
  const { width, height } = slider.element().getBoundingClientRect();
  await userEvent.click(slider, { position: { x: width - 8, y: height / 2 } });
  await expect.element(slider).toHaveAttribute("aria-valuetext", "Max");
  await expect
    .element(screen.getByRole("status"))
    .toHaveTextContent(`[{"id":"effort","value":"max"}]`);
  // Focus rests on the wrapper, which is no control, so typing reaches the message box.
  expect(document.activeElement?.hasAttribute("data-effort-slider")).toBe(true);
});
