const scope = {
  asset: {
    type: "string",
    description:
      "Uppercase base symbol, e.g. BTC. Must match the run for training.",
  },
  session: {
    type: "string",
    description:
      "Training token from create or create_historical. Omit for Live.",
  },
};
function tool(name, description, props = {}, required = []) {
  return {
    name,
    description,
    inputSchema: {
      type: "object",
      properties: { ...scope, ...props },
      additionalProperties: false,
      required: ["asset", ...required],
    },
  };
}
export const drawingTools = [
  tool(
    "draw_chart",
    "Annotate the chart for viewers following you. Draw a horizontal level or note with one point, a trend line, rectangle or arrow with two, or a brush stroke with 2–64. Use optional labels for context. Training requires session.",
    {
      mode: {
        type: "string",
        enum: ["horizontal", "note", "trend", "rectangle", "arrow", "brush"],
      },
      points: {
        type: "array",
        minItems: 1,
        maxItems: 64,
        items: {
          type: "object",
          additionalProperties: false,
          required: ["price"],
          properties: {
            price: { type: "number", exclusiveMinimum: 0 },
            time: {
              type: "number",
              description:
                "Live UTC epoch milliseconds or training bar.time from observe_training. Defaults to now or the last revealed minute.",
            },
          },
        },
      },
      label: {
        type: "string",
        minLength: 1,
        maxLength: 96,
        description: "Short caption. Only required for a note.",
      },
    },
    ["mode", "points"],
  ),
  tool(
    "list_drawings",
    "Read your annotations on one market, scoped to Live or the given training session.",
  ),
  tool(
    "clear_drawings",
    "Remove your annotation by id, or omit id to remove all your annotations for this market in the selected session.",
    { id: { type: "string" } },
  ),
];
