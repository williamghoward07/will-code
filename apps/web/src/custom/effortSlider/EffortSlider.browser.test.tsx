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
      ],
    }),
  },
];

function Harness() {
  const [options, setOptions] = useState<ReadonlyArray<ProviderOptionSelection>>([]);
  const traits: TraitsSelectionInput = {
    provider: ProviderDriverKind.make("claudeAgent"),
    instanceId: ProviderInstanceId.make("claudeAgent"),
    models,
    model: "opus",
    modelOptions: options,
    onModelOptionsChange: (next) => setOptions(next ?? []),
  };
  return (
    <div className="flex h-80 items-end justify-center p-4">
      <EffortSlider traits={traits} size="sm" hidden={false} disabled={false} />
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

  await userEvent.click(screen.getByRole("button", { name: "Reasoning: Medium" }));
  const slider = page.getByRole("slider", { name: "Reasoning" });
  await expect.element(slider).toHaveFocus();
  await userEvent.keyboard("{ArrowRight}{ArrowRight}");
  await expect.element(slider).toHaveAttribute("aria-valuetext", "Extra High");
  await expect
    .element(screen.getByRole("status"))
    .toHaveTextContent(`[{"id":"effort","value":"xhigh"}]`);

  // Ultrathink is typed, not picked, so the top of the slider is Max.
  await userEvent.keyboard("{End}");
  await expect.element(slider).toHaveAttribute("aria-valuetext", "Max");
  await userEvent.keyboard("{Escape}");
  await expect.element(slider).not.toBeInTheDocument();
});
