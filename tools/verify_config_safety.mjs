// 配置体检：确认真 config.json 没被测试/事故污染（群集合、关键开关、测试残渣）
import fs from 'node:fs';

const proj = '<repo>';
const cfg = JSON.parse(fs.readFileSync(proj + '/config.json', 'utf8'));
const st = fs.statSync(proj + '/config.json');
let bad = 0;
const check = (cond, label, extra = '') => {
  console.log(`  ${cond ? '✅' : '❌'} ${label}${extra ? '  → ' + extra : ''}`);
  if (!cond) bad++;
};

console.log('== config.json 体检（' + st.size + 'B，改于 ' + st.mtime.toLocaleString('sv') + '）==');
check(cfg.owner_qq === '100000001', 'owner_qq = 小号 100000001', cfg.owner_qq);
check(cfg.target_qq === '100000000', 'target_qq = 大号 100000000', cfg.target_qq);
check(cfg.master_qq === '100000000', 'master_qq = 爸爸 100000000', cfg.master_qq);
check(cfg.napcat?.self_id === '100000001', 'napcat.self_id 对', cfg.napcat?.self_id);
check(cfg.spirit_name === '霄', 'spirit_name = 霄', cfg.spirit_name);
check(cfg.vision?.enabled === false, '识图整体关闭（vision.enabled=false）', String(cfg.vision?.enabled));
// 2026-10-13：config.doubao 已删除（桌面豆包那条线拆了）；群图自动识别由 vision.auto_trigger 管
check(cfg.vision?.skip_game_images === true, '游戏图跳过 = 开');
check(cfg.agent?.group_allow_search === false && cfg.agent?.group_allow_vision === false
  && cfg.agent?.group_allow_send_file === false && cfg.agent?.group_allow_memory === false
  && cfg.agent?.group_full_tools === false, '群友工具全关（搜索/看图/发文件/记忆/full）');
check(Array.isArray(cfg.dm_whitelist?.allow) && cfg.dm_whitelist.allow.length === 0, '私聊白名单没有多余的人', JSON.stringify(cfg.dm_whitelist?.allow));
check(cfg.pc?.default_printer === 'Brother DCP-T425W Printer (副本 2)', '打印机钉在能用的 副本 2', cfg.pc?.default_printer);

const gids = Object.keys(cfg.groups || {}).sort();
console.log('  群列表（' + gids.length + '）：' + gids.join(', '));
check(!gids.some((g) => /^9990/.test(g)), '没有自测假群（9990*）漏进来');
check(cfg.groups['100000008']?.allowed === false, '群 100000008（作业）保持不允许');
check(cfg.groups['100000012']?.allowed === false, '群 100000012 保持不允许（爸爸只给它设了昵称）');
check(cfg.groups['100000011']?.allowed === true, '群 100000011（中枢）允许');
check(gids.filter((g) => cfg.groups[g].allowed === true).length === 6, '一共 6 个群开着允许（其余 2 个关闭）',
  gids.filter((g) => cfg.groups[g].allowed === true).join(','));
// 群权限跟断电前那份备份逐群对齐（避免"恢复配置时偷偷改了谁能说话"）
const bakPath = proj + '/data/config_backups/config-2026-09-26T20-10.json';
if (fs.existsSync(bakPath)) {
  const bak = JSON.parse(fs.readFileSync(bakPath, 'utf8'));
  const diffs = [];
  for (const g of new Set([...Object.keys(bak.groups || {}), ...gids])) {
    const a = (bak.groups[g] || {}).allowed, b = (cfg.groups[g] || {}).allowed;
    if (a !== b) diffs.push(`${g}: ${a} → ${b}`);
  }
  check(diffs.length === 0, '每个群的允许/禁止跟断电前的备份完全一致（没被恢复流程改动）', diffs.join('; '));
}
let stubs = 0;
for (const g of gids) {
  const sm = cfg.groups[g].self_msgs || [];
  for (const m of sm) if (String(m.id).startsWith('stub-') || String(m.id).startsWith('m-')) stubs++;
}
check(stubs === 0, '群状态里没有测试留下的假发言记录（stub-/m-）', String(stubs));
// accuse_streak 是"被质疑"的真实运行记录（她自己写的），只报告不判错
const accuse = gids.filter((g) => cfg.groups[g].accuse_streak !== undefined)
  .map((g) => `${g}@${new Date((cfg.groups[g].last_accuse_at || 0) * 1000).toLocaleString('sv')}`);
console.log('  ℹ 被质疑计数（真实运行记录，不是测试残留）：' + (accuse.length ? accuse.join('，') : '（无）'));
console.log(bad ? `\n❌ 有 ${bad} 项不对` : '\n✅ 配置体检全过');
process.exit(bad ? 1 : 0);
