// @ts-ignore -- provided by the WASI runtime
import { send } from "wasi:http/client@0.3.0";
// @ts-ignore -- provided by the WASI runtime
import { Fields, Request, Response } from "wasi:http/types@0.3.0";

declare const wit: any;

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

function futureType(prefix: string): any {
  const typeName = Object.keys(wit.Future.types).find((key) => {
    const isMatchingPrefix = key.startsWith(prefix);
    const isOptionResult = key.startsWith("RESULT_OPTION_");
    return isMatchingPrefix && (prefix !== "RESULT_" || !isOptionResult);
  });
  if (!typeName) {
    throw new Error(`Missing WASI future type ${prefix}`);
  }
  return wit.Future(wit.Future[typeName]);
}

async function request(
  token: string,
  method: "get" | "post",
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
  const requestTrailers = futureType("RESULT_OPTION_");
  const [request] = Request.new(
    headers,
    requestBody ? [requestBody] : undefined,
    requestTrailers.readable,
    undefined,
  );
  request.setMethod({ tag: method });
  request.setScheme({ tag: "HTTPS" });
  request.setAuthority("discord.com");
  request.setPathWithQuery(`/api/v10${path}`);

  const writingTrailers = requestTrailers.writable.write({ tag: "ok", val: undefined });
  const response = await send(request);
  const status = response.getStatusCode();
  const responseCompletion = futureType("RESULT_");
  const [bodyStream, bodyCompletion] = Response.consumeBody(response, responseCompletion.readable);
  const resolvingResponse = responseCompletion.writable.write({ tag: "ok", val: undefined });
  const bytes: number[] = [];
  for await (const chunk of bodyStream) {
    for (const byte of chunk) {
      bytes.push(byte);
    }
  }
  await bodyCompletion.read();
  await resolvingResponse;
  await writingTrailers;
  return { status, body: decodeUtf8(bytes) };
}

export interface DiscordMessage {
  id: string;
  content: string;
  author: { username: string; global_name?: string | null; bot?: boolean };
  member?: { nick?: string | null } | null;
  webhook_id?: string;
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
): Promise<number> {
  const normalizedEmbed = embed ? normalizeEmbed(embed) : undefined;
  const normalizedContent = truncate(content, 2000);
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
    allowed_mentions: { parse: [] },
  };
  if (hasEmbedContent) payload.embeds = [normalizedEmbed];
  const messagePath = `/channels/${encodeURIComponent(channelId)}/messages`;
  const result = await request(token, "post", messagePath, payload);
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
  if (result.status < 200 || result.status >= 300) {
    throw new Error(`Discord API returned HTTP ${result.status}`);
  }

  const messages: unknown = JSON.parse(result.body);
  if (!Array.isArray(messages)) throw new Error("Discord returned an invalid messages response");
  return messages as DiscordMessage[];
}
