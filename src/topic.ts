import { Server } from "pumpkin:plugin/server@0.2.1";
import * as logging from "pumpkin:plugin/logging@0.2.1";
// @ts-ignore -- provided by the WASI runtime
import { now } from "wasi:clocks/system-clock@0.3.0";
import { Config } from "./config";
import { setChannelTopic } from "./discord";

export const SAMPLE_TICKS = 100; // 5 seconds at 20 TPS
const MAX_SAMPLES = 180; // 15 minutes

const seconds = () => Number(now().seconds);

let startedAt = 0;
let nextUpdate = 0;
let samples: number[] = [];
let busy = false;

export function startTopic(): void {
  startedAt = seconds();
  nextUpdate = startedAt + 60;
  samples = [];
}

function formatUptime(total: number): string {
  const units: [string, number][] = [["days", 86400], ["hours", 3600], ["minutes", 60], ["seconds", 1]];
  const parts: string[] = [];
  for (const [name, size] of units) {
    const value = Math.floor(total / size);
    total %= size;
    if (value || parts.length || name === "seconds") parts.push(`${value} ${name}`);
  }
  return parts.join(" ");
}

const formatTps = (tps: number) => Math.min(tps, 20).toFixed(1);

function average(count: number): number {
  const recent = samples.slice(-count);
  return recent.reduce((sum, v) => sum + v, 0) / recent.length;
}

function render(server: Server, config: Config): string {
  const [one, five, fifteen] = [12, 60, MAX_SAMPLES].map((n) => formatTps(average(n)));
  const values: Record<string, string> = {
    online: String(server.getPlayerCount()),
    max: String(server.getMaxPlayers()),
    uptime: formatUptime(seconds() - startedAt),
    tps: `${one}, ${five}, ${fifteen}`,
    tps_1m: one,
    tps_5m: five,
    tps_15m: fifteen,
    mspt: server.getMspt().toFixed(1),
  };
  return config.channelTopic.text.replace(/\{(\w+)\}/g, (all, key) => values[key] ?? all).trim();
}

async function send(config: Config, text: string): Promise<void> {
  for (const channelId of config.channelIds) await sendTo(config, channelId, text);
}

async function sendTo(config: Config, channelId: string, text: string): Promise<void> {
  try {
    const status = await setChannelTopic(config.botToken, channelId, text);
    if (status === 429) logging.log("warn", "Discord rate limited the topic update (2 per 10 minutes)");
    else if (status === 403) logging.log("warn", "Cannot edit the channel topic: the bot needs Manage Channels");
    else if (status < 200 || status >= 300) logging.log("warn", `Channel topic update returned HTTP ${status}`);
  } catch (e) {
    logging.log("warn", `Channel topic update failed: ${String(e)}`);
  }
}

export async function tickTopic(server: Server, config: Config): Promise<void> {
  samples.push(server.getTps());
  if (samples.length > MAX_SAMPLES) samples.shift();
  const time = seconds();
  if (busy || time < nextUpdate) return;
  busy = true;
  nextUpdate = time + config.channelTopic.intervalSeconds;
  const text = render(server, config);
  if (text) await send(config, text);
  busy = false;
}

export async function offlineTopic(config: Config): Promise<void> {
  if (config.channelTopic.offlineText) await send(config, config.channelTopic.offlineText);
}