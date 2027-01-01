function decodeBase64Utf8(value: string): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const input = value.replace(/\s/g, "");
  if (!input || input.length % 4 === 1 || !/^[A-Za-z0-9+/]*={0,2}$/.test(input)) {
    throw new Error("Invalid base64 skin value");
  }

  const unpadded = input.replace(/=+$/, "");
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const character of unpadded) {
    const digit = alphabet.indexOf(character);
    if (digit < 0) throw new Error("Invalid base64 skin value");
    buffer = (buffer << 6) | digit;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
    }
  }

  const encoded = bytes.map((byte) => `%${byte.toString(16).padStart(2, "0")}`).join("");
  return decodeURIComponent(encoded);
}

export function skinAvatarUrl(skinValue: string | undefined, playerName: string): string {
  const fallback = `https://mc-heads.net/avatar/${playerName}`;
  if (!skinValue) return fallback;

  try {
    const data = JSON.parse(decodeBase64Utf8(skinValue));
    const skinUrl = data?.textures?.SKIN?.url;
    if (typeof skinUrl !== "string") return fallback;
    const match = /^https?:\/\/textures\.minecraft\.net\/texture\/([a-f\d]+)$/i.exec(skinUrl);
    return match ? `https://mc-heads.net/avatar/${match[1]}` : fallback;
  } catch {
    return fallback;
  }
}

export function playerAvatarUrl(
  onlineMode: boolean,
  uuid: string,
  playerName: string,
  skinValue?: string,
): string {
  return onlineMode
    ? `https://mc-heads.net/avatar/${uuid}`
    : skinAvatarUrl(skinValue, playerName);
}
