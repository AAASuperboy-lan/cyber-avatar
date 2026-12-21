// 真查一次余额（用桌面挂件里的 Key）——确认她那个新功能在真实环境里是通的
// 只读接口、只打印口语化结果（Key 由模块自己打码）
import { queryBalanceText } from '../src/deepseek_balance.js';

const r = await queryBalanceText();
console.log('ok = ' + r.ok);
console.log('key 来源 = ' + (r.path || '(无)'));
console.log('结果 = ' + r.text);
if (!r.ok) console.log('失败原因 = ' + r.error);
