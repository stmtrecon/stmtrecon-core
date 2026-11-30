import { requireField } from './report.js';

function decode(text) {
  return text.replace(/&(?:([a-z]+)|#(\d+)|#x([\da-fA-F]+));|&/g, (_, name, dec, hex) => {
    const named = { amp: '&', lt: '<', gt: '>', apos: "'", quot: '"' };
    if (name && Object.hasOwn(named, name)) return named[name];
    const point = dec ? Number(dec) : hex ? parseInt(hex, 16) : NaN;
    requireField(point === 9 || point === 10 || point === 13 ||
      (point >= 32 && point <= 0xd7ff) || (point >= 0xe000 && point <= 0xfffd) ||
      (point >= 0x10000 && point <= 0x10ffff), 'Invalid XML character reference.');
    return String.fromCodePoint(point);
  });
}

// Read only XML elements, quoted attributes and text. DTDs have no grammar here.
export function readXml(source) {
  const token = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[[\s\S]*?\]\]>|<\/[A-Za-z_][\w.:-]*\s*>|<[A-Za-z_][\w.:-]*(?:\s+[A-Za-z_][\w.:-]*\s*=\s*(?:"[^"<]*"|'[^'<]*'))*\s*\/?>|[^<]+/gy;
  const stack = [];
  let root;
  for (let offset = 0; offset < source.length;) {
    const match = token.exec(source);
    requireField(match, 'Malformed or unsupported XML.');
    offset = token.lastIndex;
    const raw = match[0];
    const parent = stack.at(-1);
    if (raw.startsWith('<!--') || raw.startsWith('<?')) continue;
    if (raw.startsWith('</')) {
      requireField(parent && raw.slice(2, -1).trimEnd() === parent.tag, 'Mismatched XML tags.');
      stack.pop();
    } else if (raw.startsWith('<![CDATA[') || !raw.startsWith('<')) {
      const value = raw.startsWith('<') ? raw.slice(9, -3) : decode(raw);
      if (parent) parent.text += value;
      else requireField(!value.trim(), 'Unexpected text outside XML document.');
    } else {
      const tag = /^<([^\s/>]+)/.exec(raw)[1];
      const parts = tag.split(':');
      const attributes = Object.create(null);
      const bindings = Object.create(parent?.bindings ?? null);
      for (const attr of raw.matchAll(/\s+([\w.:-]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) {
        const key = attr[1];
        requireField(!Object.hasOwn(attributes, key), 'Duplicate XML attribute.');
        const value = decode(attr[3] ?? attr[4]);
        attributes[key] = value;
        if (key === 'xmlns') bindings[''] = value;
        else if (key.startsWith('xmlns:')) bindings[key.slice(6)] = value;
      }
      const namespace = bindings[parts.length === 1 ? '' : parts[0]] ?? '';
      requireField(parts.length === 1 || (parts.length === 2 && namespace), 'Invalid XML namespace prefix.');
      const node = { tag, name: parts.at(-1), namespace, bindings, attributes, children: [], text: '' };
      if (parent) parent.children.push(node);
      else {
        requireField(!root, 'Expected one XML document.');
        root = node;
      }
      requireField(stack.length < 256, 'XML nesting limit exceeded.');
      if (!raw.endsWith('/>')) stack.push(node);
    }
  }
  requireField(root && !stack.length, 'Incomplete XML document.');
  return root;
}

export function children(node, name) {
  return node?.children.filter(child => child.name === name && child.namespace === node.namespace) ?? [];
}

export function child(node, name) {
  const found = children(node, name);
  requireField(found.length <= 1, 'Repeated XML field ' + name + '.');
  return found[0];
}

export function value(node, name) {
  const field = child(node, name);
  requireField(!field?.children.length, 'Expected text in XML field ' + name + '.');
  return field?.text.trim();
}
