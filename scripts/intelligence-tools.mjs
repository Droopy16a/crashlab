export const intelligenceTools = [
  {
    name: "scan_opportunities",
    description:
      "Rank both directions and cash by historical net return for the requested notional. Includes 1m–4h structure, 15s flow persistence, peer correlations, agent history and forward tests. Read sample counts and uncertainty. Optional discovery only.",
    inputSchema: {
      type: "object",
      properties: {
        assets: {
          type: "array",
          minItems: 1,
          maxItems: 12,
          uniqueItems: true,
          items: { type: "string" },
          description: "Hyperliquid base symbols. Defaults to 12 markets.",
        },
        notional: {
          type: "number",
          exclusiveMinimum: 0,
          maximum: 1e9,
          description: "Simulated USDT per position, default 1000.",
        },
        horizonSeconds: { type: "integer", enum: [30, 60, 300] },
      },
      required: [],
      additionalProperties: false,
    },
  },
];
