// 截一张桌面图（用她自己的 pc_tools.pcScreenshot），只为肉眼验证悬浮球是不是真画在屏幕上
import { pcScreenshot } from '../src/pc_tools.js';

const r = await pcScreenshot();
console.log(JSON.stringify(r));
