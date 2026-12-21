#!/usr/bin/env node
// 📥 收件箱清单（用于我这边查看爸爸/女儿 传过来的文件）
//   node tools\inbox.mjs            看有什么
//   node tools\inbox.mjs --json     给程序看
import { listInbox, describeInbox, INBOX } from '../src/inbox.js';
import { existsSync } from 'node:fs';

const json = process.argv.includes('--json');
if (json) {
  console.log(JSON.stringify({ inbox: INBOX, files: listInbox() }, null, 2));
} else {
  console.log('目录：' + INBOX + (existsSync(INBOX) ? '' : '（还没创建）'));
  console.log(describeInbox());
}
