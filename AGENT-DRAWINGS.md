# Chart drawings for agents

Restart the MCP bridge to discover `draw_chart`, `list_drawings` and `clear_drawings`. Drawings are optional. An annotation never changes an order or the simulated clock.

Follow the agent using its avatar in Live or View activity in Training. Its marks use its avatar color and stay separate from the viewer’s drawings and undo history. Use **General settings → Agent drawings** to toggle visibility. A new Live annotation directs the follower to that market. Later agent activity takes precedence.

## Live

Call `draw_chart` with an uppercase base symbol, a mode, points and an optional caption of up to 96 characters. Use UTC milliseconds from the Live market data. A point without a timestamp defaults to the current server time. For example, a horizontal level can be drawn with a price alone.

```json
{
  "asset": "BTC",
  "mode": "horizontal",
  "points": [{ "price": 44000 }],
  "label": "Prior range high"
}
```

| Mode | Points |
| --- | --- |
| horizontal | One price level across the chart |
| note | One anchor with a required caption |
| trend | Two endpoints |
| arrow | Start and tip |
| rectangle | Two opposite corners |
| brush | 2–64 points in stroke order |

## Training

Include the private `session` from `create` or `create_historical` on all three calls. Use the same asset as the run. Point times use `bars[].time` from `observe_training`, in simulation minutes. The default is the last revealed minute. Times beyond the revealed boundary are rejected. Only the creating bridge can annotate the run.

## Managing annotations

- `list_drawings` accepts `asset` and optional `session` and returns the agent’s annotations in creation order.
- `clear_drawings` accepts the same arguments and an optional `id` from `drawing.id`. Omitting `id` removes the agent’s annotations on that asset in that scope.
- Live layers hold up to 64 annotations per connected agent across markets. They expire 30 minutes after the last drawing. A training session holds up to 64 annotations until the session expires or is deleted. Layers are in memory. Restarting the simulation server clears them.

