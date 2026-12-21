// 离线验证「剑灵自己取名」这段逻辑：不连 QQ，直接调 src/spirit.js 里启动时用的同一段代码。
// 用法：
//   node tools/test_spirit_name.mjs           # 看当前名字；没名字就取一个
//   node tools/test_spirit_name.mjs --clear   # 先把 config.spirit_name 临时清空，再让它重新取（验证完名字留在配置里）
import { loadConfig, saveConfig, spiritName } from '../src/config.js';
import { ensureSpiritName, sanitizeSpiritName, spiritNameNotice } from '../src/spirit.js';

const clear = process.argv.includes('--clear');
const cfg = loadConfig();
console.log('① 当前 config.spirit_name =', JSON.stringify(spiritName(cfg)));

if (clear) {
  cfg.spirit_name = '';
  saveConfig();
  console.log('② 已临时清空 spirit_name，下面走启动时的同一段取名逻辑');
} else {
  console.log('② 未清空（要验证取名请加 --clear）');
}

const out = await ensureSpiritName({ cfg });
if (!out.name) {
  console.error('✘ 取名失败：' + (out.error || '未知原因'));
  process.exit(1);
}
console.log(`③ ${out.created ? '本次新取到' : '沿用已有'}名字：${out.name}`);
if (out.raw !== undefined) console.log('   AI 原始输出：' + JSON.stringify(String(out.raw).slice(0, 60)));
console.log('④ 回读 config.json 的 spirit_name =', JSON.stringify(spiritName(loadConfig())));
console.log('⑤ 连上 QQ 后私聊给主人的话：' + spiritNameNotice(out.name));

// 清洗函数自检（去引号/空格/长度限制/不许叫“无极”）
const cases = ['「阿无」', '  小昭 ', '"灯芯"', '无极', 'ai', '阿无\n（解释：因为…）', ''];
console.log('⑥ 清洗自检：' + cases.map((x) => `${JSON.stringify(x)}→${JSON.stringify(sanitizeSpiritName(x))}`).join('  '));
