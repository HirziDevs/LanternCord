<div align="center">

# LanternCord

**A Discord bridge for PumpkinMC servers.**

Relay Minecraft chat and server events to Discord, and send Discord messages back in-game.

[![PumpkinMC](https://img.shields.io/badge/PumpkinMC-plugin-67B7D1?style=for-the-badge)](https://github.com/Pumpkin-MC/Pumpkin)
[![TypeScript](https://img.shields.io/badge/TypeScript-WASI-3178C6?style=for-the-badge&logo=typescript&logoColor=FFFFFF)](https://www.typescriptlang.org/)
[![WebAssembly](https://img.shields.io/badge/WebAssembly-component-654FF0?style=for-the-badge&logo=webassembly&logoColor=FFFFFF)](https://webassembly.org/)

[Source code](https://github.com/hirzidevs/lanterncord) · [Releases](https://github.com/hirzidevs/lanterncord/releases)

</div>

---

## About the project

LanternCord is a PumpkinMC plugin that connects a Minecraft server with a Discord channel. It uses a Discord bot and the Discord REST API.

## Features

- **Two-way chat** between Minecraft and Discord.
- **Server and player event notices** for starts, stops, joins, leaves, deaths, and advancements.
- **Custom messages and embeds** configured in `messages.yml`.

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
2. Set `bot-token` and `channel-id` in `plugins/data/lanterncord/config.yml`. LanternCord creates the configuration files on first load.
3. Configure `messages.yml`, then run `/lanterncord reload`.

The Discord bot needs **View Channel**, **Send Messages**, **Embed Links**, and **Read Message History** in the target channel. Enable **Message Content Intent** on the bot in the Developer Portal so LanternCord can read Discord messages.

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
```

Set the bot token and quoted channel ID here. Existing files are not overwritten. A missing `config-version` is treated as version 1; newer versions produce a warning.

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
  content: "{player}: {message}"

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
    color: "#f1c40f"

discord-to-minecraft:
  enabled: true
  content: "&8[&9Discord&8] &f{nickname}: &7{message}"
```

Embeds support `title`, `description`, `color`, `author`, `thumbnail`, `footer`, and `timestamp`. Use `embed: null` to send plain `content` instead. Colors accept quoted hex values or 24-bit integers.

| Event | Available placeholders |
| --- | --- |
| `start`, `stop` | `{online}`, `{max}` |
| `join`, `leave` | `{player}`, `{uuid}`, `{avatar_url}`, `{online}`, `{max}` |
| `minecraft-to-discord` | `{player}`, `{uuid}`, `{avatar_url}`, `{message}`, `{online}`, `{max}` |
| `death` | `{player}`, `{uuid}`, `{avatar_url}`, `{death_message}`, `{online}`, `{max}` |
| `advancement` | `{player}`, `{uuid}`, `{avatar_url}`, `{advancement}`, `{advancement_id}`, `{online}`, `{max}` |
| `discord-to-minecraft` | `{username}`, `{nickname}`, `{message}`, `{online}`, `{max}` |

Unknown placeholders stay as written. `discord-to-minecraft` supports `&` color codes and text only.

## Command and permission

| Command | Alias | Permission | Description |
| --- | --- | --- | --- |
| `/lanterncord reload` | `/lc reload` | `lanterncord:command.reload` | Reload both configuration files. Operators have this permission by default. |