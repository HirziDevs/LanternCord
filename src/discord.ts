// @ts-ignore -- provided by the WASI runtime
import { send } from "wasi:http/client@0.3.0";
// @ts-ignore -- provided by the WASI runtime
import { now } from "wasi:clocks/system-clock@0.3.0";
// @ts-ignore -- provided by the WASI runtime
import { Fields, Request, Response } from "wasi:http/types@0.3.0";

const USER_AGENT = "LanternCord/0.2";

function encodeUtf8(value: string): Uint8Array {
  const bytes: number[] = [];
  for (const character of value) {
    const codePoint = character.codePointAt(0)!;

    if (codePoint < 0x80) {
      bytes.push(codePoint);
    } else if (codePoint < 0x800) {
      bytes.push(0xc0 | (codePoint >> 6), 0x80 | (codePoint & 63));
    } else if (codePoint < 0x10000) {
      bytes.push(
        0xe0 | (codePoint >> 12),
        0x80 | ((codePoint >> 6) & 63),
        0x80 | (codePoint & 63),
      );
    } else {
      bytes.push(
        0xf0 | (codePoint >> 18),
        0x80 | ((codePoint >> 12) & 63),
        0x80 | ((codePoint >> 6) & 63),
        0x80 | (codePoint & 63),
      );
    }
  }
  return new Uint8Array(bytes);
}

function decodeUtf8(bytes: number[]): string {
  const encoded = bytes
    .map((byte) => "%" + byte.toString(16).padStart(2, "0"))
    .join("");
  return decodeURIComponent(encoded);
}

async function request(
  token: string,
  method: "get" | "post" | "patch",
  path: string,
  payload?: unknown,
): Promise<{ status: number; body: string }> {
  const requestBody = payload === undefined ? undefined : encodeUtf8(JSON.stringify(payload));
  const requestHeaders: [string, Uint8Array][] = [
    ["authorization", encodeUtf8(`Bot ${token}`)],
    ["user-agent", encodeUtf8(USER_AGENT)],
  ];
  if (requestBody) {
    requestHeaders.push(["content-type", encodeUtf8("application/json")]);
    requestHeaders.push(["content-length", encodeUtf8(String(requestBody.length))]);
  }

  const headers = Fields.fromList(requestHeaders);
  const [request] = Request.new(
    headers,
    requestBody ? [requestBody] : undefined,
    Promise.resolve({ tag: "ok", val: null }),
    undefined,
  );
  request.setMethod({ tag: method });
  request.setScheme({ tag: "HTTPS" });
  request.setAuthority("discord.com");
  request.setPathWithQuery(`/api/v10${path}`);

  const response = await send(request);
  const status = response.getStatusCode();
  const [bodyStream, bodyCompletion] = Response.consumeBody(
    response,
    Promise.resolve({ tag: "ok", val: null }),
  );
  const bytes: number[] = [];
  for await (const chunk of bodyStream) {
    for (const byte of chunk) {
      bytes.push(byte);
    }
  }
  const bodyResult = await bodyCompletion.read();
  if (bodyResult.tag === "err") {
    throw new Error(`Discord response body failed: ${JSON.stringify(bodyResult.val)}`);
  }
  return { status, body: decodeUtf8(bytes) };
}

export interface DiscordMessage {
  id: string;
  content: string;
  author: { id: string; username: string; global_name?: string | null; bot?: boolean };
  member?: { nick?: string | null } | null;
  webhook_id?: string;
  embeds?: Array<{ author?: { name?: string } }>;
  referenced_message?: DiscordMessage | null;
  message_reference?: { message_id?: string } | null;
  mentions?: Array<{ id: string; username: string; global_name?: string | null }>;
  attachments?: Array<{ id: string; filename: string; url: string; proxy_url?: string; content_type?: string }>;
}

export class DiscordRateLimitError extends Error {
  constructor(
    readonly retryAfterMs: number,
    readonly global: boolean,
  ) {
    super(`Discord rate limited this request for ${retryAfterMs} ms`);
    this.name = "DiscordRateLimitError";
  }
}

export interface DiscordEmbed {
  title?: string;
  description?: string;
  color?: number;
  author?: { name: string; icon_url?: string };
  thumbnail?: { url: string };
  footer?: { text: string };
  timestamp?: string;
}

function truncate(value: string, limit: number): string {
  return Array.from(value).slice(0, limit).join("");
}

function normalizeEmbed(embed: DiscordEmbed): DiscordEmbed {
  const result: DiscordEmbed = {};
  let remaining = 6000;
  const addText = (
    key: "title" | "description" | "footer",
    value: string | undefined,
    max: number,
  ) => {
    if (value === undefined) return;
    const text = truncate(value, Math.min(max, remaining));
    remaining -= Array.from(text).length;
    if (!text) return;
    if (key === "title") result.title = text;
    else if (key === "description") result.description = text;
    else result.footer = { text };
  };

  addText("title", embed.title, 256);
  addText("description", embed.description, 4096);
  if (embed.author) {
    const name = truncate(embed.author.name, Math.min(256, remaining));
    remaining -= Array.from(name).length;
    if (name) result.author = { name };
  }
  addText("footer", embed.footer?.text, 2048);

  if (
    embed.color !== undefined &&
    Number.isInteger(embed.color) &&
    embed.color >= 0 &&
    embed.color <= 0xffffff
  ) {
    result.color = embed.color;
  }

  const safeUrl = (url: string | undefined): string | undefined => {
    if (url === undefined || url.includes("{")) return undefined;
    const limited = truncate(url, 2048);
    if (!/^https?:\/\/\S+$/i.test(limited)) {
      throw new Error("Embed image URLs must use HTTP or HTTPS");
    }
    return limited;
  };
  if (embed.author) {
    const iconUrl = safeUrl(embed.author.icon_url);
    if (result.author && iconUrl) result.author.icon_url = iconUrl;
  }
  const thumbnailUrl = safeUrl(embed.thumbnail?.url);
  if (thumbnailUrl) result.thumbnail = { url: thumbnailUrl };
  if (embed.timestamp) result.timestamp = embed.timestamp;
  return result;
}

export async function sendMessage(
  token: string,
  channelId: string,
  content: string,
  embed?: DiscordEmbed,
  replyToMessageId?: string,
): Promise<number> {
  const normalizedEmbed = embed ? normalizeEmbed(embed) : undefined;
  const expandedMentions = await expandDiscordMentions(token, channelId, content);
  const normalizedContent = truncate(expandedMentions.content, 2000);
  const hasEmbedContent =
    normalizedEmbed !== undefined &&
    Boolean(
      normalizedEmbed.title ||
      normalizedEmbed.description ||
      normalizedEmbed.author ||
      normalizedEmbed.thumbnail ||
      normalizedEmbed.footer,
    );
  if (!normalizedContent && !hasEmbedContent) {
    throw new Error("Discord message needs content or an embed with displayable text");
  }

  const payload: Record<string, unknown> = {
    content: normalizedContent,
    allowed_mentions: {
      parse: [],
      users: expandedMentions.userIds,
    },
  };
  if (hasEmbedContent) payload.embeds = [normalizedEmbed];
  if (replyToMessageId) {
    payload.message_reference = {
      message_id: replyToMessageId,
      channel_id: channelId,
      fail_if_not_exists: false,
    };
  }
  const messagePath = `/channels/${encodeURIComponent(channelId)}/messages`;
  const result = await request(token, "post", messagePath, payload);
  return result.status;
}

export async function sendContainer(
  token: string,
  channelId: string,
  container: object,
  replyToMessageId?: string,
): Promise<number> {
  const path = `/channels/${encodeURIComponent(channelId)}/messages`;
  const payload: Record<string, unknown> = {
    flags: 1 << 15, // IS_COMPONENTS_V2
    components: [container],
    allowed_mentions: { parse: [] },
  };
  if (replyToMessageId) {
    payload.message_reference = {
      message_id: replyToMessageId,
      channel_id: channelId,
      fail_if_not_exists: false,
    };
  }
  const result = await request(token, "post", path, payload);
  return result.status;
}

export async function getMessages(
  token: string,
  channelId: string,
  after?: string,
): Promise<DiscordMessage[]> {
  const query = after
    ? `?after=${encodeURIComponent(after)}&limit=100`
    : "?limit=100";
  const messagePath = `/channels/${encodeURIComponent(channelId)}/messages${query}`;
  const result = await request(token, "get", messagePath);
  if (result.status === 429) {
    let retryAfterMs = 1000;
    let global = false;
    try {
      const rateLimit = JSON.parse(result.body) as { retry_after?: unknown; global?: unknown };
      const retryAfter = Number(rateLimit.retry_after);
      if (Number.isFinite(retryAfter) && retryAfter >= 0) {
        retryAfterMs = Math.ceil(retryAfter * 1000);
      }
      global = rateLimit.global === true;
    } catch {
      // Malformed 429 bodies still receive a short delay to avoid retrying every poll tick.
    }
    throw new DiscordRateLimitError(retryAfterMs, global);
  }
  if (result.status < 200 || result.status >= 300) {
    throw new Error(`Discord API returned HTTP ${result.status}`);
  }

  const messages: unknown = JSON.parse(result.body);
  if (!Array.isArray(messages)) throw new Error("Discord returned an invalid messages response");
  return messages as DiscordMessage[];
}

export async function getMessage(
  token: string,
  channelId: string,
  messageId: string,
): Promise<DiscordMessage | undefined> {
  const messagePath = `/channels/${encodeURIComponent(channelId)}/messages/${encodeURIComponent(messageId)}`;
  const result = await request(token, "get", messagePath);
  if (result.status === 404) return undefined;
  if (result.status < 200 || result.status >= 300) {
    throw new Error(`Discord API returned HTTP ${result.status}`);
  }
  return JSON.parse(result.body) as DiscordMessage;
}

const webhooks = new Map<string, string>();
type Place = { channel: string; guild: string; guildId: string };
const channelPlaces = new Map<string, Place>();
const discordMembers = new Map<string, Array<{ id: string; names: string[] }>>();

export async function channelPlace(token: string, channelId: string): Promise<Place> {
  const cached = channelPlaces.get(channelId);
  if (cached) return cached;
  const channel = await apiJson(token, "get", `/channels/${encodeURIComponent(channelId)}`);
  const guild = await apiJson(token, "get", `/guilds/${encodeURIComponent(channel.guild_id)}`);
  const place = { channel: String(channel.name), guild: String(guild.name), guildId: String(channel.guild_id) };
  channelPlaces.set(channelId, place);
  return place;
}

async function expandDiscordMentions(
  token: string,
  channelId: string,
  content: string,
): Promise<{ content: string; userIds: string[] }> {
  let place: Place;
  try {
    place = await channelPlace(token, channelId);
  } catch {
    return { content, userIds: [] };
  }

  let members = discordMembers.get(place.guildId);
  if (!members) {
    const guild = `/guilds/${encodeURIComponent(place.guildId)}`;
    const response: any[] = await apiJson(token, "get", `${guild}/members?limit=1000`);
    members = response.map((member: any) => ({
      id: String(member.user.id),
      names: [...new Set([
        member.nick,
        member.user.global_name,
        member.user.username,
      ].filter((name: unknown): name is string => typeof name === "string" && name.length > 0))],
    }));
    discordMembers.set(place.guildId, members);
  }

  let expanded = content;
  const userIds: string[] = [];
  const aliases = members.flatMap((member) =>
    member.names.map((name) => ({ id: member.id, name })),
  ).sort((left, right) => right.name.length - left.name.length);
  for (const alias of aliases) {
    const escapedName = alias.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const pattern = new RegExp(`(^|[^A-Za-z0-9_.-])@${escapedName}(?=$|[^A-Za-z0-9_.-])`, "gi");
    if (pattern.test(expanded)) {
      expanded = expanded.replace(pattern, `$1<@${alias.id}>`);
      userIds.push(alias.id);
    }
  }
  return { content: expanded, userIds: [...new Set(userIds)] };
}

async function apiJson(token: string, method: "get" | "post", path: string, payload?: unknown): Promise<any> {
  const result = await request(token, method, path, payload);
  if (result.status < 200 || result.status >= 300) {
    const hint = result.status === 403 ? " (does the bot have Manage Webhooks?)" : "";
    throw new Error(`Discord API returned HTTP ${result.status}${hint}`);
  }
  return JSON.parse(result.body);
}

const ROLE_CACHE_SECONDS = 300;
const userRoles = new Map<string, { name: string; expires: number }>();

export async function highestRole(token: string, guildId: string, userId: string): Promise<string> {
  const key = `${guildId}:${userId}`;
  const time = Number(now().seconds);
  const cached = userRoles.get(key);
  if (cached && cached.expires > time) return cached.name;

  const guild = `/guilds/${encodeURIComponent(guildId)}`;
  const member = await apiJson(token, "get", `${guild}/members/${encodeURIComponent(userId)}`);
  let name = "";
  if (member.roles.length) {
    const roles: { id: string; name: string; position: number }[] = await apiJson(token, "get", `${guild}/roles`);
    const owned = roles.filter((role) => member.roles.includes(role.id));
    owned.sort((left, right) => right.position - left.position);
    name = owned[0]?.name ?? "";
  }
  userRoles.set(key, { name, expires: time + ROLE_CACHE_SECONDS });
  return name;
}

const pendingWebhooks = new Map<string, Promise<string>>();

export function ensureWebhook(token: string, channelId: string): Promise<string> {
  const cached = webhooks.get(channelId);
  if (cached) return Promise.resolve(cached);
  let pending = pendingWebhooks.get(channelId);
  if (!pending) {
    pending = createWebhook(token, channelId).finally(() => { pendingWebhooks.delete(channelId); });
    pendingWebhooks.set(channelId, pending);
  }
  return pending;
}

async function createWebhook(token: string, channelId: string): Promise<string> {
  const bot = await apiJson(token, "get", "/users/@me");
  const name = `LanternCord ${bot.id}`;
  const route = `/channels/${encodeURIComponent(channelId)}/webhooks`;
  const hooks: any[] = await apiJson(token, "get", route);
  const hook = hooks.find((h) => h.name === name && h.token)
    ?? await apiJson(token, "post", route, { name });
  const path = `/webhooks/${hook.id}/${hook.token}`;
  webhooks.set(channelId, path);
  return path;
}

export async function sendAsUser(
  token: string,
  channelId: string,
  username: string,
  avatarUrl: string,
  content: string,
): Promise<number> {
  const safeName = truncate(username.replace(/discord/gi, "disc0rd").replace(/clyde/gi, "clyd3"), 80);
  const expandedMentions = await expandDiscordMentions(token, channelId, content);
  const payload = {
    username: safeName,
    avatar_url: avatarUrl,
    content: truncate(expandedMentions.content, 2000),
    allowed_mentions: { parse: [], users: expandedMentions.userIds },
  };
  let result = await request(token, "post", await ensureWebhook(token, channelId), payload);
  if (result.status === 404) {
    webhooks.delete(channelId);
    result = await request(token, "post", await ensureWebhook(token, channelId), payload);
  }
  return result.status;
}

export async function setChannelTopic(token: string, channelId: string, topic: string): Promise<number> {
  const path = `/channels/${encodeURIComponent(channelId)}`;
  const result = await request(token, "patch", path, { topic: truncate(topic, 1024) });
  return result.status;
}

export async function latestRelease(): Promise<string> {
  const headers = Fields.fromList([
    ["user-agent", encodeUtf8(USER_AGENT)],
    ["accept", encodeUtf8("application/vnd.github+json")],
  ]);
  const [req] = Request.new(headers, undefined, Promise.resolve({ tag: "ok", val: null }), undefined);
  req.setMethod({ tag: "get" });
  req.setScheme({ tag: "HTTPS" });
  req.setAuthority("api.github.com");
  req.setPathWithQuery("/repos/hirzidevs/lanterncord/releases/latest");

  const response = await send(req);
  const status = response.getStatusCode();
  const [stream, done] = Response.consumeBody(response, Promise.resolve({ tag: "ok", val: null }));
  const bytes: number[] = [];
  for await (const chunk of stream) for (const byte of chunk) bytes.push(byte);
  await done.read();
  if (status !== 200) throw new Error(`GitHub returned HTTP ${status}`);
  return String(JSON.parse(decodeUtf8(bytes)).tag_name).replace(/^v/, "");
}
