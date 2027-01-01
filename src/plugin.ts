import { Plugin, registerPlugin } from "@pumpkinmc/pumpkin-api-ts";
import { PluginMetadata } from "pumpkin:plugin/metadata@0.2.1";
import { Context } from "pumpkin:plugin/context@0.2.1";
import { Event, EventType } from "pumpkin:plugin/event@0.2.1";
import { Player } from "pumpkin:plugin/player@0.2.1";
import { Server } from "pumpkin:plugin/server@0.2.1";
import { TextComponent } from "pumpkin:plugin/text@0.2.1";
import { toString as uuidToString } from "pumpkin:plugin/uuid@0.2.1";
import type { Uuid } from "pumpkin:plugin/uuid@0.2.1";
import { cancelTask } from "pumpkin:plugin/scheduler@0.2.1";
import type { Sound } from "pumpkin:plugin/sounds@0.2.1";
// @ts-ignore -- provided by the WASI runtime
import { now as systemClockNow } from "wasi:clocks/system-clock@0.3.0";
import * as logging from "pumpkin:plugin/logging@0.2.1";
import packageMetadata from "../package.json";
import { Config, EmbedConfig, EventMessageConfig, MessageEventName, loadConfig } from "./config";
import { playerAvatarUrl } from "./avatar";
import { renderContainer } from "./container";
import { advancementIcon } from "./icons";
import { SAMPLE_TICKS, offlineTopic, startTopic, tickTopic } from "./topic";
import { DiscordEmbed, DiscordMessage, DiscordRateLimitError, ensureWebhook, getMessage, getMessages, sendAsUser, sendContainer, sendMessage, latestRelease, channelPlace, highestRole } from "./discord";

const ESCAPE_MARKDOWN = new Set(["player", "message", "death_message", "username", "nickname"]);

let config: Config | undefined;
let active = false;
let pollTask: number | undefined;
let topicTask: number | undefined;
let pollPromise: Promise<void> | undefined;
interface ChannelState { lastId?: string; loaded: boolean; error?: string; retryAtMs?: number }
const channels = new Map<string, ChannelState>();
const webhookPlayerNames = new Map<string, string>();
const pendingJoins = new Map<string, { uuid: Uuid; playerName: string; startedAtMs: number }>();
let joinTask: number | undefined;
const JOIN_SKIN_TIMEOUT_MS = 5_000;
const JOIN_SKIN_POLL_TICKS = 2;
let globalRetryAtMs = 0;

function systemClockMilliseconds(): number {
  const current = systemClockNow();
  return Number(current.seconds) * 1000 + Number(current.nanoseconds) / 1_000_000;
}

function escapeDiscordMarkdown(value: string): string {
  return value.replace(/([\\*~`|>\[\]()])/g, "\\$1");
}

function format(template: string, values: Record<string, string>): string {
  return template.replace(/\{([a-z_]+)\}/gi, (placeholder, key: string) => {
    if (!Object.prototype.hasOwnProperty.call(values, key)) {
      return placeholder;
    }

    const value = values[key];
    return ESCAPE_MARKDOWN.has(key) ? escapeDiscordMarkdown(value) : value;
  });
}

function serverValues(server: Server): Record<string, string> {
  return {
    online: String(server.getPlayerCount()),
    max: String(server.getMaxPlayers()),
  };
}

function playerValues(server: Server, player: Player): Record<string, string> {
  const uuid = uuidToString(player.getId());
  const playerName = player.getName();
  let avatarUrl = `https://mc-heads.net/avatar/${uuid}`;
  try {
    avatarUrl = playerAvatarUrl(server.isOnlineMode(), uuid, playerName, player.getSkin()?.value);
  } catch {
    // Avatar lookup must never prevent the message from being sent.
    avatarUrl = `https://mc-heads.net/avatar/${playerName}`;
  }
  return {
    ...serverValues(server),
    player: playerName,
    uuid,
    avatar_url: avatarUrl,
  };
}

async function pollPendingJoins(server: Server): Promise<void> {
  const now = systemClockMilliseconds();
  for (const [id, pending] of pendingJoins) {
    const player = server.getPlayerByUuid(pending.uuid);
    let avatarUrl: string | undefined;
    if (player) {
      try {
        const onlineMode = server.isOnlineMode();
        const skinValue = player.getSkin()?.value;
        if (onlineMode || skinValue || now - pending.startedAtMs >= JOIN_SKIN_TIMEOUT_MS) {
          avatarUrl = playerAvatarUrl(onlineMode, id, pending.playerName, skinValue);
        }
      } catch {
        if (now - pending.startedAtMs >= JOIN_SKIN_TIMEOUT_MS) {
          avatarUrl = `https://mc-heads.net/avatar/${pending.playerName}`;
        }
      }
    }
    if (!player || now - pending.startedAtMs >= JOIN_SKIN_TIMEOUT_MS) {
      avatarUrl ??= `https://mc-heads.net/avatar/${pending.playerName}`;
    }
    if (avatarUrl === undefined) continue;

    pendingJoins.delete(id);
    await dispatchMessage("join", {
      ...serverValues(server),
      player: pending.playerName,
      uuid: id,
      avatar_url: avatarUrl,
    });
  }
}

function renderEmbed(
  embed: EmbedConfig | undefined,
  values: Record<string, string>,
): DiscordEmbed | undefined {
  if (!embed) return undefined;

  const rendered: DiscordEmbed = {};
  if (embed.title !== undefined) rendered.title = format(embed.title, values);
  if (embed.description !== undefined) rendered.description = format(embed.description, values);
  if (embed.color !== undefined) rendered.color = embed.color;
  if (embed.author) {
    const name = embed.author.name === undefined ? "" : format(embed.author.name, values);
    if (name) {
      rendered.author = { name };
      if (embed.author.icon !== undefined) {
        rendered.author.icon_url = format(embed.author.icon, values);
      }
    }
  }
  if (embed.thumbnail !== undefined) {
    rendered.thumbnail = { url: format(embed.thumbnail, values) };
  }
  if (embed.footer !== undefined) rendered.footer = { text: format(embed.footer, values) };

  if (embed.timestamp) {
    const instant = systemClockNow();
    const milliseconds =
      Number(instant.seconds) * 1000 +
      Math.floor(instant.nanoseconds / 1_000_000);
    rendered.timestamp = new Date(milliseconds).toISOString();
  }

  const hasDisplayableContent =
    rendered.title ||
    rendered.description ||
    rendered.author ||
    rendered.thumbnail ||
    rendered.footer;
  if (!hasDisplayableContent) {
    return undefined;
  }
  return rendered;
}

function playerList(server: Server): string {
  const names = server.getAllPlayers().map((player) => escapeDiscordMarkdown(player.getName()));
  if (!names.length) return "No players online.";
  return names
    .sort((left, right) => left.localeCompare(right))
    .map((name, index) => `${index + 1}. ${name}`)
    .join("\n");
}

function minecraftSafe(value: string): string {
  return Array.from(value.replace(/§/g, "").replace(/&/g, "＆")).slice(0, 256).join("");
}

function consoleSafe(value: string): string {
  return value
    .replace(/&[0-9a-fk-or]/gi, "")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .trim();
}

function playMentionSound(player: Player, selectedConfig: Config): void {
  if (!selectedConfig.mentionSound.enabled) return;
  const pumpkinSound = selectedConfig.mentionSound.sound
    .replace(/\./g, "-")
    .replace(/_/g, "-");
  player.playSound(
    pumpkinSound as Sound,
    "master",
    selectedConfig.mentionSound.volume,
    selectedConfig.mentionSound.pitch,
  );
}

const CHAT_COOLDOWN_SECONDS = 2;
const PLAYERS_COOLDOWN_SECONDS = 30;
const lastUse = new Map<string, number>();

function allow(key: string, gap: number): boolean {
  const time = Number(systemClockNow().seconds);
  if (time - (lastUse.get(key) ?? 0) < gap) return false;
  lastUse.set(key, time);
  return true;
}

async function checkForUpdate(): Promise<void> {
  try {
    const latest = await latestRelease();
    const latestParts = latest.trim().replace(/^v/i, "").split(/[+-]/, 1)[0].split(".");
    const currentParts = packageMetadata.version.trim().replace(/^v/i, "").split(/[+-]/, 1)[0].split(".");
    const validVersion = (parts: string[]) =>
      parts.length === 3 && parts.every((part) => /^\d+$/.test(part));
    let isNewer = false;
    if (validVersion(latestParts) && validVersion(currentParts)) {
      for (let index = 0; index < 3; index++) {
        const latestPart = Number(latestParts[index]);
        const currentPart = Number(currentParts[index]);
        if (latestPart !== currentPart) {
          isNewer = latestPart > currentPart;
          break;
        }
      }
    }
    if (isNewer) {
      logging.log("warn", `New LanternCord version ${latest} is available! You are using ${packageMetadata.version}. Update here: https://github.com/hirzidevs/lanterncord/releases/latest`);
    }
  } catch (e) {
    logging.log("debug", `Update check failed: ${String(e)}`);
  }
}

async function dispatchMessage(
  name: MessageEventName,
  values: Record<string, string>,
  selectedConfig = config,
  targets = selectedConfig?.channelIds ?? [],
  replyToMessageId?: string,
): Promise<void> {
  if (!selectedConfig?.botToken) return;
  const message: EventMessageConfig = selectedConfig.messages[name];
  if (!message.enabled) return;
  for (const channelId of targets) {
    await sendToChannel(channelId, name, message, values, selectedConfig, replyToMessageId);
  }
}

async function sendToChannel(
  channelId: string,
  name: MessageEventName,
  message: EventMessageConfig,
  values: Record<string, string>,
  selectedConfig: Config,
  replyToMessageId?: string,
): Promise<void> {
  if (name === "minecraft-to-discord" && selectedConfig.useWebhook) {
    try {
      const status = await sendAsUser(
        selectedConfig.botToken,
        channelId,
        values.player,
        values.avatar_url,
        escapeDiscordMarkdown(values.message),
      );
      if (status >= 200 && status < 300) return;
      logging.log("warn", `Discord webhook returned HTTP ${status}, sending as the bot instead`);
    } catch (e) {
      logging.log("warn", `Discord webhook failed, sending as the bot instead: ${String(e)}`);
    }
  }
  try {
    let status: number;
    if (message.container) {
      const container = renderContainer(message.container, (template) => format(template, values));
      if (!container) return;
      status = await sendContainer(selectedConfig.botToken, channelId, container, replyToMessageId);
    } else {
      const content = format(message.content, values);
      const embed = renderEmbed(message.embed, values);
      if (!content.trim() && !embed) return;
      status = await sendMessage(selectedConfig.botToken, channelId, content, embed, replyToMessageId);
    }
    if (status < 200 || status >= 300) {
      logging.log("warn", `Discord bot returned HTTP ${status}`);
    }
  } catch (e) {
    logging.log("error", `Discord bot request failed: ${String(e)}`);
  }
}

function isReadableDeathMessage(message: string): boolean {
  return Boolean(message) && !/(?:^|[\s:])(?:death|entity|message)\.[a-z0-9_.]+/i.test(message);
}

function deathMessageText(playerName: string, componentText: string): string {
  const text = componentText.replace(/\s+/g, " ").trim();
  if (!isReadableDeathMessage(text)) return `${playerName} died`;
  if (text.toLowerCase().includes(playerName.toLowerCase())) return text;
  return `${playerName} died: ${text}`;
}

function readableAdvancementName(id: string): string {
  const path = id.slice(id.indexOf(":") + 1);
  const tail = path.slice(path.lastIndexOf("/") + 1);
  return tail.replace(/[_-]+/g, " ").replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
}

function sanitizeDiscordName(name: string): string {
  return name.replace(/[\u0000-\u001f\u007f]/g, "").slice(0, 32);
}

function stripDiscordMarkdownName(name: string): string {
  return sanitizeDiscordName(name)
    .replace(/\*\*|\*|~~|__|_|`/g, "")
    .trim();
}

function minecraftPlayerFromDiscordMessage(message: DiscordMessage | null | undefined): string {
  if (!message) return "";

  if (!message.author.bot && !message.webhook_id) return "";

  const embedName = message.embeds?.[0]?.author?.name;
  if (embedName) return stripDiscordMarkdownName(embedName);

  const content = message.content.trim();
  const separator = content.indexOf(": ");
  if (separator > 0) {
    return stripDiscordMarkdownName(content.slice(0, separator));
  }
  return "";
}

function replyTargetFromDiscordMessage(message: DiscordMessage | null | undefined): string {
  if (!message) return "";

  const minecraftPlayer = minecraftPlayerFromDiscordMessage(message);
  if (minecraftPlayer) return minecraftPlayer;

  if (!message.author.bot && !message.webhook_id) {
    return sanitizeDiscordName(
      message.member?.nick ||
      message.author.global_name ||
      message.author.username,
    );
  }
  return "";
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function mentionedMinecraftPlayers(server: Server, content: string): Player[] {
  return server.getAllPlayers().filter((player) => {
    const name = player.getName();
    const pattern = new RegExp(
      `(^|[^A-Za-z0-9_.-])@${escapeRegex(name)}(?=$|[^A-Za-z0-9_.-])`,
      "i",
    );
    return pattern.test(content);
  });
}

function validMessage(message: DiscordMessage): boolean {
  return Boolean(
    message &&
    typeof message.id === "string" &&
    typeof message.content === "string" &&
    message.author &&
    typeof message.author.username === "string",
  );
}

async function pollDiscord(server: Server): Promise<void> {
  const selectedConfig = config;
  if (!active || !selectedConfig?.botToken) return;
  if (systemClockMilliseconds() < globalRetryAtMs) return;
  for (const channelId of selectedConfig.channelIds) {
    if (!active || config !== selectedConfig) return;
    if (systemClockMilliseconds() < globalRetryAtMs) return;
    await pollChannel(server, selectedConfig, channelId);
  }
}

async function pollChannel(server: Server, selectedConfig: Config, channelId: string): Promise<void> {
  const state = channels.get(channelId) ?? { loaded: false };
  channels.set(channelId, state);
  const now = systemClockMilliseconds();
  if (state.retryAtMs !== undefined) {
    if (now < state.retryAtMs) return;
    state.retryAtMs = undefined;
  }
  try {
    const messages = await getMessages(selectedConfig.botToken, channelId, state.lastId);
    if (!active || config !== selectedConfig) return;
    state.error = undefined;
    const ordered = messages.filter(validMessage).sort((left, right) => {
      const leftId = BigInt(left.id);
      const rightId = BigInt(right.id);
      if (leftId < rightId) return -1;
      if (leftId > rightId) return 1;
      return 0;
    });

    if (!state.loaded) {
      state.loaded = true;
      if (ordered.length) state.lastId = ordered[ordered.length - 1].id;
      return;
    }

    for (const message of ordered) {
      if (!active || config !== selectedConfig) return;
      if (state.lastId !== undefined && BigInt(message.id) <= BigInt(state.lastId)) continue;
      state.lastId = message.id;
      if (message.webhook_id || message.author.bot) {
        webhookPlayerNames.set(
          message.id,
          minecraftPlayerFromDiscordMessage(message) ||
          stripDiscordMarkdownName(message.author.username),
        );
      } else {
        webhookPlayerNames.set(
          message.id,
          stripDiscordMarkdownName(message.member?.nick || message.author.global_name || message.author.username),
        );
      }
      if (message.author.bot || message.webhook_id) continue;
      const hasAttachments = Boolean(message.attachments?.length);
      if (!message.content.trim() && !hasAttachments) continue;

      const username = sanitizeDiscordName(message.author.username);
      const nickname = sanitizeDiscordName(message.member?.nick || message.author.global_name || username);
      let content = message.content.replace(/[\u0000-\u001f\u007f]/g, " ").trim();
      for (const mention of message.mentions ?? []) {
        const mentionName = sanitizeDiscordName(
          mention.global_name || mention.username,
        );
        content = content
          .replace(new RegExp(`<@!?${escapeRegex(mention.id)}>`, "g"), `@${mentionName}`);
      }
      const mentionedPlayers = mentionedMinecraftPlayers(server, content);
      const referencedMessage = message.referenced_message;
      const referencedMessageId = referencedMessage?.id ?? message.message_reference?.message_id;
      let replyPlayer =
        replyTargetFromDiscordMessage(referencedMessage) ||
        (referencedMessageId ? webhookPlayerNames.get(referencedMessageId) ?? "" : "");
      if (!replyPlayer && referencedMessageId) {
        try {
          const targetMessage = await getMessage(selectedConfig.botToken, channelId, referencedMessageId);
          replyPlayer = replyTargetFromDiscordMessage(targetMessage);
          if (replyPlayer) {
            webhookPlayerNames.set(referencedMessageId, replyPlayer);
          }
        } catch (e) {
          logging.log("debug", `Could not resolve replied-to Discord message: ${String(e)}`);
        }
      }
      const values = {
        ...serverValues(server),
        message: content,
        username,
        nickname,
        reply_player: replyPlayer,
      };
      const command = content.toLowerCase();
      if (command === "!players") {
        if (selectedConfig.messages.players.enabled) {
          if (allow(`players:${channelId}`, PLAYERS_COOLDOWN_SECONDS)) {
            await dispatchMessage(
              "players",
              { ...serverValues(server), players: playerList(server) },
              selectedConfig,
              [channelId],
              message.id,
            );
          }
          continue;
        }
      }

      const eventMessage = selectedConfig.messages["discord-to-minecraft"];
      if (!eventMessage.enabled) continue;
      let place = { channel: channelId, guild: "Discord", guildId: "" };
      if (/\{(channel|guild|role)\}/.test(eventMessage.content)) {
        try {
          place = await channelPlace(selectedConfig.botToken, channelId);
        } catch (e) {
          logging.log("debug", `Could not read the channel or server name: ${String(e)}`);
        }
      }
      let role = "";
      if (place.guildId && eventMessage.content.includes("{role}")) {
        try {
          role = await highestRole(selectedConfig.botToken, place.guildId, message.author.id);
        } catch (e) {
          logging.log("debug", `Could not read the user's role: ${String(e)}`);
        }
      }
      // Not format(): Discord Markdown escaping does not belong in-game.
      const replyFormat = eventMessage.replyFormat ?? " replying to ";
      const replyPlayerText = replyPlayer
        ? replyFormat.includes("{reply_player}")
          ? replyFormat.replace(/\{reply_player\}/gi, minecraftSafe(replyPlayer))
          : `${replyFormat}${minecraftSafe(replyPlayer)}`
        : "";
      const inGame: Record<string, string> = {
        ...values,
        channel: minecraftSafe(place.channel),
        guild: minecraftSafe(place.guild),
        role: minecraftSafe(role || "Member"),
        message: minecraftSafe(content),
        username: minecraftSafe(username),
        nickname: minecraftSafe(nickname),
        reply_player: replyPlayerText,
        reply_player_text: replyPlayerText,
      };
      const rendered = eventMessage.content.replace(/\{([a-z_]+)\}/gi, (all, key: string) =>
        Object.prototype.hasOwnProperty.call(inGame, key) ? inGame[key] : all);
      const messageMarker = "\u0000";
      let markerInserted = false;
      const renderedWithMessageMarker = eventMessage.content.replace(/\{([a-z_]+)\}/gi, (all, key: string) => {
        if (key.toLowerCase() === "message" && !markerInserted) {
          markerInserted = true;
          return messageMarker;
        }
        return Object.prototype.hasOwnProperty.call(inGame, key) ? inGame[key] : all;
      });
      const imageAttachments = (message.attachments ?? []).filter((attachment) =>
        attachment.content_type?.toLowerCase().startsWith("image/") ||
        /\.(png|jpe?g|gif|webp|bmp)$/i.test(attachment.filename),
      );
      if (rendered.trim() || imageAttachments.length) {
        const attachmentLabels = imageAttachments.map((attachment) =>
          `[${minecraftSafe(attachment.filename)}]`,
        ).join(" ");
        const markerIndex = renderedWithMessageMarker.indexOf(messageMarker);
        const consoleText = imageAttachments.length && markerIndex >= 0
          ? `${renderedWithMessageMarker.slice(0, markerIndex)}${attachmentLabels}${message.content.trim() ? ` ${message.content.trim()}` : ""}${renderedWithMessageMarker.slice(markerIndex + messageMarker.length)}`
          : message.content.trim()
            ? `${attachmentLabels ? `${attachmentLabels} ` : ""}${message.content.trim()}`
            : attachmentLabels;
        logging.log("info", consoleSafe(consoleText));
        const component = TextComponent.text("");
        if (imageAttachments.length && markerIndex >= 0) {
          const prefix = renderedWithMessageMarker.slice(0, markerIndex);
          const suffix = renderedWithMessageMarker.slice(markerIndex + messageMarker.length);
          if (prefix) component.addChild(TextComponent.fromLegacyStringWithCode(prefix, "&"));
          imageAttachments.forEach((attachment, index) => {
            if (index > 0) component.addChild(TextComponent.text(" "));
            const label = TextComponent.text(`[${attachment.filename}]`);
            label.underlined(true);
            label.clickOpenUrl(attachment.url);
            component.addChild(label);
          });
          if (message.content.trim()) {
            component.addChild(TextComponent.text(" "));
            component.addChild(TextComponent.fromLegacyStringWithCode(inGame.message, "&"));
          }
          if (suffix) component.addChild(TextComponent.fromLegacyStringWithCode(suffix, "&"));
        } else if (imageAttachments.length) {
          component.addChild(TextComponent.fromLegacyStringWithCode(rendered, "&"));
          if (rendered.trim()) component.addChild(TextComponent.text(" "));
          imageAttachments.forEach((attachment, index) => {
            if (index > 0) component.addChild(TextComponent.text(" "));
            const label = TextComponent.text(`[${attachment.filename}]`);
            label.underlined(true);
            label.clickOpenUrl(attachment.url);
            component.addChild(label);
          });
        }
        if (!imageAttachments.length && message.content.trim()) {
          component.addChild(
            TextComponent.fromLegacyStringWithCode(
              rendered,
              "&",
            ),
          );
        }
        for (const player of server.getAllPlayers()) {
          player.sendSystemMessage(component, false);
          if (
            replyPlayer &&
            player.getName().toLowerCase() === replyPlayer.toLowerCase()
          ) {
            playMentionSound(player, selectedConfig);
          } else if (
            mentionedPlayers.some((mentioned) =>
              mentioned.getName().toLowerCase() === player.getName().toLowerCase()
            )
          ) {
            playMentionSound(player, selectedConfig);
          }
        }
      }
    }
  } catch (e) {
    if (e instanceof DiscordRateLimitError) {
      const retryAtMs = systemClockMilliseconds() + e.retryAfterMs;
      if (e.global) {
        globalRetryAtMs = Math.max(globalRetryAtMs, retryAtMs);
      } else {
        state.retryAtMs = retryAtMs;
      }
      const message = `Discord rate limited channel ${channelId}; retrying in ${e.retryAfterMs} ms${e.global ? " (global; pausing all channels)" : ""}`;
      if (message !== state.error) logging.log("warn", message);
      state.error = message;
      return;
    }
    const message = String(e);
    if (message !== state.error) { logging.log("error", `Discord polling failed for channel ${channelId}: ${message}`); }
    state.error = message;
  }
}

async function pollAndTrack(server: Server): Promise<void> {
  if (pollPromise) return pollPromise;
  const current = pollDiscord(server);
  pollPromise = current;
  try {
    await current;
  } finally {
    if (pollPromise === current) pollPromise = undefined;
  }
}

class LanternCord extends Plugin {
  metadata(): PluginMetadata {
    return {
      name: packageMetadata.name,
      version: packageMetadata.version,
      authors: [packageMetadata.author],
      description: packageMetadata.description,
      dependencies: [],
      permissions: ["http.outbound", "fs.write.data"],
    };
  }

  private async applyConfig(nextConfig: Config): Promise<void> {
    active = false;
    if (pollTask !== undefined) {
      cancelTask(pollTask);
      pollTask = undefined;
    }
    if (topicTask !== undefined) {
      cancelTask(topicTask);
      topicTask = undefined;
    }
    const inFlight = pollPromise;
    if (inFlight) await inFlight;

    channels.clear();
    globalRetryAtMs = 0;
    config = nextConfig;

    if (!nextConfig.botToken || !nextConfig.channelIds.length) return;
    active = true;
    if (nextConfig.useWebhook) {
      for (const channelId of nextConfig.channelIds) {
        try {
          await ensureWebhook(nextConfig.botToken, channelId);
        } catch (e) {
          logging.log("warn", `Could not set up the webhook for channel ${channelId}: ${String(e)}`);
        }
      }
    }
    pollTask = this.scheduleRepeatingTask(1, 40, pollAndTrack);
    if (nextConfig.channelTopic.enabled) {
      startTopic();
      topicTask = this.scheduleRepeatingTask(SAMPLE_TICKS, SAMPLE_TICKS, (server) => tickTopic(server, nextConfig));
    }
  }

  private registerEvents(ctx: Context): void {
    const on = (
      type: EventType,
      handler: (server: Server, event: Event) => Promise<void>,
    ) => this.registerEvent(ctx, type, handler, "normal", false);

    on("player-join", async (server, event) => {
      const { player } = event.getPlayerJoin();
      const uuid = player.getId();
      const id = uuidToString(uuid);
      pendingJoins.set(id, {
        uuid,
        playerName: player.getName(),
        startedAtMs: systemClockMilliseconds(),
      });
      if (joinTask === undefined) {
        joinTask = this.scheduleRepeatingTask(
          JOIN_SKIN_POLL_TICKS,
          JOIN_SKIN_POLL_TICKS,
          pollPendingJoins,
        );
      }
    });

    on("player-leave", async (server, event) => {
      const { player } = event.getPlayerLeave();
      await dispatchMessage("leave", playerValues(server, player));
    });

    on("player-chat", async (server, event) => {
      const { player, message, cancelled } = event.getPlayerChat();
      if (cancelled) return;
      if (!allow(`chat:${uuidToString(player.getId())}`, CHAT_COOLDOWN_SECONDS)) return;
      await dispatchMessage("minecraft-to-discord", { ...playerValues(server, player), message });
    });

    on("player-death", async (server, event) => {
      const { player, deathMessage, cancelled } = event.getPlayerDeath();
      if (cancelled) return;
      const playerName = player.getName();
      const values = playerValues(server, player);
      values.death_message = deathMessageText(playerName, deathMessage.getText());
      await dispatchMessage("death", values);
    });

    on("player-advancement-done", async (server, event) => {
      const { player, advancementId, cancelled } = event.getPlayerAdvancementDone();
      if (cancelled || advancementId.split(":").pop()?.startsWith("recipes/")) return;
      const advancementInfo = server.getAdvancement(advancementId);
      const display = advancementInfo?.display;
      if (display?.announceToChat === false) return;
      const titleText = display?.title.getText().trim();
      const advancement =
        titleText && !/^advancements\.[a-z0-9_.]+$/i.test(titleText)
          ? titleText
          : readableAdvancementName(advancementId);
      await dispatchMessage("advancement", {
        ...playerValues(server, player),
        advancement,
        advancement_id: advancementId,
        advancement_icon: advancementIcon(advancementId),
      });
    });
  }

  async onLoad(ctx: Context): Promise<void> {
    await super.onLoad(ctx);
    config = undefined;
    active = false;

    this.registerEvents(ctx);

    try {
      const nextConfig = await loadConfig();
      await this.applyConfig(nextConfig);
      if (nextConfig.checkUpdates) await checkForUpdate();
      if (active) {
        await dispatchMessage("start", serverValues(ctx.getServer()));
      } else {
        logging.log("warn", "Set bot-token and channel-id in plugins/data/lanterncord/config.yml, then restart the server");
      }
    } catch (e) {
      logging.log("error", `Could not load LanternCord configuration: ${String(e)}`);
    }
    logging.log("info", "LanternCord loaded");
  }

  async onUnload(ctx: Context): Promise<void> {
    const wasActive = active;
    active = false;
    if (joinTask !== undefined) {
      cancelTask(joinTask);
      joinTask = undefined;
    }
    pendingJoins.clear();
    if (pollTask !== undefined) {
      cancelTask(pollTask);
      pollTask = undefined;
    }
    if (topicTask !== undefined) {
      cancelTask(topicTask);
      topicTask = undefined;
    }
    const inFlight = pollPromise;
    if (inFlight) await inFlight;
    if (wasActive && config?.channelTopic.enabled) await offlineTopic(config);
    if (wasActive && config) await dispatchMessage("stop", serverValues(ctx.getServer()));
    await super.onUnload(ctx);
  }
}

registerPlugin(new LanternCord());
export * from "@pumpkinmc/pumpkin-api-ts";
