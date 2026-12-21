// 分析坏掉的 config.json 的字节构成，并列出候选备份里的关键字段
import fs from 'node:fs';

const proj = '<repo>';
const bad = proj + '/config.json';
const buf = fs.readFileSync(bad);
const counts = new Map();
for (const b of buf) counts.set(b, (counts.get(b) || 0) + 1);
const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6)
  .map(([b, n]) => `0x${b.toString(16).padStart(2, '0')}(${b === 32 ? 'SP' : b === 0 ? 'NUL' : String.fromCharCode(b)})x${n}`);
console.log('坏文件字节统计:', top.join('  '), ' 总字节', buf.length);
const txt = buf.toString('utf8');
console.log('含 owner_qq ?', txt.includes('owner_qq'), ' 非空白字符数 =', (txt.replace(/\s/g, '').length));

const cands = [
  'data/tmp/visionoff/config.json',
  'data/tmp/imageskip/config.json',
  'data/tmp/fatherguard/config.json',
  'data/tmp/dmwl/config.json',
];
for (const c of cands) {
  const p = proj + '/' + c;
  if (!fs.existsSync(p)) { console.log('\n== ' + c + ' 不存在'); continue; }
  const j = JSON.parse(fs.readFileSync(p, 'utf8'));
  console.log('\n== ' + c + '  mtime=' + fs.statSync(p).mtime.toLocaleString('sv'));
  console.log('   owner_qq=' + j.owner_qq + ' master_qq=' + j.master_qq + ' spirit_name=' + j.spirit_name);
  console.log('   vision=' + JSON.stringify(j.vision));
  console.log('   vision.skip_game_images=' + JSON.stringify(j.vision?.skip_game_images));
  console.log('   dm_whitelist=' + JSON.stringify(j.dm_whitelist));
  console.log('   pc.default_printer=' + JSON.stringify(j.pc?.default_printer));
  console.log('   owner_secret=' + JSON.stringify(j.owner_secret));
  console.log('   napcat=' + JSON.stringify(j.napcat));
  console.log('   groups=' + Object.keys(j.groups || {}).join(','));
  console.log('   sleep=' + JSON.stringify(j.sleep));
  console.log('   behavior=' + JSON.stringify(j.behavior));
  console.log('   agent=' + JSON.stringify(j.agent));
}
