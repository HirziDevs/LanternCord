// Discord Components V2: one container per message.
export interface ContainerItem {
  text?: string;
  thumbnail?: string;
  image?: string;
  separator?: boolean;
}

export interface ContainerConfig {
  color?: number;
  components: ContainerItem[];
}

const MAX_COMPONENTS = 40;
const MAX_TEXT = 4000;

export function renderContainer(
  container: ContainerConfig,
  fill: (template: string) => string,
): object | undefined {
  const children: object[] = [];
  let count = 1;
  let remaining = MAX_TEXT;

  const url = (template: string | undefined): string | undefined => {
    if (template === undefined) return undefined;
    const value = fill(template).trim();
    return /^https?:\/\/[^\s{}]+$/i.test(value) ? value : undefined;
  };
  const add = (component: object, size = 1) => {
    if (count + size > MAX_COMPONENTS) return;
    count += size;
    children.push(component);
  };

  for (const item of container.components) {
    if (item.separator) {
      add({ type: 14 });
      continue;
    }
    const image = url(item.image);
    if (image) {
      add({ type: 12, items: [{ media: { url: image } }] });
      continue;
    }
    if (item.text === undefined) continue;
    const content = Array.from(fill(item.text)).slice(0, remaining).join("");
    if (!content.trim()) continue;
    remaining -= Array.from(content).length;
    const text = { type: 10, content };
    const thumbnail = url(item.thumbnail);
    if (thumbnail) {
      add({ type: 9, components: [text], accessory: { type: 11, media: { url: thumbnail } } }, 3);
    } else {
      add(text);
    }
  }

  if (!children.length) return undefined;
  return {
    type: 17,
    ...(container.color === undefined ? {} : { accent_color: container.color }),
    components: children,
  };
}
