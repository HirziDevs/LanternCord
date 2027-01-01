// @ts-ignore -- provided by the WASI runtime
import { getDirectories } from "wasi:filesystem/preopens@0.3.0";
// @ts-ignore -- js-yaml does not ship with TypeScript declarations
import { load } from "js-yaml";

const parse = (text: string): unknown => load(text) ?? null;
import { ContainerConfig, ContainerItem } from "./container";
import * as logging from "pumpkin:plugin/logging@0.2.1";

const CONFIG_VERSION = 1;

export const DEFAULT_CONFIG = `# ==================================================
#  Lanterncord - config.yml
#  Restart the server to apply changes
# ==================================================

# Used internally for upgrades. Do not change.
config-version: ${CONFIG_VERSION}

# --- Discord bot ----------------------------------
# 1. Create an application at https://discord.com/developers/applications
# 2. Open "Bot" and copy the token.
# 3. On the same page, enable "Message Content Intent".
# 4. Invite the bot with: View Channel, Send Messages,
#    Embed Links, Read Message History.
#    For use-webhook also: Manage Webhooks.
#    For channel-topic also: Manage Channels.
#
# Keep the token secret. If it leaks, reset it in the Developer Portal.
bot-token: ""

# --- Channel --------------------------------------
# In Discord: Settings > Advanced > enable Developer Mode,
# then right-click the channel > Copy Channel ID.
# Keep the quotes, or the long number loses precision.
# One ID, or up to 5 as a list:
# channel-id:
#   - "123456789012345678"
#   - "234567890123456789"
channel-id: ""

# --- Updates --------------------------------------
# true: check GitHub at startup and log a warning if the latest
# release differs from this version. Nothing is downloaded.
check-updates: true

# --- Webhook (optional) ---------------------------
# true: in-game chat appears under each player's name and avatar,
# like a normal Discord user. The bot creates the webhook itself
# and needs the Manage Webhooks permission.
use-webhook: false

# --- Mention and reply sound (optional) ----------------
# Plays a sound when someone replies to or mentions an online Minecraft player.
mention-sound:
  enabled: true
  sound: "entity.experience_orb.pickup"
  volume: 1.0
  pitch: 1.0

# --- Channel topic (optional) ---------------------
# Shows server status in the channel topic.
# The bot needs the Manage Channels permission.
# The first update happens 1 minute after the server starts.
channel-topic:
  enabled: false
  interval-seconds: 360   # at least 300 (Discord limit)
  offline-text: "Server is offline"
  # Write anything you like: your own words, emoji, order and line breaks.
  # Placeholders: {online} {max} {uptime} {tps}
  #               {tps_1m} {tps_5m} {tps_15m} {mspt}
  text: |-
    Online Players: {online}/{max}
    Uptime: {uptime}
    TPS: {tps}
`;

export const MESSAGE_EVENTS = [
  "start",
  "stop",
  "join",
  "leave",
  "minecraft-to-discord",
  "death",
  "advancement",
  "discord-to-minecraft",
  "players",
] as const;

export type MessageEventName = typeof MESSAGE_EVENTS[number];

export interface EmbedConfig {
  title?: string;
  description?: string;
  color?: number;
  author?: { name?: string; icon?: string };
  thumbnail?: string;
  footer?: string;
  timestamp?: boolean;
}

export interface EventMessageConfig {
  enabled: boolean;
  content: string;
  embed?: EmbedConfig;
  container?: ContainerConfig;
  replyFormat?: string;
}

export type MessagesConfig = Record<MessageEventName, EventMessageConfig>;

export interface Config {
  botToken: string;
  channelIds: string[];
  useWebhook: boolean;
  checkUpdates: boolean;
  mentionSound: { enabled: boolean; sound: string; volume: number; pitch: number };
  channelTopic: { enabled: boolean; intervalSeconds: number; offlineText: string; text: string };
  messages: MessagesConfig;
}

// Fallback values, used when a key is missing from messages.yml.
const DEFAULT_MESSAGES: MessagesConfig = {
  start: {
    enabled: true,
    content: "",
    embed: {
      title: "Server started",
      color: 0x2ecc71,
    },
  },
  stop: {
    enabled: true,
    content: "",
    embed: {
      title: "Server stopped",
      color: 0xe74c3c,
    },
  },
  join: {
    enabled: true,
    content: "",
    embed: {
      author: { name: "{player}", icon: "{avatar_url}" },
      color: 0x2ecc71,
    },
  },
  leave: {
    enabled: true,
    content: "",
    embed: {
      author: { name: "{player}", icon: "{avatar_url}" },
      color: 0xe74c3c,
    },
  },
  "minecraft-to-discord": {
    enabled: true,
    content: "{player}: {message}",
  },
  death: {
    enabled: true,
    content: "",
    embed: {
      author: { name: "{player}", icon: "{avatar_url}" },
      description: "{death_message}",
      color: 0xe74c3c,
    },
  },
  advancement: {
    enabled: true,
    content: "",
    embed: {
      author: { name: "{player}", icon: "{avatar_url}" },
      description: "Earned the advancement **{advancement}**.",
      thumbnail: "{advancement_icon}",
      color: 0xf1c40f,
    },
  },
  "discord-to-minecraft": {
    enabled: true,
    content: "&8[&9Discord&8] &f{nickname}{reply_player}: &7{message}",
    replyFormat: " replying to ",
  },
  players: {
    enabled: true,
    content: "",
    embed: {
      title: "Online players ({online}/{max})",
      description: "{players}",
      color: 0x3498db,
    },
  },
};

// Written to messages.yml on first run. Keep it in sync with DEFAULT_MESSAGES.
const DEFAULT_MESSAGES_YAML = `# ==================================================
#  Lanterncord - messages.yml
#  Restart the server to apply changes
# ==================================================
#
# OPTIONS FOR EACH EVENT
#   enabled:   true or false
#   content:   plain text message
#   embed:     title, description, color, thumbnail, footer,
#              timestamp (true/false), author (name, icon)
#   container: Components V2 layout (see below)
#
# Colors: "#2ecc71" (keep the quotes) or a number such as 0x2ecc71.
#
# Plain text instead of an embed: set "embed: null" and fill in "content".
# If you delete the whole "embed" section, the default embed comes back,
# and any "content" becomes its description.
#
# PLACEHOLDERS
#   {online} {max}       Online and maximum players (all events)
#   {player} {uuid}      Player name and UUID (player events)
#   {avatar_url}         Player head image: online UUID, offline skin texture,
#                        or player name as fallback (player events)
#   {message}            Chat text (both chat directions)
#   {death_message}      death
#   {advancement} {advancement_id} {advancement_icon}
#                        advancement
#   {username}           Discord username (discord-to-minecraft)
#   {nickname}           Discord display name (discord-to-minecraft)
#   {reply_player}       Minecraft player being replied to
#   {role}               Highest role, or "Member" (discord-to-minecraft)
#   {channel} {guild}    Channel and server name (discord-to-minecraft)
#   {players}            List of online players (players)
#
# COMPONENTS V2
# Add "container" to any message sent to Discord (not discord-to-minecraft).
# It replaces "content" and "embed". Only one container per message.
# Each component is one of: text (thumbnail optional), image, or
# separator: true. Limits: 40 components, 4000 characters of text.
# With use-webhook: true, in-game chat ignores the container.
#
# join:
#   enabled: true
#   container:
#     color: "#2ecc71"
#     components:
#       - text: "**{player}** joined the server"
#         thumbnail: "{avatar_url}"
#       - separator: true
#       - text: "-# {online}/{max} online"
#       # - image: "https://example.com/banner.png"

# Sent when the server starts.
start:
  enabled: true
  content: ""
  embed:
    title: "Server started"
    color: "#2ecc71"

# Sent when the server stops.
stop:
  enabled: true
  content: ""
  embed:
    title: "Server stopped"
    color: "#e74c3c"

# Placeholders: {player} {uuid} {avatar_url} {online} {max}
join:
  enabled: true
  content: ""
  embed:
    author:
      name: "{player} joined the server "
      icon: "{avatar_url}"
    color: "#2ecc71"

# Placeholders: {player} {uuid} {avatar_url} {online} {max}
leave:
  enabled: true
  content: ""
  embed:
    author:
      name: "{player} left the server"
      icon: "{avatar_url}"
    color: "#e74c3c"

# In-game chat shown in Discord.
# Placeholders: {player} {uuid} {message} {avatar_url}
minecraft-to-discord:
  enabled: true
  content: "**{player}**: {message}"

# Placeholders: {player} {uuid} {avatar_url} {death_message}
death:
  enabled: true
  content: ""
  embed:
    author:
      name: "{player}"
      icon: "{avatar_url}"
    description: "{death_message}"
    color: "#e74c3c"

# Placeholders: {player} {uuid} {avatar_url} {advancement} {advancement_id} {advancement_icon}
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

# Discord chat shown in-game. Text only, no embed.
# Placeholders: {guild} {channel} {username} {nickname} {reply_player} {message}
# reply-format: custom text for replies; {reply_player} is optional
# Color codes use &, for example &9 (blue), &7 (gray), &f (white).
discord-to-minecraft:
  enabled: true
  reply-format: " &freplying to &e{reply_player}"
  content: "&8[&9Discord&8] &e{nickname}{reply_player}&f: &7{message}"

# Reply to !players typed in the Discord channel.
# Placeholders: {players} {online} {max}
players:
  enabled: true
  content: ""
  embed:
    title: "Online players ({online}/{max})"
    description: "{players}"
    color: "#3498db"
`;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireRecord(value: unknown, label: string): Record<string, unknown> {
  if (!isRecord(value)) throw new Error(`${label} must be a YAML mapping`);
  return value;
}

function stringField(
  record: Record<string, unknown>,
  key: string,
  fallback: string,
  label: string,
): string {
  const value = record[key];
  if (value === undefined) return fallback;
  if (typeof value !== "string") throw new Error(`${label}.${key} must be a string`);
  return value;
}

async function getDataDirectory(): Promise<any> {
  const dataDirectory = getDirectories().find(
    ([, path]: [any, string]) => path === "data",
  );
  if (!dataDirectory) {
    throw new Error("no data folder (was fs.write.data allowed?)");
  }
  return dataDirectory[0];
}

async function readFile(dir: any, name: string): Promise<string | undefined> {
  try {
    const file = await dir.openAt({}, name, {}, { read: true });
    const [stream, done] = file.readViaStream(0n);
    const bytes: number[] = [];
    for await (const chunk of stream) {
      for (const byte of chunk) {
        bytes.push(byte);
      }
    }
    await done.read();
    return decode(bytes);
  } catch (e: any) {
    if (JSON.stringify(e?.payload ?? e).includes("no-entry")) return undefined;
    throw e;
  }
}

async function createFile(dir: any, name: string, content: string): Promise<void> {
  const file = await dir.openAt({}, name, { create: true, exclusive: true }, { write: true });
  await file
    .writeViaStream([encode(content)], 0n)
    .read();
}

async function readOrCreateConfig(dir: any): Promise<Record<string, unknown>> {
  let text = await readFile(dir, "config.yml");
  if (text === undefined) {
    await createFile(dir, "config.yml", DEFAULT_CONFIG);
    text = DEFAULT_CONFIG;
  }
  const parsed: unknown = parse(text);
  if (parsed === null) return {};
  return requireRecord(parsed, "config.yml");
}

function validateConfigVersion(config: Record<string, unknown>): void {
  const version = config["config-version"];
  if (version === undefined) return;
  if (typeof version !== "number" || !Number.isInteger(version) || version < 1) {
    throw new Error("config.yml.config-version must be a positive integer");
  }
  if (version > CONFIG_VERSION) {
    logging.log(
      "warn",
      `config.yml uses version ${version}, newer than supported version ` +
      `${CONFIG_VERSION}; attempting to load known settings`,
    );
  }
}

function parseColor(value: unknown, label: string): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 0xffffff) {
    return value;
  }
  if (typeof value === "string" && /^#?[0-9a-fA-F]{6}$/.test(value)) {
    return parseInt(value.replace(/^#/, ""), 16);
  }
  throw new Error(`${label} must be a 24-bit integer or a #RRGGBB color`);
}

function parseEmbed(value: unknown, label: string): EmbedConfig | undefined {
  if (value === undefined || value === null) return undefined;
  const raw = requireRecord(value, label);
  const embed: EmbedConfig = {};
  for (const key of ["title", "description", "thumbnail", "footer"] as const) {
    const field = raw[key];
    if (field !== undefined) {
      if (typeof field !== "string") {
        throw new Error(`${label}.${key} must be a string`);
      }
      embed[key] = field;
    }
  }

  const color = parseColor(raw.color, `${label}.color`);
  if (color !== undefined) embed.color = color;

  if (raw.author !== undefined) {
    const author = requireRecord(raw.author, `${label}.author`);
    const parsedAuthor: NonNullable<EmbedConfig["author"]> = {};
    for (const key of ["name", "icon"] as const) {
      const field = author[key];
      if (field !== undefined) {
        if (typeof field !== "string") throw new Error(`${label}.author.${key} must be a string`);
        parsedAuthor[key] = field;
      }
    }
    embed.author = parsedAuthor;
  }

  if (raw.timestamp !== undefined) {
    if (typeof raw.timestamp !== "boolean") {
      throw new Error(`${label}.timestamp must be a boolean`);
    }
    embed.timestamp = raw.timestamp;
  }
  return embed;
}

function parseContainer(value: unknown, label: string): ContainerConfig | undefined {
  if (value === undefined || value === null) return undefined;
  if (Array.isArray(value)) throw new Error(`${label}: only one container is allowed, not a list`);
  const raw = requireRecord(value, label);
  const list = raw.components;
  if (!Array.isArray(list) || !list.length) throw new Error(`${label}.components must be a non-empty list`);

  const components = list.map((entry, index) => {
    const itemLabel = `${label}.components[${index}]`;
    const rawItem = requireRecord(entry, itemLabel);
    const item: ContainerItem = {};
    for (const key of ["text", "thumbnail", "image"] as const) {
      const field = rawItem[key];
      if (field === undefined) continue;
      if (typeof field !== "string") throw new Error(`${itemLabel}.${key} must be a string`);
      item[key] = field;
    }
    if (rawItem.separator === true) item.separator = true;
    const kinds = [item.text, item.image, item.separator].filter((kind) => kind !== undefined);
    if (kinds.length !== 1) throw new Error(`${itemLabel} needs exactly one of text, image or separator: true`);
    if (item.thumbnail !== undefined && item.text === undefined) {
      throw new Error(`${itemLabel}.thumbnail needs text beside it`);
    }
    return item;
  });

  const color = parseColor(raw.color, `${label}.color`);
  return color === undefined ? { components } : { color, components };
}

function parseMessages(value: unknown): MessagesConfig {
  const raw = value === null ? {} : requireRecord(value, "messages.yml");
  const messages = {} as MessagesConfig;

  for (const name of MESSAGE_EVENTS) {
    const label = `messages.yml.${name}`;
    const entry = raw[name] === undefined ? {} : requireRecord(raw[name], label);
    const defaults = DEFAULT_MESSAGES[name];
    const enabled = entry.enabled ?? defaults.enabled;
    if (typeof enabled !== "boolean") throw new Error(`${label}.enabled must be a boolean`);
    let content = stringField(entry, "content", defaults.content, label);
    const replyFormat = name === "discord-to-minecraft"
      ? stringField(
          entry,
          "reply-format",
          typeof entry["reply_format"] === "string"
            ? entry["reply_format"]
            : defaults.replyFormat ?? "",
          label,
        )
      : undefined;
    let embed: EmbedConfig | undefined;
    const container = parseContainer(entry.container, `${label}.container`);
    if (container) {
      // A container replaces both content and embed.
      messages[name] = { enabled, content: "", container, replyFormat };
      continue;
    }
    if (entry.embed === undefined && defaults.embed) {
      embed = {
        ...defaults.embed,
        author: defaults.embed.author
          ? { ...defaults.embed.author }
          : undefined,
      };
      if (content.trim()) embed.description = content;
      content = "";
    } else {
      embed = parseEmbed(entry.embed, `${label}.embed`);
    }
    messages[name] = embed === undefined
      ? { enabled, content, replyFormat }
      : { enabled, content, embed, replyFormat };
  }
  return messages;
}

const DEFAULT_TOPIC = "Online Players: {online}/{max}\nUptime: {uptime}\nTPS: {tps}";

function parseChannelIds(value: unknown): string[] {
  const list = Array.isArray(value) ? value : [value ?? ""];
  const ids = list.map((entry) => {
    if (typeof entry !== "string") throw new Error('config.yml.channel-id values must be quoted, like "123456789012345678"');
    return entry.trim();
  }).filter(Boolean);
  const unique = [...new Set(ids)];
  if (unique.length > 5) throw new Error("config.yml.channel-id supports up to 5 channels");
  return unique;
}

function parseTopic(value: unknown): Config["channelTopic"] {
  const raw: any = value ? requireRecord(value, "config.yml.channel-topic") : {};
  const interval = Number(raw["interval-seconds"] ?? 360);
  return {
    enabled: raw.enabled === true,
    intervalSeconds: Number.isFinite(interval) ? Math.max(300, interval) : 360,
    offlineText: String(raw["offline-text"] ?? "Server is offline"),
    text: String(raw.text ?? DEFAULT_TOPIC),
  };
}

function parseMentionSound(value: unknown): Config["mentionSound"] {
  const raw: any = value ? requireRecord(value, "config.yml.mention-sound") : {};
  const volume = Number(raw.volume ?? 1);
  const pitch = Number(raw.pitch ?? 1);
  return {
    enabled: raw.enabled !== false,
    sound: typeof raw.sound === "string" && raw.sound.trim()
      ? raw.sound.trim()
      : "entity.experience_orb.pickup",
    volume: Number.isFinite(volume) ? Math.max(0, Math.min(volume, 1)) : 1,
    pitch: Number.isFinite(pitch) ? Math.max(0.5, Math.min(pitch, 2)) : 1,
  };
}

export async function loadConfig(): Promise<Config> {
  const dir = await getDataDirectory();
  const rawConfig = await readOrCreateConfig(dir);
  validateConfigVersion(rawConfig);
  const botToken = stringField(rawConfig, "bot-token", "", "config.yml").trim();
  const channelIds = parseChannelIds(rawConfig["channel-id"]);
  const useWebhook = rawConfig["use-webhook"] ?? false;
  if (typeof useWebhook !== "boolean") throw new Error("config.yml.use-webhook must be true or false");
  const checkUpdates = rawConfig["check-updates"] ?? true;
  if (typeof checkUpdates !== "boolean") throw new Error("config.yml.check-updates must be true or false");
  const mentionSound = parseMentionSound(rawConfig["mention-sound"]);
  const channelTopic = parseTopic(rawConfig["channel-topic"]);
  let messagesText = await readFile(dir, "messages.yml");

  if (messagesText === undefined) {
    messagesText = DEFAULT_MESSAGES_YAML;
    await createFile(dir, "messages.yml", messagesText);
  }

  const parsedMessages: unknown = parse(messagesText);
  return {
    botToken,
    channelIds,
    useWebhook,
    checkUpdates,
    mentionSound,
    channelTopic,
    messages: parseMessages(parsedMessages),
  };
}

function encode(s: string): Uint8Array {
  const out: number[] = [];
  const encoded = encodeURIComponent(s);
  for (let i = 0; i < encoded.length; i++) {
    if (encoded[i] === "%") {
      out.push(parseInt(encoded.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      out.push(encoded.charCodeAt(i));
    }
  }
  return new Uint8Array(out);
}

function decode(bytes: number[]): string {
  const encoded = bytes
    .map((byte) => "%" + byte.toString(16).padStart(2, "0"))
    .join("");
  return decodeURIComponent(encoded);
}
