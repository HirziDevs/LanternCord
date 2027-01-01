<div align="center">

# LanternCord

**A Discord bridge for PumpkinMC servers.**

Relay Minecraft chat and server events to Discord, and send Discord messages back in-game.

[![PumpkinMC](https://img.shields.io/badge/PumpkinMC-plugin-67B7D1?style=for-the-badge)](https://github.com/Pumpkin-MC/Pumpkin)
[![TypeScript](https://img.shields.io/badge/TypeScript-WASI-3178C6?style=for-the-badge&logo=typescript&logoColor=FFFFFF)](https://www.typescriptlang.org/)
![Version](https://img.shields.io/badge/version-1.1.0-blue?style=for-the-badge)
![PumpkinMC%20API](https://img.shields.io/badge/PumpkinMC%20API-0.2.1-67B7D1?style=for-the-badge)

[Marketplace](https://market.pumpkinmc.org/plugin/KtDMLYdE-lanterncord) · [Releases](https://github.com/hirzidevs/lanterncord/releases)

</div>

---

## About the project

LanternCord is a PumpkinMC plugin that connects a Minecraft server with a Discord channel. It uses a Discord bot and the Discord REST API.

## Features

- **Two-way chat** between Minecraft and Discord.
- **Server and player event notices** for starts, stops, joins, leaves, deaths, and advancements.
- **Player list:** type `!players` in the Discord channel to see who is online.
- **Webhook chat (optional):** in-game chat appears in Discord under each player's name and skin.
- **Channel topic status (optional):** online players, uptime, TPS and MSPT in the channel topic.
- **Custom messages, embeds and Components V2 containers** configured in `messages.yml`.

## Getting started

You need a PumpkinMC server that supports plugin API 0.2.1 and WASI 0.3, plus a Discord bot application.

### Download a release

Download the latest [`lanterncord.wasm`](https://github.com/hirzidevs/lanterncord/releases/latest) release.

### Build it yourself

Building requires Node.js, npm, and `wasm-tools` 1.253.0 on your `PATH`. From the project directory, run:

```bash
npm install
npm run build
```

The built component is `build/lanterncord.wasm`.

### Install and configure

1. Put `lanterncord.wasm` in the Pumpkin server's `plugins/` directory and start the server.
2. Set `bot-token` and `channel-id` in `plugins/data/lanterncord/config.yml`. LanternCord creates the configuration files on first load. If Pumpkin asks to grant the `http.outbound` and `fs.write.data` permissions, allow them.
3. Configure `messages.yml` and the optional features in `config.yml`, then restart the server to apply your changes.

The Discord bot needs **View Channel**, **Send Messages**, **Embed Links**, and **Read Message History** in the target channel. Enable **Message Content Intent** on the bot in the Developer Portal so LanternCord can read Discord messages.

The optional features need extra permissions: **Manage Webhooks** for `use-webhook`, and **Manage Channels** for `channel-topic`.

> **Keep your bot token private.** Do not commit it or share the contents of `config.yml`.

## Available scripts

| Command | Description |
| --- | --- |
| `npm run build` | Build `build/lanterncord.wasm` |

## Configuration

### `config.yml`

Located at `plugins/data/lanterncord/config.yml`:

```yaml
config-version: 1
bot-token: "YOUR_DISCORD_BOT_TOKEN"
channel-id: "123456789012345678"

check-updates: true

use-webhook: false

mention-sound:
  enabled: true
  sound: "entity.experience_orb.pickup"
  volume: 1.0
  pitch: 1.0

channel-topic:
  enabled: false
  interval-seconds: 360
  offline-text: "Server is offline"
  text: |-
    Online Players: {online}/{max}
    Uptime: {uptime}
    TPS: {tps}
```

Set the bot token and quoted channel ID here. Existing files are not overwritten. A missing `config-version` is treated as version 1; newer versions produce a warning. If you are upgrading, add `use-webhook` and `channel-topic` to your existing file to use them.

### Update check

With `check-updates: true` (the default), LanternCord asks GitHub for the latest release at startup and logs a warning if it differs from the running version. It does not download or install anything.

### Webhook chat

With `use-webhook: true`, the bot creates its own webhook and posts in-game chat under each player's name and skin. In this mode only the message text is sent, so the `content` and `embed` settings of `minecraft-to-discord` are not used. If the webhook fails, LanternCord sends the message as the bot instead.

### Channel topic

The first update happens 1 minute after the server starts, then every `interval-seconds` (minimum 300). `offline-text` is set when the server stops; leave it empty to keep the last status.

| Placeholder | Value |
| --- | --- |
| `{online}`, `{max}` | Online and maximum players |
| `{uptime}` | Time since LanternCord started |
| `{tps}` | TPS averages over 1, 5 and 15 minutes |
| `{tps_1m}`, `{tps_5m}`, `{tps_15m}` | A single TPS average |
| `{mspt}` | Milliseconds per tick |

### `messages.yml`

Located at `plugins/data/lanterncord/messages.yml`:

```yaml
start:
  enabled: true
  content: ""
  embed:
    title: "Server started"
    color: "#2ecc71"

stop:
  enabled: true
  content: ""
  embed:
    title: "Server stopped"
    color: "#e74c3c"

join:
  enabled: true
  content: ""
  embed:
    author:
      name: "{player} joined the server"
      icon: "{avatar_url}"
    color: "#2ecc71"

leave:
  enabled: true
  content: ""
  embed:
    author:
      name: "{player} left the server"
      icon: "{avatar_url}"
    color: "#e74c3c"

minecraft-to-discord:
  enabled: true
  content: "**{player}**: {message}"

death:
  enabled: true
  content: ""
  embed:
    author:
      name: "{player}"
      icon: "{avatar_url}"
    description: "{death_message}"
    color: "#e74c3c"

advancement:
  enabled: true
  content: ""
  embed:
    author:
      name: "{player}"
      icon: "{avatar_url}"
    description: "Earned the advancement **{advancement}**."
    thumbnail: "{advancement_icon}"
    color: "#f1c40f"

discord-to-minecraft:
  enabled: true
  content: "&8[&9Discord&8] &f{nickname}: &7{message}"

players:
  enabled: true
  content: ""
  embed:
    title: "Online players ({online}/{max})"
    description: "{players}"
    color: "#3498db"
```

Embeds support `title`, `description`, `color`, `author`, `thumbnail`, `footer`, and `timestamp`. Use `embed: null` to send plain `content` instead. Colors accept quoted hex values or 24-bit integers.

### Limits

In-game chat is relayed at most once every 2 seconds per player, and extra messages are not sent to Discord. `!players` answers at most once every 30 seconds. Discord text shown in-game is cut at 256 characters, and formatting codes in it are disabled.

### Components V2

Add `container` to any message sent to Discord to use a Components V2 layout. It replaces `content` and `embed`, and each message allows only one container.

```yaml
join:
  enabled: true
  container:
    color: "#2ecc71"
    components:
      - text: "**{player}** joined the server"
        thumbnail: "{avatar_url}"
      - separator: true
      - text: "-# {online}/{max} online"
```

Each entry in `components` is `text` (with an optional `thumbnail`), `image` (a URL) or `separator: true`. Discord allows 40 components and 4,000 characters of text per message. With `use-webhook: true`, in-game chat still uses the webhook and ignores the container.

| Event | Available placeholders |
| --- | --- |
| `start`, `stop` | `{online}`, `{max}` |
| `join`, `leave` | `{player}`, `{uuid}`, `{avatar_url}`, `{online}`, `{max}` |
| `minecraft-to-discord` | `{player}`, `{uuid}`, `{avatar_url}`, `{message}`, `{online}`, `{max}` |
| `death` | `{player}`, `{uuid}`, `{avatar_url}`, `{death_message}`, `{online}`, `{max}` |
| `advancement` | `{player}`, `{uuid}`, `{avatar_url}`, `{advancement}`, `{advancement_id}`, `{advancement_icon}`, `{online}`, `{max}` |
| `discord-to-minecraft` | `{username}`, `{nickname}`, `{reply_player}`, `{reply_player_text}`, `{message}`, `{online}`, `{max}` |
| `players` | `{players}`, `{online}`, `{max}` |

Unknown placeholders stay as written. `discord-to-minecraft` supports `&` color codes and text only.

Image attachments uploaded to Discord are shown in Minecraft chat as clickable
`[filename.ext]` links. Clicking the text opens the attachment URL in the user's browser.

When replying to a Minecraft webhook message, set `reply-format` under `discord-to-minecraft`
to customize the reply text. `{reply_player}` is optional; if omitted, the player name is appended.