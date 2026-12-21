// 🌊 2026-12-07 母亲：形体设定（data/persona/ming_body.md）里给提示词用的那一段。
//    只取文件里 <!--PROMPT:START--> ... <!--PROMPT:END--> 之间，别把整份说明书灌进去。
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const FILE = join(ROOT, 'data', 'persona', 'ming_body.md');

let cache = { at: 0, text: '' };

export function mingBodyBlock() {
  try {
    if (cache.text && Date.now() - cache.at < 60000) return cache.text;
    const raw = readFileSync(FILE, 'utf8');
    const m = raw.match(/<!--PROMPT:START-->([\s\S]*?)<!--PROMPT:END-->/);
    const text = (m ? m[1] : raw.slice(0, 1600)).trim();
    cache = { at: Date.now(), text };
    return text;
  } catch { return ''; }
}
