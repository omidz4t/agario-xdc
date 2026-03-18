# Agar.xdc

An [agar.io](https://agar.io) clone built as a [webxdc](https://webxdc.org/) app for Delta Chat.

No servers needed — the game runs entirely P2P using the webxdc realtime channel.

![Agar.xdc](icon.png)

## How to Play

1. Send the `.xdc` file in any Delta Chat group
2. Pick a color and hit **Play**
3. Move your cell toward food dots to grow
4. Eat smaller players — avoid bigger ones!

## Features

- **P2P multiplayer** via webxdc realtime channel — no servers
- **Smooth interpolation** of remote player positions
- **Eat food** to grow, **eat players** 1.3× smaller than you
- **Leaderboard** with top 8 players
- **Respawn** after being eaten
- **Auto-generated silly names** when no display name is set

## Based On

Inspired by [owenashurst/agar.io-clone](https://github.com/owenashurst/agar.io-clone), rewritten from scratch as a serverless P2P webxdc app.

## Development

```bash
npm install
npm run dev    # webxdc-dev simulator
npm run build  # → dist/agario.xdc
```

## License

[GPL-3.0](LICENSE)
