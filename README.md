<div align="center">

# LanternCord

**A Discord bridge for PumpkinMC servers.**

Relay Minecraft chat and server events to Discord, and send Discord messages back in-game.

[![PumpkinMC](https://img.shields.io/badge/PumpkinMC-plugin-67B7D1?style=for-the-badge)](https://github.com/Pumpkin-MC/Pumpkin)
[![TypeScript](https://img.shields.io/badge/TypeScript-WASI-3178C6?style=for-the-badge&logo=typescript&logoColor=FFFFFF)](https://www.typescriptlang.org/)
![Version](https://img.shields.io/badge/version-1.2.0-blue?style=for-the-badge)
![PumpkinMC%20API](https://img.shields.io/badge/PumpkinMC%20API-0.2.1-67B7D1?style=for-the-badge)

[Marketplace](https://market.pumpkinmc.org/plugin/KtDMLYdE-lanterncord) · [Releases](https://github.com/hirzidevs/lanterncord/releases)

</div>

---

## About the project

LanternCord is a PumpkinMC plugin that connects a Minecraft server with a Discord channel. It uses a Discord bot and the Discord REST API.

## Features

- Two-way Minecraft/Discord chat
- Join, leave, start, stop, death and advancement notices
- `!players` online player list
- Optional player-name webhooks
- Optional server status channel topic
- Custom text, embeds and Components V2 layouts
- Reply labels, clickable Discord image attachments and mention ding sounds

## Getting started

Requires PumpkinMC (plugin API 0.2.1 / WASI 0.3) and a Discord bot.

### Create a Discord bot

1. **Create the application.** Open the [Developer Portal](https://discord.com/developers/applications), click **New Application**, enter a name, and click **Create**.

2. **Get the token.** Open the **Bot** tab, click **Reset Token**, and copy it. Discord shows it only once, so save it for `config.yml`.

3. **Enable the intent.** On the same tab, under **Privileged Gateway Intents**, turn on **Message Content Intent** and save. Without it, the plugin can't read Discord messages.

4. **Invite the bot.** Go to **OAuth2 → URL Generator**, select the `bot` scope, then select these permissions:

   | Permission | Needed for |
   | --- | --- |
   | View Channel | Accessing the bridge channel |
   | Send Messages | Relaying Minecraft events |
   | Embed Links | Showing embeds |
   | Read Message History | Reading messages and replying |
   | Manage Webhooks | Webhook chat (optional) |
   | Manage Channels | Topic status (optional) |

   Open the generated URL, choose your server, and click **Authorize**.

5. **Copy the channel ID.** In Discord, enable **User Settings → Advanced → Developer Mode**. Then right-click the bridge channel and select **Copy Channel ID**.

> If the channel is private, add the bot or its role to the channel's permissions.

### Install

Download [`lanterncord.wasm`](https://github.com/hirzidevs/lanterncord/releases/latest), or build it with Node.js, npm, and `wasm-tools` 1.253.0:

```bash
npm install
npm run build   # outputs build/lanterncord.wasm
```

Put the file in the server's `plugins/` directory and start the server.

### Configure

1. Start the server. When prompted, enter `a` to allow both permissions:

   ```text
   Plugin "lanterncord" (x.x.x) requests the following permissions:
     - http.outbound: Allows the plugin to make outbound HTTP requests (through `wasi:http`)
     - fs.write.data: Allows the plugin to write (and read) files within its own data folder. Implies `fs.read.data`.

   Which of these permissions should the plugin get? [a]llow all / [d]eny all and don't load / [R]eview each:
   ```

2. Set `bot-token` and `channel-id` in `plugins/data/lanterncord/config.yml`, then configure `messages.yml`.
3. Restart the server.

> **Keep your bot token private.** Never commit or share `config.yml`.

## Configuration

Both files are in `plugins/data/lanterncord/` and are created on first run. Restart the server to apply changes.

### `config.yml`

```yaml
config-version: 1          # do not change
bot-token: ""
channel-id: ""             # quoted ID, or a list of up to 5
check-updates: true        # warn about new releases; nothing is downloaded
use-webhook: false         # show in-game chat with player names and avatars

mention-sound:             # played on Discord mentions and replies
  enabled: true
  sound: "entity.experience_orb.pickup"
  volume: 1.0              # 0 to 1
  pitch: 1.0               # 0.5 to 2

channel-topic:             # needs Manage Channels
  enabled: false
  interval-seconds: 360    # minimum 300
  offline-text: "Server is offline"
  text: |-
    Online Players: {online}/{max}
    Uptime: {uptime}
    TPS: {tps}
```

- **Webhook:** needs **Manage Webhooks**. Only the message text is used, and the bot sends it normally if the webhook fails.
- **Player avatars:** online mode uses the player's UUID. Offline mode uses the active skin texture when available, then falls back to the player name. Join messages wait up to 5 seconds for a skin that a skin plugin applies after the join event.
- **Channel topic:** first updates 1 minute after startup. Placeholders are `{online}`, `{max}`, `{uptime}`, `{tps}`, `{tps_1m}`, `{tps_5m}`, `{tps_15m}`, and `{mspt}`.

### `messages.yml`

Events: `start`, `stop`, `join`, `leave`, `minecraft-to-discord`, `death`, `advancement`, `discord-to-minecraft`, and `players` (the `!players` reply).

Each event supports `enabled`, `content`, `embed`, and `container`:

```yaml
join:
  enabled: true
  content: ""
  embed:
    author:
      name: "{player} joined the server"
      icon: "{avatar_url}"
    color: "#2ecc71"

discord-to-minecraft:
  enabled: true
  reply-format: " &freplying to &e{reply_player}"
  content: "&8[&9Discord&8] &e{nickname}{reply_player}&f: &7{message}"
```

- **Embeds:** support `title`, `description`, `color`, `author`, `thumbnail`, `footer`, and `timestamp` (`true`/`false`).
- **Plain text:** set `embed: null`. If you remove `embed` from an event that has a default one, the default returns and `content` becomes its description.
- **Colors:** use `"#RRGGBB"` or a number such as `0x2ecc71`.
- **Discord to Minecraft:** text only, with `&` color codes.

### Placeholders

| Events | Placeholders |
| --- | --- |
| All except `discord-to-minecraft` | `{online}`, `{max}` |
| Player events | `{player}`, `{uuid}`, `{avatar_url}` (`{avatar_url}` uses the online UUID, offline skin texture, or player-name fallback) |
| `minecraft-to-discord` | `{message}` |
| `death` | `{death_message}` |
| `advancement` | `{advancement}`, `{advancement_id}`, `{advancement_icon}` |
| `discord-to-minecraft` | `{username}`, `{nickname}`, `{message}`, `{reply_player}`, `{role}`, `{channel}`, `{guild}`, `{online}`, `{max}` |
| `players` | `{players}` |

### Components V2

A `container` replaces `content` and `embed` on Discord-bound messages:

```yaml
join:
  container:
    color: "#2ecc71"
    components:
      - text: "**{player}** joined the server"
        thumbnail: "{avatar_url}"
      - separator: true
      - text: "-# {online}/{max} online"
```

Each component is `text` (optional `thumbnail`), `image` (URL), or `separator: true`. The limits are one container, 40 components, and 4,000 characters. Webhook chat ignores containers.

### Limits

- Minecraft chat is relayed once every 2 seconds per player; extra messages are dropped.
- `!players` answers once every 30 seconds per channel.
- Discord text in-game is cut at 256 characters, with its formatting codes disabled.
- Discord image attachments appear in-game as clickable `[filename.ext]` links.
