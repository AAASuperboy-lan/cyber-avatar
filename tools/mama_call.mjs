#!/usr/bin/env node
// 她（女儿）主动找大肥鱼的入口；--list 看她的呼叫
import { callMama, callsForMama } from "../src/mama_bridge.js";
const args = process.argv.slice(2);
if (args.includes("--list")) {
  const c = callsForMama();
  console.log(c.length ? c.map((m) => new Date(m.t).toLocaleTimeString("zh-CN") + "  " + m.text).join("\n") : "（她还没找过我）");
  process.exit(0);
}
const text = args.join(" ").trim();
if (!text) { console.log('用法: node tools/mama_call.mjs "要说的话"   |   --list'); process.exit(1); }
const l = callMama(text);
console.log("已记下她的呼叫：" + (l ? l.text : "失败"));
