// 🏠 家 · 3D（2026-11-22 父亲：房间穿梭、能开门、天花板、灯光可控、家具全细化）
//
// 两种视角：
//   · 看全屋：拖动转视角、滚轮缩放；点屋里任意一格 → 直接站到那儿进屋
//   · 走进屋：WASD 走、鼠标转头、滚轮调视野；E 开门／关门
// 灯光：每个房间三档（亮灯 / 夜灯 / 关灯），亮灯时光会打到地面和墙上。
// 家具：床有床头板/被子/枕头/床头柜，柜子有门和把手，书架有书，厨房有灶眼和水槽，浴室有镜子和毛巾。

import { MALE_OPTS as GEAR_MALE, FEMALE_OPTS as GEAR_FEMALE, XIAO_OPTS as GEAR_XIAO } from './gear_opts.js';

export function home3dHtml() {
  return `<!doctype html><html lang="zh-CN"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<title>家 · 3D</title>
<style>
  html,body{margin:0;height:100%;background:#0b1016;overflow:hidden;
    font:13px/1.5 "Microsoft YaHei",system-ui,sans-serif;color:#cfdae6;
    -webkit-user-select:none;user-select:none}
  canvas{display:block;touch-action:none;cursor:grab}
  canvas.walk{cursor:none}
  #hud{position:fixed;left:12px;top:10px;font-size:12px;color:#8fa3b8;line-height:1.7;pointer-events:none}
  #hud b{color:#dceaf8;font-weight:600;font-size:14px}
  #legToggle{cursor:pointer;color:#7d8b9c;border:1px solid #26313d;border-radius:5px;padding:0 6px;margin-right:4px}
  #leg.folded .legItem{display:none}
  #leg{display:none !important;position:fixed;right:12px;top:10px;text-align:right;font-size:12px;color:#8fa3b8;line-height:1.4;
    display:flex;gap:10px;justify-content:flex-end;white-space:nowrap}
  .k{display:inline-block;width:9px;height:9px;border-radius:50%;margin-left:6px;vertical-align:middle}
  #top{position:fixed;left:12px;bottom:10px;z-index:12}
  #top button{margin-right:6px;padding:4px 10px;border-radius:6px;border:1px solid #26313d;background:#131a22;color:#9fb0c4;font-size:12px;cursor:pointer}
  #top button.on{background:#17406b;border-color:#2f7ac0;color:#dcf0ff}
  #gyroTip{position:fixed;left:50%;top:12px;transform:translateX(-50%);z-index:40;background:rgba(8,13,19,.92);border:1px solid #2b3a47;border-radius:8px;padding:6px 12px;font:12px/1.6 "Microsoft YaHei",sans-serif;color:#cfe0f2;display:none;max-width:92vw;text-align:center}
  #lamps{position:fixed;right:12px;top:64px;z-index:12;text-align:right;max-width:46vw}
  #lamps .lrow{margin-bottom:3px;font-size:12px;color:#8fa3b8}
  #lamps button{margin-left:4px;padding:2px 7px;border-radius:5px;border:1px solid #26313d;background:#131a22;color:#8fa3b8;font-size:11px;cursor:pointer}
  #lamps button.on{background:#3a2f14;border-color:#8a6d28;color:#ffe0a0}
  #barHandle{display:inline-block;cursor:pointer;color:#7d8b9c;font-size:12px;
    border:1px solid #26313d;border-radius:5px;padding:1px 8px;margin-bottom:4px;background:rgba(10,16,22,.6)}
  #bar.folded .row{display:none}
  #bar{position:fixed;left:0;right:0;bottom:44px;padding:8px 12px 12px;
    background:linear-gradient(180deg,rgba(11,16,22,0) 0%,rgba(11,16,22,.94) 40%);z-index:9}
  .row{display:flex;flex-wrap:wrap;gap:5px;align-items:center;margin-top:4px}
  .who{width:28px;color:#cfdae6;font-size:12px}
  .row button{padding:3px 8px;border-radius:6px;border:1px solid #26313d;background:#131a22;
    color:#9fb0c4;font-size:12px;cursor:pointer}
  .row button.on{background:#17406b;border-color:#2f7ac0;color:#dcf0ff}
  #mGoOut,#mMusic,#setBar,#taskDock,#xdock,#myBody,#bodyTab,#talkBtn{display:none !important}
  #bar,#famBar{display:none}
  .menu{position:fixed;bottom:50px;z-index:41;min-width:172px;background:rgba(13,20,28,.97);border:1px solid #26333f;
    border-radius:10px;padding:6px;color:#cfe0f2;font:13px/1.5 "Microsoft YaHei",sans-serif;box-shadow:0 8px 22px rgba(0,0,0,.45)}
  .menu.hidden{display:none}
  .mi{padding:7px 10px;border-radius:7px;cursor:pointer;white-space:nowrap}
  .mi:hover{background:#16202a;color:#dceaf8}
  #menuSet{left:128px}
  #menuFunc{left:196px}
  #setBar{position:fixed;right:104px;bottom:10px;z-index:35}
  #setBar button{padding:3px 10px;border-radius:6px;border:1px solid #26313d;background:#131a22;
    color:#9fb0c4;font-size:12px;cursor:pointer}
  #setBar button.on{background:#17406b;border-color:#2f7ac0;color:#dcf0ff}
  #settings{position:fixed;right:104px;bottom:52px;z-index:16;width:196px;max-height:calc(100vh - 220px);
    overflow:auto;background:rgba(10,16,22,.9);border:1px solid #1e2730;border-radius:8px;
    font:12px/1.6 "Microsoft YaHei",sans-serif;color:#9fb0c4}
  #settings.hidden{display:none}
  .sec{border-top:1px solid #172029}
  .sec:first-child{border-top:0}
  .secHead{display:flex;justify-content:space-between;align-items:center;padding:6px 9px;
    cursor:pointer;color:#cfe0f0}
  .secHead:hover{background:#141d26}
  .secMini{color:#7d8b9c;font-size:11px;max-width:110px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
  .secBody{padding:6px 9px 9px}
  .sec.folded .secBody{display:none}
  #cTemp{color:#dbe9f7;text-align:left}
  #cBtns{margin-top:5px;text-align:left}
  #cBtns button{margin-right:4px;padding:2px 7px;border-radius:5px;border:1px solid #26313d;
    background:#131a22;color:#8fa3b8;font-size:11px;cursor:pointer}
  #cBtns button.on{background:#123047;border-color:#2f7ac0;color:#cfe8ff}
  #cSet{margin-left:4px;color:#8fa3b8}
  #lamps{text-align:left;max-width:none}
  #lamps .lrow{font-size:11px;margin-bottom:2px}
  #screen{position:fixed;inset:0;z-index:38;display:flex;align-items:center;justify-content:center;
    background:rgba(4,7,11,.92);padding:12px;box-sizing:border-box;overflow:hidden}
  #screen.hidden{display:none}
  #screenBox{width:min(920px,94vw);max-height:100%;display:flex;flex-direction:column;
    background:#080b0f;border:2px solid #1d2a36;border-radius:10px;
    box-shadow:0 0 0 10px #10161d,0 24px 70px rgba(0,0,0,.7);overflow:hidden}
  #screenBox.wide{width:min(1180px,96vw)}
  #screenTop{flex:0 0 auto;display:flex;justify-content:space-between;align-items:center;padding:8px 14px;
    background:#0d141b;color:#8fa3b8;font:12px/1 "Microsoft YaHei",sans-serif}
  #screenClose{cursor:pointer;color:#cfe0f2;padding:3px 10px;border:1px solid #2b3a47;border-radius:6px;position:relative;z-index:5;background:#131c25}
  #screenBody{flex:1 1 auto;min-height:0;overflow:auto;padding:22px 24px;color:#e6f0fa;box-sizing:border-box}
  .tvLine{font:22px/1.9 "Microsoft YaHei",sans-serif;margin-bottom:14px;color:#e8f3ff}
  .tvTime{color:#6f8aa5;font-size:14px;margin-right:10px}
  .tvFoot{position:relative;margin-top:22px;padding-top:12px;border-top:1px solid #17222c;color:#7c93a8;font-size:13px}
  .pcBody{font:13px/1.9 Consolas,"Courier New",monospace;color:#9fe6b8;white-space:pre-wrap}
  .pcBody b{color:#d8f5e4;font-weight:600}
  #cabWrap{position:fixed;inset:0;z-index:41;display:flex;align-items:center;justify-content:center;background:rgba(6,10,16,.72);backdrop-filter:blur(2px)}
  #cabWrap.hidden{display:none}
  #cabList{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px;margin-bottom:10px}
  .cabItem{display:flex;gap:6px;align-items:center;justify-content:space-between;padding:6px 9px;border:1px solid #26333f;border-radius:7px;background:#101820;font-size:12px;color:#b9c9d8}
  .cabItem button{background:#16202a;border:1px solid #2b3a47;color:#cfe0f2;border-radius:6px;font-size:11px;padding:2px 7px;cursor:pointer}
  #cabPut{display:flex;gap:6px}
  #cabInput{flex:1;min-width:0;background:#0e141b;color:#cfe0f2;border:1px solid #22303f;border-radius:7px;padding:6px 9px;font:12px 'Microsoft YaHei',sans-serif;outline:none}
  #cabPutBtn{background:#16202a;border:1px solid #2b3a47;color:#cfe0f2;border-radius:7px;padding:6px 10px;font-size:12px;cursor:pointer}
  #bookWrap,#bookView{position:fixed;inset:0;z-index:40;display:flex;align-items:center;justify-content:center;
    background:rgba(6,10,16,.72);backdrop-filter:blur(2px)}
  #bookWrap.hidden,#bookView.hidden{display:none}
  .bookPanel{width:min(720px,92vw);max-height:78vh;overflow:auto;background:#141b23;border:1px solid #26333f;
    border-radius:10px;padding:14px 16px;color:#cfdae6}
  .bookHead{display:flex;justify-content:space-between;align-items:center;font-size:14px;margin-bottom:10px;color:#dceaf8}
  #bookClose{cursor:pointer;color:#7d8b9c;font-size:12px}
  #bookList{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:8px}
  .bookItem{padding:8px 10px;border:1px solid #26333f;border-radius:7px;background:#101820;cursor:pointer;font-size:12px;color:#b9c9d8}
  .bookItem:hover{border-color:#3a6f9e;color:#dceaf8}
  .bookItem b{display:block;color:#dceaf8;font-weight:600;margin-bottom:2px}
  .spread{display:flex;width:min(980px,94vw);height:min(620px,80vh);box-shadow:0 20px 60px rgba(0,0,0,.6);border-radius:6px;overflow:hidden}
  .page{flex:1;background:#f3ead6;color:#3a3226;padding:22px 24px;overflow:auto;font:13.5px/1.95 "Songti SC","Microsoft YaHei",serif;
    background-image:radial-gradient(circle at 30% 10%, rgba(255,255,255,.5), rgba(0,0,0,0) 60%)}
  .page.left{border-right:1px solid rgba(90,70,40,.25);box-shadow:inset -14px 0 18px -14px rgba(80,60,30,.45)}
  .page.right{box-shadow:inset 14px 0 18px -14px rgba(80,60,30,.45)}
  #bookMeta{font:12px/1.9 "Microsoft YaHei",sans-serif;color:#7a6a4f}
  #bookMeta b{display:block;font-size:19px;color:#3a3226;margin-bottom:10px;letter-spacing:1px}
  #bookText{white-space:pre-wrap}
  .bookNav{position:fixed;bottom:26px;left:50%;transform:translateX(-50%);display:flex;gap:10px;align-items:center;
    font:12px/1 "Microsoft YaHei",sans-serif;color:#9fb0c4}
  .bookNav button{padding:5px 12px;border-radius:6px;border:1px solid #2b3a47;background:#131a22;color:#9fb0c4;cursor:pointer}
  .bookNav button:hover{border-color:#3a6f9e;color:#dceaf8}
  @keyframes flipIn{from{transform:rotateY(-24deg);opacity:.2}to{transform:rotateY(0);opacity:1}}
  .flip{animation:flipIn .22s ease-out}
  #famBar{position:fixed;left:12px;top:12px;z-index:30;width:min(268px,72vw);background:rgba(10,16,22,.92);
    border:1px solid #26333f;border-radius:10px;overflow:hidden;font:12px/1.7 "Microsoft YaHei",sans-serif}
  #famHead{display:flex;justify-content:space-between;padding:6px 10px;color:#8fa3b8;border-bottom:1px solid #1b2733}
  #famToggle{cursor:pointer;color:#5d6f80}
  #famList{padding:6px 10px}
  #famActs{display:flex;gap:6px;padding:6px 10px;border-top:1px solid #1b2733}
  #famActs button{flex:1;padding:5px;border-radius:6px;border:1px solid #2b3a47;background:#131a22;color:#9fb0c4;font:11px "Microsoft YaHei";cursor:pointer}
  #famActs button:hover{border-color:#3a6f9e;color:#dceaf8}
  #famList .row{padding:3px 0;border-bottom:1px dashed #1b2733}
  #famList .row:last-child{border-bottom:0}
  #famList .who{font-weight:600;margin-right:6px}
  #famList .mood{display:inline-block;min-width:50px;margin-right:5px;color:#9fb8cf;font-size:11px}
  #famList .ebar{display:inline-block;width:44px;height:5px;border-radius:3px;background:#1b2733;margin-left:6px;vertical-align:middle;overflow:hidden}
  #famList .ebar i{display:block;height:100%;background:#5d9ad6}
  #famList .gearline{color:#5f7182;font-size:11px;margin-top:1px}
  #famList .loc{color:#7c93a8}
  #famList .body{color:#6f8296;font-size:11px}
  #famList .mine{cursor:pointer}
  #famBar.hidden #famList,#famBar.hidden #famEdit{display:none}
  #famBar.collapsed #famList,
  #famBar.collapsed #famActs{display:none}
  #famBar.collapsed{width:auto}
  #famEdit{padding:6px 10px;border-top:1px solid #1b2733;display:flex;flex-direction:column;gap:6px}
  #famEdit.hidden{display:none}
  #famEdit input{padding:6px 8px;border-radius:6px;border:1px solid #23323f;background:#0b1219;color:#cfe0f2;font:12px "Microsoft YaHei";outline:none}
  #famSave{padding:6px;border-radius:6px;border:1px solid #2b3a47;background:#16202a;color:#9fb0c4;cursor:pointer}
  #taskDock{position:fixed;right:96px;bottom:10px;z-index:30;padding:6px 12px;border-radius:20px;
    background:rgba(12,18,26,.8);border:1px solid #26333f;color:#9fb0c4;font:12px/1 "Microsoft YaHei",sans-serif;cursor:pointer}
  #taskDock:hover{border-color:#3a6f9e;color:#dceaf8}
  #taskBox{position:fixed;right:96px;bottom:50px;width:min(300px,80vw);z-index:32;background:rgba(10,16,22,.96);
    border:1px solid #26333f;border-radius:10px;overflow:hidden}
  #taskBox.hidden{display:none}
  #taskHead{display:flex;justify-content:space-between;padding:7px 11px;color:#fc9;font:12px "Microsoft YaHei";border-bottom:1px solid #1b2733}
  #taskWho{background:#131a22;color:#9fb0c4;border:1px solid #26313d;border-radius:5px;padding:1px 4px;font:12px "Microsoft YaHei";cursor:pointer}
  #taskClose{cursor:pointer;color:#5d6f80}
  #taskText{width:100%;box-sizing:border-box;height:64px;resize:none;border:0;border-bottom:1px solid #1b2733;background:#0b1219;color:#cfe0f2;font:13px/1.6 "Microsoft YaHei";padding:8px 10px;outline:none}
  #taskRow{display:flex;justify-content:space-between;align-items:center;padding:6px 10px}
  #taskHint{color:#6f8296;font-size:11px}
  #taskSend{padding:5px 12px;border-radius:6px;border:1px solid #2b3a47;background:#16202a;color:#9fb0c4;cursor:pointer}
  #taskList{max-height:120px;overflow:auto;padding:0 10px 8px;font:12px/1.7 "Microsoft YaHei";color:#8fa3b8}
  #xdock{position:fixed;right:12px;bottom:10px;z-index:30;padding:6px 12px;border-radius:20px;
    background:rgba(12,18,26,.8);border:1px solid #26333f;color:#9fb0c4;font:12px/1 "Microsoft YaHei",sans-serif;cursor:pointer}
  #xdock:hover{border-color:#3a6f9e;color:#dceaf8}
  #musicBox{position:fixed;right:12px;bottom:56px;z-index:36;width:min(360px,90vw);max-height:52vh;overflow:auto;background:#111a23;border:1px solid #26333f;border-radius:12px;padding:12px;color:#cfe0f2;font:13px/1.6 "Microsoft YaHei",sans-serif}
  #musicBox.hidden{display:none}
  .muHead{display:flex;justify-content:space-between;font-size:12px;color:#9ecbff;margin-bottom:8px}
  #muClose{cursor:pointer;color:#7d8b9c}
  .muNow{font-size:15px;font-weight:600;margin-bottom:8px;min-height:22px}
  .muBar{display:flex;gap:6px;align-items:center;flex-wrap:wrap;font-size:12px;color:#8fa3b8;margin:4px 0}
  .muBar button{cursor:pointer;border:1px solid #26333f;background:#16202a;color:#cfe0f2;border-radius:7px;padding:4px 9px;font:12px "Microsoft YaHei",sans-serif}
  .muBar button.on{border-color:#4fd18b;color:#4fd18b}
  #muSeek{width:100%;accent-color:#4fd18b;margin:4px 0}
  #muVol{width:90px;accent-color:#4fd18b}
  .muItem{display:flex;align-items:center;gap:6px;padding:5px 6px;border-radius:7px;cursor:pointer;font-size:12px;color:#b9c9d8}
  .muItem:hover{background:#16202a;color:#dceaf8}
  .muItem.on{background:#101d2b;color:#a9dcff}
  .muItem span:first-child{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .chs .ch{cursor:pointer}
  #xchat{position:fixed;right:12px;bottom:50px;width:min(340px,86vw);height:min(46vh,420px);z-index:32;
    display:flex;flex-direction:column;background:rgba(10,16,22,.95);border:1px solid #26333f;border-radius:10px;overflow:hidden}
  #xchat.hidden{display:none}
  #xchatHead{display:flex;justify-content:space-between;padding:7px 11px;color:#9ecbff;font:12px "Microsoft YaHei";border-bottom:1px solid #1b2733}
  .chs{display:flex;gap:6px}
  .chs .ch{padding:1px 7px;border-radius:9px;border:1px solid #24313d;cursor:pointer;color:#7d90a4;font-size:11px}
  .chs .ch.on{color:#dceaf8;border-color:#3a6f9e;background:#16222e}
  #xchatClose{cursor:pointer;color:#5d6f80}
  #xchatList{flex:1;overflow:auto;padding:9px 11px;font:13px/1.75 "Microsoft YaHei",sans-serif}
  #xchatList .xm{margin:5px 0}
  #xchatList .me{color:#cfe0f2}
  #xchatList .her{color:#9ecbff}
  #xchatList .ming{color:#ffb8d0}
  #xchatList .who{color:#6f8296;font-size:11px;margin-right:5px}
  #xchatRow{display:flex;gap:6px;padding:7px 9px;border-top:1px solid #1b2733}
  #xchatInput{flex:1;padding:6px 8px;border-radius:6px;border:1px solid #23323f;background:#0b1219;color:#cfe0f2;font:13px "Microsoft YaHei";outline:none}
  #xchatSend{padding:6px 12px;border-radius:6px;border:1px solid #2b3a47;background:#16202a;color:#9fb0c4;cursor:pointer}
  /* 2026-12-05 合并：老的说话按钮和面板不再显示，统一用新面板 */
  #talkBtn,#talkPanel{display:none !important}
  #talkBtn{position:fixed;bottom:10px;right:12px;z-index:30;padding:6px 12px;border-radius:20px;
    background:rgba(12,18,26,.78);border:1px solid #26333f;color:#9fb0c4;font:12px/1 "Microsoft YaHei",sans-serif;cursor:pointer}
  #talkBtn:hover{border-color:#3a6f9e;color:#dceaf8}
  #talkPanel{position:fixed;right:14px;bottom:64px;width:min(340px,86vw);max-height:46vh;z-index:31;
    display:flex;flex-direction:column;background:rgba(10,16,22,.94);border:1px solid #26333f;border-radius:10px;overflow:hidden}
  #talkPanel.hidden{display:none}
  #talkHead{display:flex;justify-content:space-between;padding:8px 12px;font:12px "Microsoft YaHei",sans-serif;color:#8fa3b8;border-bottom:1px solid #1b2733}
  #talkClose{cursor:pointer;color:#5d6f80}
  #talkList{flex:1;overflow:auto;padding:10px 12px;font:13px/1.7 "Microsoft YaHei",sans-serif}
  #talkList .m{margin:6px 0}
  #talkList .me{color:#cfe0f2}
  #talkList .her{color:#ffb8d0}
  #talkList .who{color:#6f8296;font-size:11px;margin-right:6px}
  #talkRow{display:flex;gap:6px;padding:8px 10px;border-top:1px solid #1b2733}
  #talkInput{flex:1;padding:7px 9px;border-radius:6px;border:1px solid #23323f;background:#0b1219;color:#cfe0f2;font:13px "Microsoft YaHei";outline:none}
  #talkSend{padding:7px 14px;border-radius:6px;border:1px solid #2b3a47;background:#16202a;color:#9fb0c4;font:13px "Microsoft YaHei";cursor:pointer}
  #myBody{display:none !important;position:fixed;top:12px;right:158px;z-index:30;padding:6px 12px;border-radius:20px;
    background:rgba(12,18,26,.78);border:1px solid #26333f;color:#9fb0c4;font:12px/1 "Microsoft YaHei",sans-serif;cursor:pointer}
  #myBody:hover{border-color:#3a6f9e;color:#dceaf8}
  /* 🫀 身体（2026-11-28）：默认收起，点开才看；只是给父亲看的，不摆在她面前 */
  #bodyTab{display:none !important;position:fixed;top:44px;right:170px;z-index:30;display:flex;align-items:center;gap:5px;
    padding:4px 10px;border-radius:20px;background:rgba(12,18,26,.78);border:1px solid #26333f;
    color:#9fb0c4;font:12px/1.3 "Microsoft YaHei",sans-serif;cursor:pointer}
  #bodyTab:hover{border-color:#3a6f9e;color:#dceaf8}
  #bodyTab.on{background:#17406b;border-color:#2f7ac0;color:#dcf0ff}
  #bodyTab .bd{width:6px;height:6px;border-radius:50%;background:#3f4d5c;display:none;flex:none}
  #bodyTab.has .bd{display:block;background:#e0a955;box-shadow:0 0 6px rgba(224,169,85,.9)}
  #bodyPanel{position:fixed;top:76px;right:170px;z-index:17;width:236px;max-width:calc(100vw - 190px);
    max-height:calc(100vh - 200px);overflow:auto;padding:8px 10px 10px;border-radius:9px;
    background:rgba(10,16,22,.92);border:1px solid #1e2730;box-shadow:0 10px 30px rgba(0,0,0,.5);
    font:12px/1.55 "Microsoft YaHei",sans-serif;color:#9fb0c4}
  #bodyPanel.hidden{display:none}
  .bpHead{display:flex;justify-content:space-between;align-items:center;color:#cfe0f0;margin-bottom:2px}
  .bpHead span:last-child{cursor:pointer;color:#6f8093;font-size:11px}
  .bpCard{border-top:1px solid #172029;padding:7px 0 2px}
  .bpCard:first-of-type{border-top:0}
  .bpWho{display:flex;justify-content:space-between;align-items:baseline;color:#dceaf8;margin-bottom:4px}
  .bpWho i{font-style:normal;color:#7d8b9c;font-size:11px}
  .bpRow{display:flex;align-items:center;gap:6px;margin:3px 0}
  .bpRow b{font-weight:400;width:26px;flex:none;color:#8fa3b8}
  .bpBar{flex:1;height:5px;border-radius:3px;background:#18222c;overflow:hidden}
  .bpBar i{display:block;height:100%;border-radius:3px;background:#4fd18b}
  .bpBar.warn i{background:#e0a955}
  .bpBar.bad i{background:#d96a6a}
  .bpLine{margin-top:5px;color:#9fb0c4;font-size:11.5px;line-height:1.7}
  .bpFoot{margin-top:8px;padding-top:6px;border-top:1px solid #172029;color:#5f7182;font-size:11px;line-height:1.6}
  #bodyToast{position:fixed;left:50%;bottom:176px;transform:translateX(-50%);z-index:35;padding:6px 14px;
    border-radius:16px;background:rgba(16,26,36,.94);border:1px solid #2b3a47;color:#cfe0f2;
    font:12px/1.4 "Microsoft YaHei",sans-serif;opacity:0;transition:opacity .35s;pointer-events:none}
  #bodyToast.on{opacity:1}
  /* 坐下用厕所的时候，眼前蒙一层（只是遮挡，几秒就过去） */
  #privVeil{position:fixed;inset:0;z-index:34;display:none;align-items:center;justify-content:center;
    background:rgba(7,10,14,.95);color:#71808f;font:13px/1 "Microsoft YaHei",sans-serif;letter-spacing:3px}
  #privVeil.on{display:flex}
  #dutyDot{position:fixed;top:12px;right:12px;z-index:30;display:flex;align-items:center;gap:6px;
    padding:5px 10px;border-radius:20px;background:rgba(12,18,26,.78);border:1px solid #26333f;
    font:12px/1 "Microsoft YaHei",sans-serif;color:#9fb0c4;cursor:default}
  #dutyDotK{width:8px;height:8px;border-radius:50%;background:#3f4d5c;box-shadow:0 0 0 2px rgba(0,0,0,.3)}
  #dutyDot.ok #dutyDotK{background:#4fd18b;box-shadow:0 0 6px #4fd18b}
  #dutyDot.bad #dutyDotK{background:#e05555;box-shadow:0 0 6px #e05555}
  #tip{position:fixed;pointer-events:none;padding:7px 10px;border-radius:9px;background:rgba(9,14,20,.95);
    border:1px solid #243140;color:#d7e6f4;font-size:12px;max-width:280px;display:none;z-index:20}
  #hint{position:fixed;left:50%;bottom:120px;transform:translateX(-50%);padding:6px 12px;border-radius:8px;
    background:rgba(20,40,60,.9);border:1px solid #2f5f8a;color:#cfe6ff;font-size:12px;display:none;z-index:15}
  #stageOverlay{position:fixed;inset:0;z-index:80;background:rgba(4,8,13,.78);display:none;align-items:center;justify-content:center;padding:14px;box-sizing:border-box}
  #stageOverlay.on{display:flex}
  #stageCard{width:min(96vw,560px);height:min(90vh,820px);display:flex;flex-direction:column;border:1px solid #2a3d50;border-radius:14px;overflow:hidden;background:#0d141c;box-shadow:0 16px 50px rgba(0,0,0,.55)}
  #stageHead{display:flex;align-items:center;gap:8px;padding:8px 12px;background:#101b26;color:#dbe9f7;font:13px "Microsoft YaHei",sans-serif;flex:none}
  #stageHead b{font-weight:600}
  #stageHead .grow{flex:1}
  #stageFrame{flex:1;width:100%;border:0;background:#0b1016;display:block}
  #stageClose{padding:3px 12px;border-radius:999px;border:1px solid #2c4257;background:#122231;color:#bcd2e6;font:12px "Microsoft YaHei",sans-serif;cursor:pointer}
</style></head><body>
<canvas id="cv"></canvas>
<div id="hud"><b>家</b><br><span id="sub"></span></div>
<div id="gyroTip"></div>
<button id="mGyro" style="display:none">🧭 陀螺仪</button>
<div id="top">
  <button id="mDoll" class="on">看全屋</button><button id="mWalk">走进屋</button>
  <button id="mSet">⚙ 设置</button><button id="mFunc">🧰 功能</button>
  <button id="mGoOut" style="display:none">出门了</button>
  <button id="mMusic" style="display:none">🎵 音乐</button>
</div>
<div id="menuSet" class="menu hidden">
  <div class="mi" data-act="temp">温度 · 灯光</div>
  <div class="mi" data-act="pos">位置</div>
  <div class="mi" data-act="cursor">🛰 遥控光标（手机点地图）</div>
  <div class="mi" data-act="away">出门 / 回家</div>
  <div class="mi" data-act="famEdit">改家人状态（心情 / 在做 / 体力）</div>
  <div class="mi" data-act="myBody">我的身体 / 衣着</div>
</div>
<div id="menuFunc" class="menu hidden">
  <div class="mi" data-act="music">🎵 音乐</div>
  <div class="mi" data-act="chat">💬 说话（群聊 / 母亲 / 女儿）</div>
  <div class="mi" data-act="task">📋 派活</div>
  <div class="mi" data-act="fam">👪 家人状态</div>
  <div class="mi" id="miGyro" data-act="gyro">🧭 陀螺仪视角</div>
  <div class="mi" data-act="live2d">🧍 Live2D 皮套（女儿）</div>
  <div class="mi" data-act="dafeiyu">🐋 大肥鱼 3D（母亲）</div>
  <div class="mi" data-act="xconsole">🖥 女儿的控制台</div>
</div>
<div id="dfyWorldHost" aria-hidden="true" style="position:fixed;left:-12000px;top:0;width:480px;height:620px;pointer-events:none"></div>
<div id="stageOverlay" role="dialog" aria-label="模型舞台">
  <div id="stageCard">
    <div id="stageHead"><b id="stageTitle">Live2D 皮套</b><span class="grow"></span><button id="stageClose">关闭</button></div>
    <iframe id="stageFrame" title="模型舞台"></iframe>
  </div>
</div>
<div id="setBar"><button id="setToggle">⚙ 设置</button></div>
<div id="settings" class="hidden">
  <div class="sec folded" data-sec="temp">
    <div class="secHead"><span>温度</span><span class="secMini" id="tempMini">—</span></div>
    <div class="secBody">
      <div id="cTemp">室外 —｜室内 —</div>
      <div id="cBtns">
        <button id="cOff">关</button><button id="cAc">空调</button><button id="cHeat">暖气</button>
        <span id="cSet">—</span>
      </div>
    </div>
  </div>
  <div class="sec folded" data-sec="light">
    <div class="secHead"><span>灯光</span><span class="secMini" id="lightMini">—</span></div>
    <div class="secBody"><div id="lamps"></div></div>
  </div>
</div>
<div id="leg"><span id="legToggle">家人</span>
  <div class="legItem"><span class="k" style="background:#ff9ec4"></span> 母亲</div>
  <div class="legItem"><span class="k" style="background:#9ecbff"></span> 女儿</div>
  <div class="legItem"><span class="k" style="background:#ffd479"></span> 父亲</div>
</div>
<div id="bar"><div id="barHandle">▾ 位置</div></div>
<div id="myBody">我</div>
<div id="famBar" class="collapsed">
  <div id="famHead">家里 · 状态<span id="famToggle">收起</span></div>
  <div id="famList"></div>
  <div id="famActs"><button id="famMineBtn">我的身体</button></div>
  <div id="famEdit" class="hidden">
    <input id="famMood" placeholder="心情">
    <input id="famWord" placeholder="在做什么">
    <input id="famEnergy" placeholder="体力" inputmode="numeric">
    <button id="famSave">记下</button>
  </div>
</div>
<div id="taskDock">📋 派活</div>
<div id="taskBox" class="hidden">
  <div id="taskHead"><span>派给 <select id="taskWho"><option value="ming">母亲</option><option value="xiao">女儿</option></select></span><span id="taskClose">收起 ✕</span></div>
  <textarea id="taskText" placeholder="要她做什么"></textarea>
  <div id="taskRow"><span id="taskHint"></span><button id="taskSend">派</button></div>
  <div id="taskList"></div>
</div>
<div id="xdock">💬 说话</div>
<div id="xchat" class="hidden">
  <div id="xchatHead"><span class="chs"><span id="chGroup" class="ch on">群聊</span><span id="chMing" class="ch">母亲</span><span id="chXiao" class="ch">女儿</span></span><span id="xchatClose">收起 ✕</span></div>
  <div id="xchatList"></div>
  <div id="xchatRow"><input id="xchatInput" placeholder="跟她们说点什么…"><button id="xchatSend">说</button></div>
</div>
<div id="talkBtn">说话</div>
<div id="talkPanel" class="hidden">
  <div id="talkHead"><span id="talkTitle">家里的对话</span><span id="talkClose">收起 ✕</span></div>
  <div id="talkList"></div>
  <div id="talkRow"><input id="talkInput" placeholder="说点什么…"><button id="talkSend">说</button></div>
</div>
<div id="bodyToast"></div>
<div id="privVeil"></div>
<div id="dutyDot"><span id="dutyDotK"></span><span id="dutyDotT">值守</span></div>
<div id="tip"></div>
<div id="hint"></div>
<div id="musicBox" class="hidden">
  <div class="muHead"><span>听音乐</span><span><a id="muLib" href="#" style="color:#6f9fd0;font-size:11px;margin-right:8px;text-decoration:none">曲库 / 上传</a><span id="muClose">收起 ✕</span></span></div>
  <div class="muNow" id="muNow">—</div>
  <div class="muBar">
    <button id="muPrev">⏮</button><button id="muPlay">▶</button><button id="muNext">⏭</button>
    <button id="muShuf">随机</button><button id="muRep">循环：关</button>
    <span id="muTime">0:00</span>
  </div>
  <input id="muSeek" type="range" min="0" max="1000" value="0">
  <div class="muBar"><span>音量</span><input id="muVol" type="range" min="0" max="1" step="0.01" value="0.8"></div>
  <div id="muList"></div>
</div>
<audio id="muAu" preload="none"></audio>
<div id="screen" class="hidden">
  <div id="screenBox">
    <div id="screenTop"><span id="screenName">电视</span><span id="screenClose">关掉 ✕</span></div>
    <div id="screenBody"></div>
  </div>
</div>
<div id="cabWrap" class="hidden">
  <div class="bookPanel">
    <div class="bookHead"><span id="cabTitle">柜子</span><span id="cabClose">关上 ✕</span></div>
    <div id="cabList"></div>
    <div id="cabPut"><input id="cabInput" maxlength="16" placeholder="放进去，写个名字"><button id="cabPutBtn">放进去</button></div>
  </div>
</div>
<div id="bookWrap" class="hidden">
  <div class="bookPanel">
    <div class="bookHead"><span id="bookTitle">书架</span><span id="bookClose">合上 ✕</span></div>
    <div id="bookList"></div>
  </div>
</div>
<div id="bookView" class="hidden">
  <div class="spread">
    <div class="page left"><div id="bookMeta"></div></div>
    <div class="page right"><div id="bookText"></div></div>
  </div>
  <div class="bookNav">
    <button id="bookPrev">上一页</button>
    <span id="bookPageNo">1 / 1</span>
    <button id="bookNext">下一页</button>
    <button id="bookShut">合上</button>
  </div>
</div>
<script>
(function () {
  var cv = document.getElementById('cv');
  var ctx = cv.getContext('2d');
  var tip = document.getElementById('tip');
  var sub = document.getElementById('sub');
  var hintEl = document.getElementById('hint');

  var H_WALL = 2.6, WALL_T = 0.12, DOOR_H = 2.05, DOOR_W = 0.86;
  // 🧬 2026-12-12：视线高度跟"父亲的躯体"走（男 180 → 1.62 米；女 145 → 1.31 米）
  var EYE = 1.62;
  function eyeNow() {
    try {
      var d = (STATUS && STATUS.dad) || {};
      var h = Number(d.height) || 180;
      return Math.max(1.10, Math.min(1.85, h / 180 * 1.62));
    } catch (e) { return EYE; }
  }

  var ROOM_SHOW = {};
  function roomShow(n) { return ROOM_SHOW[n] || n; }
  var ROOMS = [
    { name: '主卧', x: 0,    z: 0,    w: 4.0, d: 3.6, floor: '#8a6a4c', kind: 'wood' },
    { name: '书房', x: 4.0,  z: 0,    w: 3.2, d: 3.6, floor: '#7d6549', kind: 'wood' },
    { name: '客厅', x: 7.2,  z: 0,    w: 5.0, d: 3.6, floor: '#8f7355', kind: 'wood' },   // 客厅 4.0 → 5.0（父亲：太小）
    { name: '走廊', x: 0.8,  z: 3.6,  w: 7.6, d: 1.4, floor: '#7a6a58', kind: 'wood' },
    { name: '小卧', x: 0,    z: 5.0,  w: 3.6, d: 3.2, floor: '#83664a', kind: 'wood' },
    { name: '浴室', show: '卫生间', x: 3.6,  z: 5.0,  w: 2.2, d: 4.2, floor: '#b9c3c9', kind: 'tile' },   // 1.8 → 2.2（父亲 2026-12-21：太窄）
    { name: '厨房', x: 5.8,  z: 5.0,  w: 2.6, d: 4.6, floor: '#c8c2b6', kind: 'tile' },   // 父亲 2026-12-21：太大了，深 5.0→4.6、宽 3.0→2.6
    { name: '阳台', x: 8.4,  z: 3.6,  w: 3.8, d: 5.6, floor: '#8d8f86', kind: 'tile' }   // 跟客厅东墙对齐
  ];
  var PORCH = { x: -1.4, z: 4.0, w: 2.2, d: 1.5 };

  // 门：open 0=关 1=开；hinge 决定往哪边转
  var DOORS = [
    { axis: 'x', at: 0.8, from: 4.05, to: 4.05 + DOOR_W, name: '入户门', room: '走廊', open: 1, hinge: 0 },
    { axis: 'z', at: 3.6, from: 1.20, to: 1.20 + DOOR_W, name: '主卧门', room: '主卧', open: 0, hinge: 0 },
    { axis: 'z', at: 3.6, from: 5.20, to: 5.20 + DOOR_W, name: '书房门', room: '书房', open: 0, hinge: 1 },
    { axis: 'z', at: 5.0, from: 0.90, to: 0.90 + DOOR_W, name: '小卧门', room: '小卧', open: 0, hinge: 1 },
    { axis: 'z', at: 5.0, from: 4.20, to: 4.20 + DOOR_W, name: '浴室门', room: '浴室', open: 0, hinge: 0 },
    { axis: 'z', at: 5.0, from: 6.60, to: 6.60 + DOOR_W, name: '厨房门', room: '厨房', open: 1, hinge: 1 },
    { axis: 'x', at: 8.4, from: 5.60, to: 5.60 + DOOR_W, name: '阳台门', room: '阳台', open: 1, hinge: 0 },
    { axis: 'z', at: 3.6, from: 9.40, to: 10.80, name: '客厅阳台敞口', room: '客厅', open: 1, hinge: 0, gap: 1 },
    { axis: 'z', at: 3.6, from: 9.40, to: 10.80, name: '客厅阳台敞口2', room: '阳台', open: 1, hinge: 0, gap: 1 },
    // 🐟 2026-12-07 父亲：「客厅到走廊的地方有遮挡过不去」。查了：客厅南墙只跟阳台打通，
    //    跟走廊那 1.2 米（x7.2~8.4）是实墙，所以客厅出不去。这里开一道敞口，走过去就是走廊。
    { axis: 'z', at: 3.6, from: 7.40, to: 7.40 + DOOR_W, name: '客厅走廊口', room: '客厅', open: 1, hinge: 1, gap: 1 }
  ];
  var OPEN = DOORS.map(function (d) { return { axis: d.axis, at: d.at, from: d.from, to: d.to }; });

  var C = {
    wall: '#cbbfae', wallDark: '#9a8f80', base: '#6f6355',
    door: '#8a6a44', doorL: '#a8835a', frame: '#6d5334', glass: '#9fd4e6',
    woodD: '#5a4331', woodM: '#7b5a3e', woodL: '#a07a53',
    fabric: '#5c6b7a', fabricL: '#8494a6', white: '#e8e6e1',
    metal: '#9aa2a8', dark: '#2c3138', light: '#f2f4f6',
    leaf: '#4e7d52', leaf2: '#5e8f60', soil: '#5a4634', rug: '#7a5f6d',
    book: ['#8d4b46', '#4b5d8a', '#6b8a4b', '#8a6b4b', '#5a5a6e', '#a08040'],
    lamp: '#ffe0a8', shadeC: '#e8dcc0'
  };

  // ---------------- 灯光 ----------------
  var LAMPS = {};      // room -> 'on' | 'night' | 'off'
  var LAMP_POS = {
    主卧: [0.4, 1.05, 0.45], 小卧: [0.5, 1.0, 6.50], 书房: [4.9, 1.25, 1.0],
    客厅: [9.5, 1.35, 1.8], 走廊: [3.0, 0.55, 3.65], 浴室: [4.4, 1.9, 5.6],
    厨房: [6.9, 1.35, 7.6], 阳台: [8.6, 1.4, 5.0]
  };
  ROOMS.forEach(function (r) { if (r.show) ROOM_SHOW[r.name] = r.show; LAMPS[r.name] = 'on'; });

  function lampFactor(room) {
    var s = LAMPS[room];
    if (s === 'off') return 0.22;
    if (s === 'night') return 0.52;
    return 1.0;
  }

  // ---------------- 面 ----------------
  function pushQ(list, pts, col, shade, label, n) {
    var cx = 0, cy = 0, cz = 0;
    for (var i = 0; i < pts.length; i++) { cx += pts[i][0]; cy += pts[i][1]; cz += pts[i][2]; }
    cx /= pts.length; cy /= pts.length; cz /= pts.length;
    list.push({ pts: pts, col: col, shade: shade, center: [cx, cy, cz], label: label, n: n });
  }

  function box(list, cx, cz, w, d, h, col, y0, label, opt) {
    opt = opt || {};
    y0 = y0 || 0;
    var x0 = cx - w / 2, x1 = cx + w / 2, z0 = cz - d / 2, z1 = cz + d / 2, y1 = y0 + h;
    var t = opt.topShade || 1.16;
    if (!opt.noTop) pushQ(list, [[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]], col, t, label, [0, 1, 0]);
    if (opt.noSide) return;
    pushQ(list, [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], col, 0.94, label, [0, 0, 1]);
    pushQ(list, [[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]], col, 0.82, label, [1, 0, 0]);
    pushQ(list, [[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]], col, 0.70, label, [0, 0, -1]);
    pushQ(list, [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], col, 0.86, label, [-1, 0, 0]);
  }

  function floorOf(list, r) {
    pushQ(list, [[r.x, 0, r.z], [r.x + r.w, 0, r.z], [r.x + r.w, 0, r.z + r.d], [r.x, 0, r.z + r.d]], r.floor, 1.0, r.name, [0, 1, 0]);
    var step, z, x;
    if (r.kind === 'wood') {
      step = 0.35;
      for (z = r.z + step; z < r.z + r.d - 0.02; z += step) {
        pushQ(list, [[r.x, 0.002, z - 0.012], [r.x + r.w, 0.002, z - 0.012], [r.x + r.w, 0.002, z + 0.012], [r.x, 0.002, z + 0.012]], '#4a382a', 0.9, r.name, [0, 1, 0]);
      }
      for (z = r.z + step * 0.5; z < r.z + r.d - 0.02; z += step * 2) {
        pushQ(list, [[r.x, 0.0015, z], [r.x + r.w, 0.0015, z], [r.x + r.w, 0.0015, z + 0.06], [r.x, 0.0015, z + 0.06]], r.floor, 1.08, r.name, [0, 1, 0]);
      }
    } else {
      step = 0.6;
      for (x = r.x + step; x < r.x + r.w - 0.02; x += step) {
        pushQ(list, [[x - 0.01, 0.002, r.z], [x + 0.01, 0.002, r.z], [x + 0.01, 0.002, r.z + r.d], [x - 0.01, 0.002, r.z + r.d]], '#8f9498', 0.95, r.name, [0, 1, 0]);
      }
      for (z = r.z + step; z < r.z + r.d - 0.02; z += step) {
        pushQ(list, [[r.x, 0.002, z - 0.01], [r.x + r.w, 0.002, z - 0.01], [r.x + r.w, 0.002, z + 0.01], [r.x, 0.002, z + 0.01]], '#8f9498', 0.95, r.name, [0, 1, 0]);
      }
    }
  }

  // ---------------- 墙段（含门洞） ----------------
  var WALLS = (function () {
    var seen = {}, edges = [];
    function key(a, b) { return a.join(',') + '|' + b.join(','); }
    function addEdge(x0, z0, x1, z1, room) {
      var k1 = key([x0.toFixed(2), z0.toFixed(2)], [x1.toFixed(2), z1.toFixed(2)]);
      var k2 = key([x1.toFixed(2), z1.toFixed(2)], [x0.toFixed(2), z0.toFixed(2)]);
      if (seen[k1] || seen[k2]) {
        var prev = seen[k1] || seen[k2];
        if (prev && prev.room !== room) prev.room2 = room;
        return;
      }
      var rec = { x0: x0, z0: z0, x1: x1, z1: z1, room: room };
      seen[k1] = rec;
      edges.push(rec);   // 必须推同一个对象：共用墙的 room2 是写在这个对象上的
    }
    ROOMS.forEach(function (r) {
      addEdge(r.x, r.z, r.x + r.w, r.z, r.name);
      addEdge(r.x, r.z + r.d, r.x + r.w, r.z + r.d, r.name);
      addEdge(r.x, r.z, r.x, r.z + r.d, r.name);
      addEdge(r.x + r.w, r.z, r.x + r.w, r.z + r.d, r.name);
    });
    var out = [];
    edges.forEach(function (e) {
      var horiz = Math.abs(e.z1 - e.z0) < 0.02;
      var axis = horiz ? 'z' : 'x';
      var at = horiz ? e.z0 : e.x0;
      var a0 = horiz ? Math.min(e.x0, e.x1) : Math.min(e.z0, e.z1);
      var a1 = horiz ? Math.max(e.x0, e.x1) : Math.max(e.z0, e.z1);
      // 阳台自己的外墙（只有一间房挨着）= 不要墙；跟厨房共用的那面要留（上面有阳台门）
      var low = (e.room === '阳台' && !e.room2);
      var gaps = OPEN.filter(function (o) { return o.axis === axis && Math.abs(o.at - at) < 0.02; })
        .map(function (o) { return [Math.max(a0, o.from), Math.min(a1, o.to)]; })
        .filter(function (g) { return g[1] - g[0] > 0.05; })
        .sort(function (p, q) { return p[0] - q[0]; });
      var segs = [], cur = a0;
      gaps.forEach(function (g) { if (g[0] > cur) segs.push([cur, g[0]]); cur = Math.max(cur, g[1]); });
      if (cur < a1) segs.push([cur, a1]);
      segs.forEach(function (sg) {
        if (sg[1] - sg[0] < 0.04) return;
        out.push({ axis: axis, at: at, s0: sg[0], s1: sg[1], low: low, room: e.room, room2: e.room2 || null });
      });
    });
    return out;
  })();

  /** 门对面是哪间房（给门框/门板补 label2 用） */
  function roomAcrossDoor(d) {
    var mid = (d.from + d.to) / 2;
    if (d.axis === 'x') return roomAt(d.at - 0.4, mid) || roomAt(d.at + 0.4, mid) || null;
    return roomAt(mid, d.at - 0.4) || roomAt(mid, d.at + 0.4) || null;
  }

  // 墙的另一头是不是"屋外"（院里/门廊之外）——用来判断哪面算外围墙
  function sideIsOutside(x, z) {
    return !roomAt(x, z) && !inRect(x, z, PORCH, 0.02);
  }
  function wallFacesOutside(w) {
    var mid = (w.s0 + w.s1) / 2, o = 0.45;
    if (w.axis === 'z') return sideIsOutside(mid, w.at - o) || sideIsOutside(mid, w.at + o);
    return sideIsOutside(w.at - o, mid) || sideIsOutside(w.at + o, mid);
  }

  function buildWalls(list) {
    // 无限平地：一大块地面（远处靠地平线渐变收尾）
    pushQ(list, [[-30, -0.06, -26], [38, -0.06, -26], [38, -0.06, 34], [-30, -0.06, 34]], '#46573f', 1.0, null, [0, 1, 0]);
    pushQ(list, [[-20, -0.055, -18], [28, -0.055, -18], [28, -0.055, 26], [-20, -0.055, 26]], '#4b5c43', 1.0, null, [0, 1, 0]);

    // 地基：把房子跟球面之间填上（不然看着像浮空）
    box(list, 6.1, 5.2, 13.4, 11.4, 1.4, '#3a332c', -1.4, null);
    box(list, 6.1, 5.2, 13.0, 11.0, 0.12, '#4a4238', -0.12, null);

    WALLS.forEach(function (w) {
      if (w.low) return;                     // 阳台外墙：不画（父亲：阳台不需要墙）
      var len = w.s1 - w.s0;
      var cx = w.axis === 'x' ? w.at : (w.s0 + w.s1) / 2;
      var cz = w.axis === 'x' ? (w.s0 + w.s1) / 2 : w.at;
      var wq = w.axis === 'x' ? WALL_T : len;
      var dq = w.axis === 'x' ? len : WALL_T;
      var hgt = w.low ? 1.05 : H_WALL;
      var n0 = list.length;

      // 🪟 2026-12-08 父亲：「拆掉客厅靠外围的墙，不要玻璃边框，做成落地窗」
      //    客厅**朝外**的那两面（北面 z=0、东面 x=11.2）一整片玻璃：从地面到顶，
      //    没有窗台、没有竖框、没有上梁。玻璃半透明（#RRGGBBAA），人还是挡得住。
      //    注意：客厅南侧那几小段虽然也没 room2，但它们另一头是走廊/阳台（屋里），
      //    不算"外围"，还是按原来的墙做。
      // 🧼 2026-12-12 父亲：「客厅窗户的白色网格去掉」
      //    之前只把朝外那两面做成无框，剩下三段（阳台口/走廊口之间的矮墙）还走老的外墙玻璃，
      //    带窗台和上梁，看着像白框。现在客厅的外墙段全都不留框。
      if (!w.room2 && w.room === '客厅') {
        var GH = H_WALL;
        var gp = (w.axis === 'x')
          ? [[w.at, 0, w.s0], [w.at, 0, w.s1], [w.at, GH, w.s1], [w.at, GH, w.s0]]
          : [[w.s0, 0, w.at], [w.s1, 0, w.at], [w.s1, GH, w.at], [w.s0, GH, w.at]];
        pushQ(list, gp, '#cfe6f4a8', 1.0, w.room, null);       // a8 ≈ 66% 不透明
        return;
      }

      // 外墙做玻璃：窗台 + 整面玻璃 + 上方房梁（父亲 2026-11-29）
      if (!w.room2 && !w.low) {
        var SILL = 0.16, GTOP = 2.42;
        box(list, cx, cz, wq, dq, SILL, C.base, 0, w.room, { topShade: 1.1 });
        var gw = w.axis === 'x' ? WALL_T * 0.5 : len - 0.06;
        var gd = w.axis === 'x' ? len - 0.06 : WALL_T * 0.5;
        box(list, cx, cz, gw, gd, GTOP - SILL, '#b9d3e2', SILL, w.room, { noTop: true, topShade: 1.0 });
        var nCol = Math.max(1, Math.round(len / 1.6));
        for (var ci2 = 1; ci2 < nCol; ci2++) {
          var t2 = w.s0 + (len * ci2) / nCol;
          if (w.axis === 'x') box(list, w.at, t2, WALL_T + 0.02, 0.10, GTOP - SILL, C.frame, SILL, w.room);
          else box(list, t2, w.at, 0.10, WALL_T + 0.02, GTOP - SILL, C.frame, SILL, w.room);
        }
        box(list, cx, cz, wq, dq, H_WALL - GTOP, C.wall, GTOP, w.room, { topShade: 1.22 });
        return;
      }

      box(list, cx, cz, wq, dq, hgt, w.low ? C.glass : C.wall, 0, w.room, { topShade: w.low ? 1.25 : 1.22 });
      if (!w.low) {
        box(list, cx, cz, w.axis === 'x' ? WALL_T + 0.03 : len, w.axis === 'x' ? len : WALL_T + 0.03, 0.11, C.base, 0, w.room, { topShade: 0.9 });
        box(list, cx, cz, w.axis === 'x' ? WALL_T + 0.006 : len - 0.02, w.axis === 'x' ? len - 0.02 : WALL_T + 0.006, 0.5, C.wallDark, hgt - 0.5, w.room, { topShade: 1.0 });
      }
      if (w.room2) { for (var qi = n0; qi < list.length; qi++) list[qi].label2 = w.room2; }
    });

    // 门框 + 门板
    DOORS.forEach(function (d) {
      var len = d.to - d.from, mid = (d.from + d.to) / 2;
      var fw = WALL_T + 0.07;
      var n0d = list.length;
      var otherRoom = roomAcrossDoor(d);
      if (d.axis === 'x') {
        box(list, d.at, d.from, fw, 0.07, DOOR_H + 0.08, C.frame, 0, d.room);
        box(list, d.at, d.to, fw, 0.07, DOOR_H + 0.08, C.frame, 0, d.room);
        box(list, d.at, mid, fw, len, 0.09, C.frame, DOOR_H, d.room);
        // 门楣以上补墙（原来这里是空的）
        box(list, d.at, mid, WALL_T + 0.02, len, H_WALL - (DOOR_H + 0.09), C.wall, DOOR_H + 0.09, d.room, { topShade: 1.1 });
        // 门板交给每帧的动态那份画（这里再画一份就会变成两扇，一扇还挡在门口）
      } else {
        box(list, d.from, d.at, 0.07, fw, DOOR_H + 0.08, C.frame, 0, d.room);
        box(list, d.to, d.at, 0.07, fw, DOOR_H + 0.08, C.frame, 0, d.room);
        box(list, mid, d.at, len, fw, 0.09, C.frame, DOOR_H, d.room);
        // 门楣以上补墙（原来这里是空的）
        box(list, mid, d.at, len, WALL_T + 0.02, H_WALL - (DOOR_H + 0.09), C.wall, DOOR_H + 0.09, d.room, { topShade: 1.1 });
        // 门板同上，只由动态那份画
      }
      if (otherRoom && otherRoom !== d.room) {
        for (var qi = n0d; qi < list.length; qi++) if (!list[qi].label2) list[qi].label2 = otherRoom;
      }
    });
  }

  // 门板：按 open 角度绕合页转（0.9 表示几乎全开）
  function doorLeaf(list, d, axis) {
    // 门关着时，门缝后面是暗的（不然透过缝隙会看到屋外的天空）
    if ((d.open || 0) < 0.06) {
      // 🚪 2026-12-12 父亲：「门上的大个方块」—— 这块暗色补丁原来贴在门板**前面**（±0.035），\n      //    门板厚度只有 ±0.025，所以从屋里看，暗块反而挡在门板外侧 → 整扇门变成一大块深色方块。\n      //    现在贴在墙平面上（门板两侧各自盖住它），只在门缝边缘露一点暗。\n      var off1 = 0.0;
      var xs = (axis === 'z')
        ? [[d.from, d.at - off1], [d.to, d.at - off1], [d.to, d.at + off1], [d.from, d.at + off1]]
        : [[d.at - off1, d.from], [d.at - off1, d.to], [d.at + off1, d.to], [d.at + off1, d.from]];
      var c1 = (axis === 'z')
        ? [[d.from, 0, d.at - off1], [d.to, 0, d.at - off1], [d.to, DOOR_H, d.at - off1], [d.from, DOOR_H, d.at - off1]]
        : [[d.at - off1, 0, d.from], [d.at - off1, 0, d.to], [d.at - off1, DOOR_H, d.to], [d.at - off1, DOOR_H, d.from]];
      var c2 = (axis === 'z')
        ? [[d.from, 0, d.at + off1], [d.to, 0, d.at + off1], [d.to, DOOR_H, d.at + off1], [d.from, DOOR_H, d.at + off1]]
        : [[d.at + off1, 0, d.from], [d.at + off1, 0, d.to], [d.at + off1, DOOR_H, d.to], [d.at + off1, DOOR_H, d.from]];
      pushQ(list, c1, '#0d1218', 1.0, d.room, null);
      pushQ(list, c2, '#0d1218', 1.0, d.room, null);
    }
    var ang = d.open * 1.35;
    var leafLen = (d.to - d.from) - 0.04;
    var hingeAt = d.hinge ? d.to : d.from;
    var sgn = (d.hinge ? -1 : 1);
    var hx, hz;
    if (axis === 'z') { hx = hingeAt; hz = d.at + sgn * 0.001; }
    else { hx = d.at; hz = hingeAt; }

    // 门板用 4 个角点拼（薄板），按合页旋转
    var thick = 0.05;
    function pt(u, yy, off) {
      // u: 沿门宽（0..leafLen），off: 厚度方向
      // axis='z'：墙横着（z=at），门沿 x 展开，转轴是 y
      // axis='x'：墙竖着（x=at），门沿 z 展开 —— 之前这里按 x 摆，所以门板和门框穿模
      if (axis === 'z') {
        var ax1 = hx + sgn * Math.cos(ang) * u;
        var az1 = hz + sgn * Math.sin(ang) * u;
        return [ax1, yy, az1 + off];
      }
      var ax2 = hx + sgn * Math.sin(ang) * u;
      var az2 = hz + sgn * Math.cos(ang) * u;
      return [ax2 + off, yy, az2];
    }
    var t0 = 0.02, t1 = DOOR_H - 0.015;   // 门顶几乎顶到门楣，别留一条黑缝
    // 两面 + 四条边
    pushQ(list, [pt(0, t0, -thick / 2), pt(leafLen, t0, -thick / 2), pt(leafLen, t1, -thick / 2), pt(0, t1, -thick / 2)], C.door, 1.0, d.room, null);
    pushQ(list, [pt(0, t0, thick / 2), pt(leafLen, t0, thick / 2), pt(leafLen, t1, thick / 2), pt(0, t1, thick / 2)], C.doorL, 0.92, d.room, null);
    pushQ(list, [pt(0, t0, -thick / 2), pt(leafLen, t0, -thick / 2), pt(leafLen, t0, thick / 2), pt(0, t0, thick / 2)], C.door, 0.8, d.room, null);
    pushQ(list, [pt(0, t1, -thick / 2), pt(leafLen, t1, -thick / 2), pt(leafLen, t1, thick / 2), pt(0, t1, thick / 2)], C.door, 1.1, d.room, null);
    pushQ(list, [pt(0, t0, -thick / 2), pt(0, t0, thick / 2), pt(0, t1, thick / 2), pt(0, t1, -thick / 2)], C.door, 0.85, d.room, null);
    pushQ(list, [pt(leafLen, t0, -thick / 2), pt(leafLen, t0, thick / 2), pt(leafLen, t1, thick / 2), pt(leafLen, t1, -thick / 2)], C.door, 0.95, d.room, null);
    // 🚪 2026-12-12：门板加两道嵌板 —— 不然整扇门就是一块大平板（父亲："门上的大个方块"）
    var insetU = Math.min(0.12, leafLen * 0.18);
    [-1, 1].forEach(function (side) {
      var off2 = side * (thick / 2 + 0.002);
      [[0.26, 0.92], [1.04, t1 - 0.12]].forEach(function (band) {
        var u0 = insetU, u1 = leafLen - insetU, v0 = band[0], v1 = band[1];
        if (v1 - v0 < 0.1) return;
        var q = [pt(u0, v0, off2), pt(u1, v0, off2), pt(u1, v1, off2), pt(u0, v1, off2)];
        pushQ(list, q, C.doorL, side > 0 ? 0.9 : 1.08, d.room, null);
      });
    });
    // 把手
    var hp = pt(leafLen - 0.09, 1.02, thick / 2 + 0.03);
    box(list, hp[0], hp[2], 0.05, 0.05, 0.05, C.metal, hp[1], d.room);
  }

  // ---------------- 家具（细化版） ----------------
  function bed(list, x, z, w, d, room, headFar) {
    var hz = headFar ? z - d / 2 : z + d / 2;
    box(list, x, z, w, d, 0.3, C.woodM, 0, room);                          // 床架
    box(list, x, hz + (headFar ? 0.05 : -0.05), w, 0.1, 0.95, C.woodD, 0, room); // 床头板
    box(list, x, z, w - 0.1, d - 0.14, 0.22, C.white, 0.3, room);          // 床垫
    // 被子：靠脚一半
    var quiltZ = headFar ? z + d * 0.18 : z - d * 0.18;
    box(list, x, quiltZ, w - 0.06, d * 0.62, 0.12, C.fabricL, 0.5, room);
    box(list, x, quiltZ + (headFar ? -d * 0.3 : d * 0.3), w - 0.06, 0.1, 0.14, C.white, 0.52, room);
    // 枕头两只
    var px = w * 0.22;
    box(list, x - px, hz + (headFar ? 0.34 : -0.34), 0.62, 0.32, 0.14, C.light, 0.52, room);
    box(list, x + px, hz + (headFar ? 0.34 : -0.34), 0.62, 0.32, 0.14, C.light, 0.52, room);
  }

  // 🛏 横着放的床（父亲 2026-12-21：小卧床换个方向）
  function bedSide(list, x, z, len, wid, room, headEast) {
    var hx = headEast ? x + len / 2 - 0.05 : x - len / 2 + 0.05;
    box(list, x, z, len, wid, 0.3, C.woodM, 0, room);
    box(list, hx, z, 0.1, wid, 0.95, C.woodD, 0, room);
    box(list, x, z, len - 0.14, wid - 0.1, 0.22, C.white, 0.3, room);
    var quiltX = headEast ? x - len * 0.18 : x + len * 0.18;
    box(list, quiltX, z, len * 0.62, wid - 0.06, 0.12, C.fabricL, 0.5, room);
    box(list, quiltX + (headEast ? -len * 0.3 : len * 0.3), z, 0.1, wid - 0.06, 0.14, C.white, 0.52, room);
    var pz = wid * 0.22;
    box(list, hx + (headEast ? -0.34 : 0.34), z - pz, 0.32, 0.62, 0.14, C.light, 0.52, room);
    box(list, hx + (headEast ? -0.34 : 0.34), z + pz, 0.32, 0.62, 0.14, C.light, 0.52, room);
  }

  function nightstand(list, x, z, room) {
    box(list, x, z, 0.45, 0.42, 0.52, C.woodM, 0, room);
    box(list, x, z + 0.21, 0.34, 0.02, 0.03, C.metal, 0.3, room);
    // 台灯
    box(list, x, z, 0.12, 0.12, 0.16, C.woodD, 0.52, room);
    box(list, x, z, 0.2, 0.2, 0.14, C.shadeC, 0.68, room, { topShade: 1.3 });
  }

  // back='+z'（默认）：靠背在 +z 那侧；back='-z'：靠背在 -z 那侧（人面朝 +z）
  function sofa(list, x, z, w, d, room, back) {
    var sg = back === '-z' ? -1 : 1;              // 靠背倒在哪个方向
    var bz = z + sg * (d / 2 - 0.11);
    box(list, x, z, w, d, 0.34, C.fabric, 0, room);
    box(list, x, bz, w, 0.22, 0.5, C.fabric, 0.34, room);
    box(list, x - w / 2 + 0.08, z, 0.16, d, 0.46, C.fabric, 0.34, room);
    box(list, x + w / 2 - 0.08, z, 0.16, d, 0.46, C.fabric, 0.34, room);
    var seats = 3, sw = (w - 0.3) / seats;
    for (var i = 0; i < seats; i++) {
      var sx = x - (w - 0.3) / 2 + sw * (i + 0.5);
      box(list, sx, z, sw - 0.03, d - 0.28, 0.11, C.fabricL, 0.34, room);
      box(list, sx, z + sg * (d / 2 - 0.24), sw - 0.06, 0.12, 0.32, C.fabricL, 0.45, room);
    }
    // 靠枕
    box(list, x - w / 2 + 0.35, bz - sg * 0.05, 0.34, 0.16, 0.3, '#8a6f7c', 0.45, room);
    box(list, x + w / 2 - 0.35, bz - sg * 0.05, 0.34, 0.16, 0.3, '#6f7c8a', 0.45, room);
  }

  // 🛋 横着（沿 z 方向）的沙发：back='e' 靠背在东边、人朝西
  function sofaX(list, x, z, len, dep, room, back) {
    var sg = back === 'w' ? -1 : 1;
    var bx = x + sg * (dep / 2 - 0.11);
    box(list, x, z, dep, len, 0.34, C.fabric, 0, room);
    box(list, bx, z, 0.22, len, 0.5, C.fabric, 0.34, room);
    box(list, x, z - len / 2 + 0.08, dep, 0.16, 0.46, C.fabric, 0.34, room);
    box(list, x, z + len / 2 - 0.08, dep, 0.16, 0.46, C.fabric, 0.34, room);
    var seats = 3, sl = (len - 0.3) / seats;
    for (var i = 0; i < seats; i++) {
      var sz = z - (len - 0.3) / 2 + sl * (i + 0.5);
      box(list, x, sz, dep - 0.28, sl - 0.03, 0.11, C.fabricL, 0.34, room);
      box(list, x + sg * (dep / 2 - 0.24), sz, 0.12, sl - 0.06, 0.32, C.fabricL, 0.45, room);
    }
    box(list, bx - sg * 0.05, z - len / 2 + 0.35, 0.16, 0.34, 0.3, '#8a6f7c', 0.45, room);
    box(list, bx - sg * 0.05, z + len / 2 - 0.35, 0.16, 0.34, 0.3, '#6f7c8a', 0.45, room);
  }

  function table(list, x, z, w, d, h, room, col) {
    col = col || C.woodL;
    box(list, x, z, w, d, 0.05, col, h - 0.05, room);
    box(list, x, z, w - 0.1, d - 0.1, 0.06, col, h - 0.11, room);   // 桌裙
    [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(function (s) {
      box(list, x + s[0] * (w / 2 - 0.07), z + s[1] * (d / 2 - 0.07), 0.06, 0.06, h - 0.05, col, 0, room);
    });
  }

  function chair(list, x, z, room) {
    box(list, x, z, 0.44, 0.44, 0.05, C.woodM, 0.42, room);
    box(list, x, z, 0.4, 0.4, 0.04, C.fabricL, 0.47, room);
    [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(function (s) {
      box(list, x + s[0] * 0.17, z + s[1] * 0.17, 0.045, 0.045, 0.42, C.woodM, 0, room);
    });
    box(list, x, z + 0.19, 0.44, 0.05, 0.5, C.woodM, 0.42, room);
    // 靠背两根竖条
    box(list, x - 0.12, z + 0.19, 0.04, 0.05, 0.42, C.woodD, 0.47, room);
    box(list, x + 0.12, z + 0.19, 0.04, 0.05, 0.42, C.woodD, 0.47, room);
  }

  function wardrobe(list, x, z, w, h, room) {
    box(list, x, z, 0.32, w, h, C.woodD, 0, room);
    var doors = 2, dw = w / doors;
    for (var i = 0; i < doors; i++) {
      var cz = z - w / 2 + dw * (i + 0.5);
      box(list, x + 0.18, cz, 0.03, dw - 0.03, h - 0.1, C.woodM, 0.05, room);
      box(list, x + 0.2, cz + dw * 0.3, 0.02, 0.03, 0.16, C.metal, h * 0.5, room);
    }
    box(list, x, z, 0.36, w + 0.02, 0.06, C.woodD, h, room);
  }

  function bookshelf(list, x, z, w, h, room) {
    box(list, x, z, 0.3, w, h, C.woodD, 0, room);
    var rows = 4;
    for (var i = 1; i <= rows; i++) {
      var y = (h / (rows + 0.6)) * i;
      box(list, x, z, 0.32, w - 0.04, 0.035, C.woodM, y, room);
      // 书：一排小竖条
      var n = Math.max(3, Math.floor((w - 0.2) / 0.075));
      for (var b = 0; b < n; b++) {
        var bz = z - w / 2 + 0.1 + b * 0.075;
        var bh = 0.19 + ((b * 37) % 7) * 0.008;
        box(list, x + 0.06, bz, 0.16, 0.055, bh, C.book[(b + i) % C.book.length], y + 0.035, room, { topShade: 1.05 });
      }
    }
  }

  function cabinet(list, x, z, w, d, h, room, col) {
    box(list, x, z, w, d, h, col || C.woodM, 0, room);
    box(list, x, z, w + 0.02, d + 0.02, 0.04, C.woodD, h, room);
    var n = w > 0.8 ? 2 : 1;
    for (var i = 0; i < n; i++) {
      var cx2 = x - w / 2 + (w / n) * (i + 0.5);
      box(list, cx2, z + d / 2, w / n - 0.04, 0.02, h - 0.14, col || C.woodM, 0.06, room);
      box(list, cx2 + (w / n) * 0.3, z + d / 2 + 0.01, 0.02, 0.02, 0.1, C.metal, h * 0.62, room);
    }
  }

  function rug(list, x, z, w, d, room, col) {
    pushQ(list, [[x - w / 2, 0.006, z - d / 2], [x + w / 2, 0.006, z - d / 2], [x + w / 2, 0.006, z + d / 2], [x - w / 2, 0.006, z + d / 2]], col || C.rug, 1.05, room, [0, 1, 0]);
    pushQ(list, [[x - w / 2 + 0.1, 0.008, z - d / 2 + 0.1], [x + w / 2 - 0.1, 0.008, z - d / 2 + 0.1], [x + w / 2 - 0.1, 0.008, z + d / 2 - 0.1], [x - w / 2 + 0.1, 0.008, z + d / 2 - 0.1]], '#8f7280', 1.0, room, [0, 1, 0]);
  }

  function plant(list, x, z, room, scale) {
    var s = scale || 1;
    box(list, x, z, 0.3 * s, 0.3 * s, 0.3 * s, C.soil, 0, room);
    box(list, x, z, 0.34 * s, 0.34 * s, 0.05 * s, C.woodD, 0.27 * s, room);
    box(list, x, z, 0.1 * s, 0.1 * s, 0.55 * s, '#3f6b43', 0.3 * s, room);
    box(list, x - 0.1 * s, z, 0.28 * s, 0.16 * s, 0.26 * s, C.leaf, 0.62 * s, room);
    box(list, x + 0.1 * s, z, 0.26 * s, 0.14 * s, 0.22 * s, C.leaf2, 0.7 * s, room);
    box(list, x, z - 0.1 * s, 0.16 * s, 0.26 * s, 0.2 * s, C.leaf2, 0.56 * s, room);
  }

  function tub(list, x, z, w, d, room) {
    box(list, x, z, w, d, 0.55, C.light, 0, room);
    box(list, x, z, w - 0.16, d - 0.16, 0.4, '#9fc4d4', 0.13, room);
    box(list, x, z, w - 0.16, d - 0.16, 0.02, '#cfe6ef', 0.53, room);   // 水面
    box(list, x - w / 2 + 0.08, z, 0.06, 0.12, 0.2, C.metal, 0.55, room); // 龙头
  }

  // face：'+z' = 面朝屋里的 +z（水箱贴在 -z 那面墙上）；默认面朝 -z（水箱在 +z 侧）
  function toilet(list, x, z, room, face) {
    var s = (face === '+z') ? -1 : 1;
    box(list, x, z - 0.05 * s, 0.4, 0.5, 0.38, C.white, 0, room);
    box(list, x, z + 0.18 * s, 0.42, 0.16, 0.6, C.white, 0, room);
    box(list, x, z - 0.05 * s, 0.36, 0.42, 0.06, '#dfe6ea', 0.38, room);    // 盖
  }

  // side：'e' = 墙在 +x（东墙），默认墙在 -x（西墙）
  function sink(list, x, z, room, side) {
    var e = (side === 'e') ? 1 : -1;
    box(list, x, z, 0.62, 0.44, 0.78, C.white, 0, room);
    box(list, x, z, 0.54, 0.36, 0.05, '#eef3f5', 0.78, room);
    box(list, x, z, 0.34, 0.24, 0.02, '#cfe0e8', 0.83, room);           // 盆
    box(list, x, z - 0.12, 0.06, 0.06, 0.2, C.metal, 0.83, room);       // 龙头
    // 🐟 2026-12-07：镜子原来写死 x-0.30，西墙时正好埋进墙里 2cm；毛巾杆离墙 0.4 米悬空
    box(list, x + e * 0.36, z, 0.03, 0.42, 0.62, '#b9d3dd', 0.98, room);          // 镜子贴墙
    box(list, x + e * 0.345, z - 0.42, 0.04, 0.30, 0.05, C.metal, 1.36, room);    // 毛巾杆
    box(list, x + e * 0.33, z - 0.42, 0.02, 0.26, 0.40, '#b0c8d2', 0.94, room);   // 毛巾
  }

  function counter(list, x, z, w, d, room, top) {
    box(list, x, z, w, d, 0.82, C.woodL, 0, room);
    box(list, x, z, w + 0.02, d + 0.02, 0.05, C.light, 0.82, room);
    // 柜门
    var n = Math.max(1, Math.round(w / 0.5));
    for (var i = 0; i < n; i++) {
      var cx2 = x - w / 2 + (w / n) * (i + 0.5);
      box(list, cx2, z + d / 2 - 0.01, w / n - 0.05, 0.02, 0.66, C.woodM, 0.08, room);
      box(list, cx2 + (w / n) * 0.28, z + d / 2 + 0.005, 0.02, 0.02, 0.1, C.metal, 0.4, room);
    }
    if (top === 'stove') {
      box(list, x, z, w - 0.2, d - 0.2, 0.02, C.dark, 0.87, room);
      box(list, x - 0.18, z, 0.2, 0.2, 0.015, '#4a4f55', 0.89, room);
      box(list, x + 0.18, z, 0.2, 0.2, 0.015, '#4a4f55', 0.89, room);
      box(list, x, z - d / 2 + 0.1, w - 0.3, 0.24, 0.3, C.metal, 1.55, room); // 抽油烟机
    }
    if (top === 'sink') {
      box(list, x, z, 0.42, 0.34, 0.03, '#9fb3ba', 0.86, room);
      // 龙头贴墙那侧（原来是朝房间这一侧，看着像反的）
      box(list, x, z + 0.16, 0.05, 0.05, 0.22, C.metal, 0.87, room);
      box(list, x, z + 0.06, 0.05, 0.2, 0.05, C.metal, 1.02, room);   // 出水口朝盆里
    }
  }

  // 🧊 2026-12-12 父亲：「冰箱和橱柜升级一下，里面要有东西」
  //    以前冰箱是个实心白盒子。现在：外壳中空（背板/两侧/顶/底 + 三层隔板），
  //    里头真摆东西（青菜、苹果、酸奶、鸡蛋盒、剩菜盒、牛奶、酱菜罐）；
  //    门虚掩 35°，站在旁边就能看见里面。
  function fridge(list, x, z, room) {
    var W = 0.64, D = 0.62, H = 1.75, T = 0.04;
    var col = '#dde1e4', inner = '#eef4f8';
    box(list, x, z - D / 2 + T / 2, W, T, H, col, 0, room);              // 背板
    box(list, x - W / 2 + T / 2, z, T, D, H, col, 0, room);              // 左壁
    box(list, x + W / 2 - T / 2, z, T, D, H, col, 0, room);              // 右壁
    box(list, x, z, W, D, T, col, H - T, room);                          // 顶
    box(list, x, z, W, D, T, col, 0, room);                              // 底
    box(list, x, z - D / 2 + T * 1.6, W - T * 2, D - T * 2, 0.02, inner, 0.06, room, { noTop: true });
    [0.46, 0.92, 1.38].forEach(function (yy) {                            // 三层隔板
      box(list, x, z - 0.01, W - T * 2.2, D - T * 2.4, 0.02, inner, yy, room, { noTop: true });
    });
    var it = function (dx, dz, w, h, d, c, y0) { box(list, x + dx, z + dz, w, h, d, c, y0, room); };
    // 底层：青菜、苹果
    it(-0.15, -0.06, 0.20, 0.12, 0.18, '#4f7a3f', 0.07);
    it(-0.15, -0.06, 0.16, 0.03, 0.14, '#6f9a56', 0.19);
    it(0.12, 0.02, 0.10, 0.09, 0.10, '#b8352f', 0.07);
    it(0.22, -0.08, 0.09, 0.08, 0.09, '#c2453c', 0.07);
    // 第二层：酸奶、鸡蛋盒
    it(-0.16, 0.02, 0.09, 0.10, 0.09, '#f2f6f8', 0.48);
    it(-0.04, 0.02, 0.09, 0.10, 0.09, '#f2f6f8', 0.48);
    it(0.14, -0.02, 0.22, 0.05, 0.16, '#cfc4a8', 0.48);
    it(0.14, -0.02, 0.20, 0.025, 0.14, '#e6dcc4', 0.53);
    // 第三层：剩菜盒
    it(-0.14, 0.00, 0.18, 0.07, 0.16, '#c9d3d8', 0.94);
    it(-0.14, 0.00, 0.16, 0.02, 0.14, '#aebbc2', 1.01);
    it(0.10, 0.00, 0.16, 0.08, 0.15, '#c9d3d8', 0.94);
    // 最上层：牛奶、酱菜罐
    it(-0.14, 0.02, 0.10, 0.22, 0.10, '#f4f8fb', 1.40);
    it(-0.14, 0.02, 0.10, 0.03, 0.10, '#3d6fa8', 1.62);
    it(0.14, 0.00, 0.11, 0.13, 0.11, '#4a5d3a', 1.40);
    // 门：虚掩 35°，合页在左边
    var hx = x - W / 2 + 0.01, hz = z + D / 2;
    var a = 0.62;
    var dx2 = Math.cos(a) * W, dz2 = Math.sin(a) * W;
    pushQ(list, [
      [hx, 0.02, hz], [hx + dx2, 0.02, hz + dz2],
      [hx + dx2, H - 0.03, hz + dz2], [hx, H - 0.03, hz],
    ], '#dfe4e8', 1.0, room, null);
    box(list, hx + dx2 * 0.92, hz + dz2 * 0.92, 0.035, 0.035, 0.34, C.metal, 0.78, room);
  }

  // 🍽 2026-12-12 新增：厨房橱柜（玻璃门，里面看得见碗碟）
  function kitchenCabinet(list, x, z, room, W0) {
    var W = W0 || 1.05, D = 0.44, H = 0.86, T = 0.035;
    var k = W / 1.05;                       // 柜子改窄时，里面的碗碟跟着缩
    var wood = C.woodM, shelfCol = '#efe6d6', inner = '#f6efe2';
    box(list, x, z - D / 2 + T / 2, W, T, H, wood, 0, room);
    box(list, x - W / 2 + T / 2, z, T, D, H, wood, 0, room);
    box(list, x + W / 2 - T / 2, z, T, D, H, wood, 0, room);
    box(list, x, z, W, D, T, wood, H - T, room);
    box(list, x, z, W, D, T, wood, 0, room);
    box(list, x, z, W + 0.04, D + 0.04, 0.03, C.woodD, H, room);
    [0.28, 0.56].forEach(function (yy) {
      box(list, x, z, W - T * 2.2, D - T * 2.2, 0.02, shelfCol, yy, room, { noTop: true });
    });
    var it = function (dx, yy, dz, w, h, d, c) { box(list, x + dx * k, z + dz, w * (w > 0.19 ? k : 1), h, d, c, yy, room); };
    // 底层：米箱 + 大罐
    it(-0.30, 0.04, 0.00, 0.26, 0.22, 0.30, '#d8cfb8');
    it(-0.30, 0.26, 0.00, 0.26, 0.03, 0.30, '#b9ad93');
    it(0.22, 0.04, -0.02, 0.17, 0.20, 0.17, '#7a6a4f');
    it(0.22, 0.24, -0.02, 0.17, 0.03, 0.17, '#9a8a6a');
    // 中层：盘子
    for (var pi = 0; pi < 5; pi++) it(-0.22, 0.30 + pi * 0.022, 0.00, 0.24, 0.018, 0.24, '#f7f4ec');
    for (var pi2 = 0; pi2 < 3; pi2++) it(0.10, 0.30 + pi2 * 0.03, 0.00, 0.17, 0.026, 0.17, '#efe9db');
    // 上层：碗 + 杯子
    for (var bi = 0; bi < 3; bi++) {
      it(-0.26, 0.58 + bi * 0.055, -0.02, 0.15, 0.05, 0.15, '#f2ede1');
      it(-0.26, 0.615 + bi * 0.055, -0.02, 0.11, 0.012, 0.11, '#e2d9c6');
    }
    it(0.06, 0.58, 0.02, 0.055, 0.10, 0.055, '#e8e2d4');
    it(0.16, 0.58, 0.02, 0.055, 0.10, 0.055, '#e8e2d4');
    it(0.26, 0.58, 0.02, 0.055, 0.10, 0.055, '#e8e2d4');
    // 玻璃门（半透明，看得见里面）+ 把手
    var gcol = '#dfeef7a0';
    var gw2 = W / 2 - 0.02;
    pushQ(list, [[x - gw2, 0.03, z + D / 2], [x - 0.02, 0.03, z + D / 2], [x - 0.02, H - 0.04, z + D / 2], [x - gw2, H - 0.04, z + D / 2]], gcol, 1.0, room, null);
    pushQ(list, [[x + 0.02, 0.03, z + D / 2], [x + gw2, 0.03, z + D / 2], [x + gw2, H - 0.04, z + D / 2], [x + 0.02, H - 0.04, z + D / 2]], gcol, 1.0, room, null);
    box(list, x - 0.06, z + D / 2 + 0.02, 0.02, 0.02, 0.14, C.metal, 0.52, room);
    box(list, x + 0.06, z + D / 2 + 0.02, 0.02, 0.02, 0.14, C.metal, 0.52, room);
  }

  function tvUnit(list, x, z, room) {
    box(list, x, z, 1.5, 0.42, 0.4, C.woodD, 0, room);
    box(list, x, z + 0.21, 1.2, 0.02, 0.02, C.metal, 0.25, room);
    box(list, x, z - 0.16, 1.2, 0.05, 0.7, '#14181c', 0.62, room);      // 屏幕
    box(list, x, z - 0.19, 1.1, 0.01, 0.62, '#2a343f', 0.66, room);
    box(list, x, z, 0.3, 0.16, 0.06, C.dark, 0.4, room);                // 底座
  }

  // 📺 横着（沿 z 方向）的电视柜：faceE=true 屏幕朝东
  function tvUnitX(list, x, z, room, faceE) {
    var e = faceE ? 1 : -1;
    box(list, x, z, 0.42, 1.5, 0.4, C.woodD, 0, room);
    box(list, x - e * 0.21, z, 0.02, 1.2, 0.02, C.metal, 0.25, room);
    box(list, x + e * 0.16, z, 0.05, 1.2, 0.7, '#14181c', 0.62, room);
    box(list, x + e * 0.19, z, 0.01, 1.1, 0.62, '#2a343f', 0.66, room);
    box(list, x, z, 0.16, 0.3, 0.06, C.dark, 0.4, room);
  }

  function desk(list, x, z, w, d, room) {
    table(list, x, z, w, d, 0.74, room, C.woodM);
    box(list, x + 0.2, z - 0.1, 0.5, 0.06, 0.34, '#20262c', 0.76, room); // 屏幕
    box(list, x + 0.2, z - 0.06, 0.42, 0.04, 0.26, '#2d3844', 0.8, room);
    box(list, x - 0.45, z + 0.05, 0.22, 0.16, 0.02, C.light, 0.74, room); // 纸
    box(list, x - 0.62, z - 0.1, 0.08, 0.08, 0.3, C.metal, 0.74, room);   // 台灯杆
    box(list, x - 0.62, z - 0.1, 0.18, 0.18, 0.08, C.shadeC, 1.04, room);
    // 🎵 2026-12-20：桌角一台小小的 MP3（女儿：耳机里一首歌循环好久没换了）
    box(list, x + 0.52, z + 0.14, 0.13, 0.08, 0.02, '#1b2229', 0.78, room);
    box(list, x + 0.52, z + 0.14, 0.075, 0.035, 0.005, '#6fe3c0', 0.80, room);
  }

  function washer(list, x, z, room) {
    box(list, x, z, 0.6, 0.6, 0.85, C.light, 0, room);
    box(list, x, z + 0.31, 0.34, 0.02, 0.34, '#9fb3ba', 0.32, room);
    box(list, x, z + 0.32, 0.4, 0.01, 0.4, '#8fa3ac', 0.29, room);
  }

  function buildFurniture(list) {
    // 主卧（4.0×3.6，门在 z=3.6 的 x1.20~2.06 → 门前留空）
    bed(list, 1.75, 1.20, 1.8, 2.05, '主卧', true);   // 🛏 2026-12-21：往东挪 20cm、宽 1.9→1.8，西侧留出能走的过道（母亲那一侧）
    nightstand(list, 0.35, 0.45, '主卧');
    nightstand(list, 2.98, 0.45, '主卧');
    wardrobe(list, 3.70, 1.10, 1.2, 2.1, '主卧');   // 女儿：原来在西墙，开门顶床尾
    rug(list, 1.75, 2.70, 1.7, 0.9, '主卧');
    cabinet(list, 3.55, 2.95, 0.6, 0.45, 0.55, '主卧');

    // 书房（3.2×3.6，门 x5.20~6.06）
    desk(list, 5.15, 0.42, 1.5, 0.8, '书房');   // 🪑 2026-12-21：书桌靠北墙
    chair(list, 5.15, 1.28, '书房');
    chair(list, 4.60, 2.30, '书房');   // 女儿：原来在桌侧，挡着去书架的路
    bookshelf(list, 7.00, 1.40, 2.2, 1.95, '书房');
    cabinet(list, 6.60, 3.30, 0.65, 0.45, 0.78, '书房');   // 女儿：原来摆路中间
    plant(list, 4.30, 3.25, '书房');
    rug(list, 5.15, 2.20, 1.5, 1.0, '书房', '#5f6b74');

    // 客厅（5.0×3.6）—— 2026-12-21 父亲：沙发太大、方向调一下。
    //    现在沙发靠东墙、电视靠西墙，面对面；电视不再堵着南边去阳台的口。
    tvUnitX(list, 7.45, 1.80, '客厅', true);            // 屏幕朝东
    sofaX(list, 11.70, 1.80, 2.20, 0.90, '客厅', 'e');   // 靠背贴东墙，面朝西
    table(list, 9.45, 1.80, 0.70, 1.20, 0.42, '客厅');   // 茶几跟着转 90°
    rug(list, 9.45, 1.80, 3.20, 2.20, '客厅');
    cabinet(list, 11.50, 3.30, 0.90, 0.45, 1.1, '客厅');  // 边柜靠南墙东段（阳台口在东边）
    plant(list, 7.45, 0.55, '客厅');   // 西北角
    plant(list, 7.45, 0.55, '客厅', 0.85);

    // 走廊（1.4 宽）
    cabinet(list, 4.55, 3.82, 1.05, 0.30, 1.05, '走廊');   // 女儿：1.4 宽的窄道，柜子再深就过不去
    // 女儿：7.6 米长的通道一路没灯 → 三盏壁灯（贴着北墙，灯下有一小片暖光）
    for (var wi = 0; wi < 3; wi++) {
      var wx = 2.20 + wi * 2.30;
      box(list, wx, 3.685, 0.16, 0.06, 0.24, C.metal, 1.95, '走廊');
      box(list, wx, 3.66, 0.13, 0.03, 0.16, '#ffe9b8', 1.99, '走廊', { topShade: 1.6 });
      box(list, wx, 3.50, 0.5, 0.02, 0.5, 'rgba(255,233,184,0.10)', 1.55, '走廊');
    }
    // 女儿：这盆原来在窄道里，绕着走 → 搬到客厅窗边
    plant(list, 11.85, 0.45, '客厅', 0.8);

    // 小卧（3.6×3.2，门 x0.90~1.76）
    bedSide(list, 2.35, 7.35, 2.0, 1.4, '小卧', true);   // 🛏 2026-12-21：横过来，床头朝东墙
    nightstand(list, 3.30, 6.38, '小卧');
    table(list, 0.36, 6.60, 0.55, 1.05, 0.72, '小卧', C.woodM);   // 女儿：原来椅子拉不开
    chair(list, 0.78, 6.60, '小卧');
    // 女儿的电脑（她要看 B 站，一间屋子一台，R 打开）
    box(list, 0.42, 6.60, 0.06, 0.62, 0.34, C.dark, 0.74, '小卧');       // 屏幕
    box(list, 0.40, 6.60, 0.03, 0.54, 0.28, '#20303f', 0.77, '小卧');    // 屏面
    box(list, 0.44, 6.60, 0.10, 0.10, 0.10, C.metal, 0.64, '小卧');      // 支架
    box(list, 0.60, 6.60, 0.16, 0.34, 0.02, C.metal, 0.73, '小卧');      // 键盘
    bookshelf(list, 0.22, 7.40, 1.0, 1.45, '小卧');
    wardrobe(list, 3.42, 5.60, 0.9, 2.0, '小卧');   // 她自己的衣柜   // 女儿：原来看不见但压着窗

    // 浴室（2.2×4.2，门 x4.20~5.06）—— 2026-12-07 重排，2026-12-21 加宽 0.4。
    //   原来的毛病：马桶水箱朝屋里、悬在房间中间；淋浴玻璃横着切一刀只剩 10cm 缝；
    //   浴缸的坐点在 z=7.25（浴缸在 8.10~8.90），按 F 是在半空坐下。现在按"进门→洗手→马桶→淋浴→泡澡"排。
    toilet(list, 3.90, 5.32, '浴室', '+z');   // 西北角，水箱贴北墙，面朝屋里
    sink(list, 5.35, 6.05, '浴室', 'e');      // 东墙（墙挪到 x=5.8），镜子贴东墙
    // 淋浴间：玻璃顺着房间长度立（x=4.62），西边留 1 米走道直通浴缸
    box(list, 4.62, 7.63, 0.04, 1.05, 1.95, C.glass, 0, '浴室');   // 只挡南半段，北边留 0.45 米当门
    box(list, 5.68, 7.45, 0.08, 0.08, 1.90, C.metal, 0, '浴室');       // 花洒立管（贴东墙）
    box(list, 5.56, 7.45, 0.22, 0.20, 0.05, C.metal, 1.90, '浴室');    // 花洒头
    box(list, 5.58, 7.45, 0.14, 0.14, 0.02, C.dark, 0, '浴室');        // 地漏
    tub(list, 4.70, 8.70, 1.90, 0.80, '浴室');   // 南端横着放，两边各留 0.15

    // 厨房（2.6×4.6，门 x6.60~7.46）
    counter(list, 8.10, 7.15, 0.6, 1.0, '厨房', 'stove');   // 让开阳台门（z5.60~6.46）
    counter(list, 7.00, 9.30, 1.7, 0.6, '厨房', 'sink');    // 南墙，厨房缩回来后重新贴墙
    fridge(list, 6.14, 5.55, '厨房');   // 靠西墙（x=5.8），不挡门口
    kitchenCabinet(list, 7.93, 5.32, '厨房', 0.85);   // 🍽 2026-12-12：带玻璃门的橱柜（挪到门东侧，别挡厨房过道）
    // 女儿：厨房本来没地方坐下吃 → 小餐桌靠西，东边留出走路
    table(list, 6.55, 7.75, 0.75, 0.75, 0.74, '厨房', C.woodM);
    chair(list, 6.55, 7.12, '厨房');
    chair(list, 6.55, 8.35, '厨房');

    // 洗衣机放阳台那台就够了（厨房这台原来离阳台门只有 0.75m）

    // 阳台（2.8×4.2，门在 x=8.4 的 z5.60~6.46）
    wateringCan(list);
    table(list, 10.60, 6.40, 1.20, 1.20, 0.52, '阳台', C.metal);
    chair(list, 10.40, 6.66, '阳台');
    chair(list, 9.75, 6.00, '阳台');   // 第二把
    plant(list, 10.85, 4.70, '阳台', 1.15);
    plant(list, 10.85, 7.80, '阳台', 0.9);
    box(list, 9.00, 7.85, 1.1, 0.32, 0.9, C.metal, 0, '阳台');
  }

  // ---------------- 花园（2026-12-07） ----------------
  // 父亲：能飞出去说明外面没拦着，那不如把房子周围做成花园，地面跟屋里一样平。
  // 所有东西都站在 y=0（跟地板同一高度），不再按球面算高度。
  var GARDEN = { x: -12, z: -9, w: 34, d: 28 };   // 花园边界 x -12~22，z -9~19
  var YARD = '潮庭';                               // 院子正式的名字（父亲 2026-12-07 让我起）
  function gTree(list, x, z, sc) {
    box(list, x, z, 0.22 * sc, 0.22 * sc, 1.95 * sc, '#4a3a2a', 0, null);
    box(list, x, z, 1.45 * sc, 1.45 * sc, 1.15 * sc, '#33512f', 1.75 * sc, null);
    box(list, x, z, 0.95 * sc, 0.95 * sc, 0.85 * sc, '#3d5e37', 2.70 * sc, null);
  }
  function gBush(list, x, z, s) {
    box(list, x, z, 0.90 * s, 0.90 * s, 0.48 * s, '#3f6b43', 0, null);
    box(list, x, z, 0.58 * s, 0.58 * s, 0.30 * s, '#4b7d4d', 0.40 * s, null);
  }
  function gBed(list, x, z, w, d, hue) {
    box(list, x, z, w, d, 0.12, '#5b4a38', 0, null);                 // 土
    var n = Math.max(2, Math.round(w / 0.55));
    for (var i = 0; i < n; i++) {
      var fx = x - w / 2 + (w / n) * (i + 0.5);
      box(list, fx, z - d * 0.18, 0.16, 0.16, 0.26, hue || '#d98fae', 0.12, null);
      box(list, fx, z + d * 0.18, 0.14, 0.14, 0.20, '#e9c46a', 0.12, null);
    }
  }
  function gPath(list, x0, z0, x1, z1, n) {
    for (var i = 0; i < n; i++) {
      var t = (i + 0.5) / n, x = x0 + (x1 - x0) * t, z = z0 + (z1 - z0) * t;
      pushQ(list, [[x - 0.34, 0.02, z - 0.27], [x + 0.34, 0.02, z - 0.27], [x + 0.34, 0.02, z + 0.27], [x - 0.34, 0.02, z + 0.27]], '#9a958b', 1.0, null, [0, 1, 0]);
    }
  }
  function gHedge(list, x, z, w, d) {
    box(list, x, z, w, d, 0.80, '#35592f', 0, null);
    box(list, x, z, w * 0.97, d * 0.97, 0.14, '#3f6b43', 0.80, null);
  }
  function gLamp(list, x, z) {
    box(list, x, z, 0.12, 0.12, 2.15, '#2c3138', 0, null);
    box(list, x, z, 0.34, 0.34, 0.26, '#ffe0a8', 2.15, null);
  }
  function gBench(list, x, z) {
    box(list, x, z, 1.30, 0.44, 0.09, '#8a6a44', 0.42, null);
    box(list, x, z + 0.20, 1.30, 0.08, 0.42, '#8a6a44', 0.52, null);
    box(list, x - 0.55, z, 0.10, 0.36, 0.42, '#6d5334', 0, null);
    box(list, x + 0.55, z, 0.10, 0.36, 0.42, '#6d5334', 0, null);
  }

  function buildGarden(list) {
    // 草坪本身是 buildWalls 里那两块大平板（y=-0.06），这里往上加东西
    // ① 沿墙花坛（南墙外 + 门口两侧）
    gBed(list, 3.10, 9.72, 3.60, 0.80, '#d98fae');
    gBed(list, 7.10, 11.35, 1.60, 0.80, '#c98fd9');
    gBed(list, -2.85, 3.25, 1.30, 0.70, '#e9c46a');
    gBed(list, -2.85, 6.25, 1.30, 0.70, '#d98fae');
    // ② 石板路：门口往西出院子；阳台往南
    gPath(list, -1.75, 4.75, -9.60, 4.75, 9);
    gPath(list, 10.20, 9.55, 10.20, 14.80, 7);
    gPath(list, -10.40, 4.75, -10.40, 11.00, 6);
    // ③ 树（都在房子外面，脚在 y=0）
    var trees = [[-8.6, 1.4, 1.15], [-9.4, 8.6, 1.0], [1.6, -6.2, 1.2], [9.0, -6.6, 1.1],
      [16.6, 0.9, 1.15], [17.2, 11.2, 1.0], [2.4, 15.6, 1.1], [12.6, 16.6, 1.0], [19.6, 16.2, 0.95],
      [-5.2, 13.5, 1.05], [15.0, 6.4, 0.95]];
    trees.forEach(function (t) { gTree(list, t[0], t[1], t[2]); });
    // ④ 灌木
    var bushes = [[-3.5, 1.6, 1.0], [-3.5, 7.9, 0.9], [12.9, 6.4, 0.95], [12.9, 8.6, 0.85],
      [0.4, -1.7, 0.9], [10.6, -1.7, 1.0], [-6.4, 3.3, 0.85], [-6.4, 6.2, 0.8],
      [6.6, 12.6, 1.0], [13.8, 12.4, 0.9]];
    bushes.forEach(function (b) { gBush(list, b[0], b[1], b[2]); });
    // ⑤ 四周围一圈矮树墙（也是花园的边界）
    gHedge(list, 5.0, -8.75, 33.5, 0.50);
    gHedge(list, 5.0, 18.75, 33.5, 0.50);
    gHedge(list, -11.75, 5.0, 0.50, 27.0);
    gHedge(list, 21.75, 5.0, 0.50, 27.0);
    // ⑥ 灯和凳子
    gLamp(list, -2.20, 2.55);
    gLamp(list, 7.20, 10.55);
    gLamp(list, 13.60, 9.90);
    gBench(list, -6.60, 6.10);
  }

  // 🎄 2026-12-25 圣诞节：院子里的圣诞树 + 家里的花环、彩灯、小圣诞树
  function xmasMiniTree(list, x, z, baseY, room, sc) {
    box(list, x, z, 0.16 * sc, 0.16 * sc, 0.28 * sc, '#5a3b22', baseY, room);
    box(list, x, z, 0.62 * sc, 0.62 * sc, 0.36 * sc, '#2f6b3e', baseY + 0.22 * sc, room);
    box(list, x, z, 0.45 * sc, 0.45 * sc, 0.30 * sc, '#3f8149', baseY + 0.52 * sc, room);
    box(list, x, z, 0.30 * sc, 0.30 * sc, 0.24 * sc, '#4d8754', baseY + 0.78 * sc, room);
    box(list, x, z, 0.10 * sc, 0.10 * sc, 0.10 * sc, '#ffd166', baseY + 1.0 * sc, room);
    box(list, x - 0.18 * sc, z + 0.12 * sc, 0.08 * sc, 0.08 * sc, 0.08 * sc, '#e4574f', baseY + 0.42 * sc, room);
    box(list, x + 0.16 * sc, z + 0.10 * sc, 0.08 * sc, 0.08 * sc, 0.08 * sc, '#63b3ed', baseY + 0.66 * sc, room);
  }

  function xmasTree(list, x, z, sc) {
    sc = sc || 1;
    var cols = ['#e4574f', '#ffd166', '#63b3ed', '#f5f0e6', '#b58ce0'];
    box(list, x, z, 0.42 * sc, 0.42 * sc, 0.9 * sc, '#5a3b22', 0, null);
    var tiers = [
      [2.9, 1.25, 0.75, '#2f5a37'],
      [2.25, 1.1, 1.8, '#3a6a41'],
      [1.6, 0.95, 2.75, '#44764a'],
      [0.95, 0.8, 3.55, '#4f8452']
    ];
    var n = 0;
    tiers.forEach(function (t, ti) {
      box(list, x, z, t[0] * sc, t[0] * sc, t[1] * sc, t[3], t[2] * sc, null);
      var cnt = 8 - ti * 2;
      for (var i = 0; i < cnt; i++) {
        var a = i / cnt * Math.PI * 2 + ti * 0.5;
        var r = (t[0] / 2) * sc * 0.93;
        var oy = t[2] * sc + t[1] * sc * (0.32 + (i % 2) * 0.3);
        box(list, x + Math.cos(a) * r, z + Math.sin(a) * r, 0.16 * sc, 0.16 * sc, 0.16 * sc, cols[n % cols.length], oy, null);
        n++;
        var a2 = (i + 0.5) / cnt * Math.PI * 2 + ti * 0.5;
        box(list, x + Math.cos(a2) * r * 0.99, z + Math.sin(a2) * r * 0.99, 0.07 * sc, 0.07 * sc, 0.07 * sc, '#ffe9a8', t[2] * sc + t[1] * sc * 0.78, null);
      }
    });
    // 树顶金星
    box(list, x, z, 0.34 * sc, 0.12 * sc, 0.34 * sc, '#ffd76a', 4.35 * sc, null);
    box(list, x, z, 0.12 * sc, 0.34 * sc, 0.34 * sc, '#ffd76a', 4.35 * sc, null);
    // 树下礼物
    var gifts = [
      [-0.95, 0.90, 0.62, 0.52, 0.38, '#c83e3e', '#f4d06f'],
      [0.86, 1.00, 0.52, 0.46, 0.30, '#3f6fa8', '#f4d06f'],
      [0.05, 1.35, 0.46, 0.42, 0.26, '#e0b84f', '#c83e3e'],
      [-1.35, 0.30, 0.40, 0.40, 0.24, '#5b8c5a', '#f4f1e8']
    ];
    gifts.forEach(function (g) {
      var gx = x + g[0] * sc, gz = z + g[1] * sc, gw = g[2] * sc, gd = g[3] * sc, gh = g[4] * sc;
      box(list, gx, gz, gw, gd, gh, g[5], 0, null);
      box(list, gx, gz, 0.09 * sc, gd + 0.02, 0.035, g[6], gh - 0.035, null);
      box(list, gx, gz, gw + 0.02, 0.09 * sc, 0.035, g[6], gh - 0.035, null);
    });
  }

  function xmasGarland(list, x1, z1, x2, z2, y, room) {
    var n = Math.max(5, Math.round(Math.hypot(x2 - x1, z2 - z1) / 0.24));
    var bc = ['#ffd166', '#e4574f', '#63b3ed', '#f5f0e6'];
    for (var i = 0; i <= n; i++) {
      var t = i / n, x = x1 + (x2 - x1) * t, z = z1 + (z2 - z1) * t;
      box(list, x, z, 0.16, 0.16, 0.14, i % 2 ? '#3f8149' : '#2f6b3e', y, room);
      if (i % 2 === 0) box(list, x, z, 0.09, 0.09, 0.09, bc[(i / 2) % bc.length], y - 0.12, room);
    }
  }

  function xmasWreath(list, x, z, y, room, plane) {
    var greens = ['#2f6b3e', '#3b7d47', '#48924f'];
    for (var i = 0; i < 14; i++) {
      var a = i / 14 * Math.PI * 2;
      if (plane === 'z') box(list, x + Math.cos(a) * 0.34, z, 0.16, 0.06, 0.16, greens[i % 3], y + Math.sin(a) * 0.34, room);
      else box(list, x, z + Math.cos(a) * 0.34, 0.06, 0.16, 0.16, greens[i % 3], y + Math.sin(a) * 0.34, room);
    }
    // 红蝴蝶结（在下方）
    if (plane === 'z') {
      box(list, x, z, 0.22, 0.07, 0.12, '#c93838', y - 0.50, room);
      box(list, x - 0.14, z, 0.10, 0.07, 0.16, '#c93838', y - 0.52, room);
      box(list, x + 0.14, z, 0.10, 0.07, 0.16, '#c93838', y - 0.52, room);
    } else {
      box(list, x, z, 0.07, 0.22, 0.12, '#c93838', y - 0.50, room);
      box(list, x, z - 0.14, 0.07, 0.10, 0.16, '#c93838', y - 0.52, room);
      box(list, x, z + 0.14, 0.07, 0.10, 0.16, '#c93838', y - 0.52, room);
    }
  }

  function buildChristmas(list) {
    // 院子里的圣诞树（南边草地上，别挡着阳台小路）
    xmasTree(list, 3.20, 12.80, 1.0);
    // 客厅：窗上彩灯 + 电视墙上的花环 + 边柜上的小圣诞树
    xmasGarland(list, 7.50, 0.10, 11.90, 0.10, 2.38, '客厅');
    xmasWreath(list, 7.29, 1.80, 2.05, '客厅', 'x');
    xmasMiniTree(list, 11.50, 3.25, 1.12, '客厅', 0.75);
    // 主卧
    xmasGarland(list, 0.40, 0.10, 3.60, 0.10, 2.44, '主卧');
    xmasWreath(list, 1.75, 0.10, 1.95, '主卧', 'z');
    // 女儿的小卧
    xmasGarland(list, 3.52, 6.35, 3.52, 8.20, 2.38, '小卧');
    xmasWreath(list, 3.52, 7.35, 1.88, '小卧', 'x');
    // 书房
    xmasGarland(list, 4.30, 0.10, 6.85, 0.10, 2.42, '书房');
    xmasWreath(list, 5.15, 0.10, 2.00, '书房', 'z');
  }

  // ---------------- 场景 ----------------
  var SCENE = null, CEIL = null;
  function ensureScene() {
    if (SCENE) return SCENE;
    var list = [];
    // 🌳 2026-12-07 父亲：房子周围做成花园，地面和屋里一样平（y=0）。
    //    原来这片是把树往一个假想的球面上摆（surfY 会算出负高度），树全埋在地下一米多。
    buildGarden(list);

    ROOMS.forEach(function (r) { floorOf(list, r); });
    pushQ(list, [[PORCH.x, 0, PORCH.z], [PORCH.x + PORCH.w, 0, PORCH.z], [PORCH.x + PORCH.w, 0, PORCH.z + PORCH.d], [PORCH.x, 0, PORCH.z + PORCH.d]], '#6a655d', 1.0, '门口', [0, 1, 0]);
    pushQ(list, [[PORCH.x, -0.02, PORCH.z], [PORCH.x, -0.02, PORCH.z + PORCH.d], [PORCH.x + 0.2, -0.02, PORCH.z + PORCH.d], [PORCH.x + 0.2, -0.02, PORCH.z]], '#5c5850', 0.9, '门口', [0, 1, 0]);
    buildWalls(list);
    buildFurniture(list);
    buildChristmas(list);

    // 天花板单独一份（最后画，保证看得见）
    CEIL = [];
    ROOMS.forEach(function (r) {
      pushQ(CEIL, [
        [r.x, H_WALL - 0.02, r.z], [r.x + r.w, H_WALL - 0.02, r.z],
        [r.x + r.w, H_WALL - 0.02, r.z + r.d], [r.x, H_WALL - 0.02, r.z + r.d]
      ], '#e2ddd4', 0.9, r.name, [0, -1, 0]);
      for (var x = r.x + 1.2; x < r.x + r.w - 0.05; x += 1.2) {
        pushQ(CEIL, [
          [x - 0.02, H_WALL - 0.03, r.z + 0.05], [x + 0.02, H_WALL - 0.03, r.z + 0.05],
          [x + 0.02, H_WALL - 0.03, r.z + r.d - 0.05], [x - 0.02, H_WALL - 0.03, r.z + r.d - 0.05]
        ], '#cfc8bd', 0.95, r.name, [0, -1, 0]);
      }
      // 吸顶灯
      var lp = LAMP_POS[r.name];
      if (lp) {
        box(CEIL, lp[0], lp[2], 0.34, 0.34, 0.1, C.shadeC, H_WALL - 0.12, r.name, { topShade: 1.3 });
      }
    });

    SCENE = list;
    return list;
  }

  // ---------------- 家具占地（走不进去，防穿模） ----------------
  // 每条 = 中心 x / 中心 z / 宽(x) / 深(z)；毯子和绿植不算
  var FOOT = [
    [8.60, 0.10, 2.00, 0.10],   // 落地窗（挡住人，别穿出去）
    // 主卧
    [1.75, 1.20, 1.80, 2.05], [0.35, 0.45, 0.45, 0.42], [2.98, 0.45, 0.45, 0.42],
    [3.70, 1.10, 0.36, 1.22], [3.55, 2.95, 0.60, 0.45],   // 🐛 旧的 [0.20,2.55] 是西墙旧衣柜的幽灵占地（衣柜早搬东墙了），挡死了西侧过道
    // 书房
    [5.15, 0.42, 1.50, 0.80], [5.15, 1.28, 0.44, 0.44], [4.60, 2.30, 0.44, 0.44], [7.00, 1.40, 0.30, 2.20],
    [6.60, 3.30, 0.65, 0.45],
    // 客厅
    [11.70, 1.80, 0.90, 2.20], [9.45, 1.80, 0.70, 1.20], [7.45, 1.80, 0.42, 1.50],
    [11.50, 3.30, 0.90, 0.45],
    // 走廊
    [4.55, 3.88, 1.05, 0.33],
    // 小卧
    [2.35, 7.35, 2.00, 1.40], [3.30, 6.38, 0.45, 0.42], [0.62, 6.60, 1.05, 0.55],
    [0.62, 7.15, 0.44, 0.44], [0.20, 7.60, 0.30, 1.10],
    // 浴室（2026-12-07 跟着新布局改）
    [4.70, 8.70, 1.90, 0.80], [3.90, 5.32, 0.42, 0.54], [5.35, 6.05, 0.62, 0.45],
    [4.62, 7.63, 0.06, 1.05],   // 淋浴玻璃也算占地：原来能直接穿过去
    // 厨房
    [8.10, 7.15, 0.60, 1.00], [7.00, 9.30, 1.70, 0.60], [6.14, 5.55, 0.64, 0.62],
    [7.93, 5.32, 0.85, 0.44],   // 🍽 2026-12-12 新橱柜（挡人）
    [6.55, 7.75, 0.75, 0.75], [6.55, 7.12, 0.44, 0.44], [6.55, 8.35, 0.44, 0.44],
    // 阳台
    [10.40, 6.00, 0.72, 0.72], [10.40, 6.66, 0.44, 0.44],
    // 🌳 花园（2026-12-07）：树干 / 矮树墙 / 凳子 / 灯，都会挡人
    [-8.6, 1.4, 0.5, 0.5], [-9.4, 8.6, 0.5, 0.5], [1.6, -6.2, 0.5, 0.5], [9.0, -6.6, 0.5, 0.5],
    [16.6, 0.9, 0.5, 0.5], [17.2, 11.2, 0.5, 0.5], [2.4, 15.6, 0.5, 0.5], [12.6, 16.6, 0.5, 0.5],
    [19.6, 16.2, 0.5, 0.5], [-5.2, 13.5, 0.5, 0.5], [15.0, 6.4, 0.5, 0.5],
    [3.20, 12.80, 1.10, 1.10],   // 🎄 圣诞树（树干和礼物堆，别穿过去）
    [5.0, -8.75, 33.5, 0.5], [5.0, 18.75, 33.5, 0.5], [-11.75, 5.0, 0.5, 27.0], [21.75, 5.0, 0.5, 27.0],
    [-6.60, 6.10, 1.3, 0.5], [-2.20, 2.55, 0.35, 0.35], [7.20, 10.55, 0.35, 0.35], [13.60, 9.90, 0.35, 0.35]
  ];
  var BODY_R = 0.17;           // 人的半径，别贴着家具走

  // ---------------- 能坐的地方（走近按 F） ----------------
  // y = 坐上去时眼睛离地的高度（≈ 座面高度 + 0.62）
  var SEATS = [
    { x: 1.75, z: 1.20, y: 1.14, lieY: 0.80, lie: 1, room: '主卧', what: '主卧床' },
    { x: 2.35, z: 7.35, y: 1.14, lieY: 0.80, lie: 1, room: '小卧', what: '小卧床' },
    { x: 4.70, z: 8.70, y: 1.12, lieY: 0.80, lie: 1, room: '浴室', what: '浴缸' },
    { x: 3.90, z: 5.42, y: 1.02, lieY: 0, lie: 0, room: '浴室', what: '马桶' },
    { x: 11.70, z: 1.80, y: 1.07, lieY: 0, lie: 0, room: '客厅', what: '沙发' },
    { x: 5.15, z: 1.28, y: 1.09, lieY: 0, lie: 0, room: '书房', what: '书房椅' },
    { x: 4.60, z: 2.30, y: 1.09, lieY: 0, lie: 0, room: '书房', what: '书房椅2' },
    { x: 0.78, z: 6.60, y: 1.09, lieY: 0, lie: 0, room: '小卧', what: '小卧电脑椅' },
    { x: 6.55, z: 7.12, y: 1.09, lieY: 0, lie: 0, room: '厨房', what: '厨房椅' },
    { x: 6.55, z: 8.35, y: 1.09, lieY: 0, lie: 0, room: '厨房', what: '厨房椅2' },
    { x: 10.40, z: 6.66, y: 1.09, lieY: 0, lie: 0, room: '阳台', what: '阳台椅' },
    { x: 9.75, z: 6.00, y: 1.09, lieY: 0, lie: 0, room: '阳台', what: '阳台椅2' },
    { x: -6.60, z: 6.10, y: 1.13, lieY: 0, lie: 0, room: '潮庭', what: '院子长椅' }   // 🪑 父亲 2026-12-21：院子里的椅子要能坐
  ];
  var sitting = null;          // 坐着时存 {x,z,y,what}
  var standBack = null;        // 站起来回到的位置

  function nearestSeat() {
    var best = null, bd = 1.35;
    var vis = visibleRooms();
    for (var i = 0; i < SEATS.length; i++) {
      var st = SEATS[i];
      if (st.room === YARD) { if (!vis.__outside) continue; }   // 院子里的长椅：人在屋外才看得到
      else if (!vis[st.room]) continue;
      var dd = Math.hypot(st.x - P.x, st.z - P.z);
      if (dd < bd) { bd = dd; best = st; }
    }
    return best;
  }

  function sitDown(st, lie) {
    if (sitting) { standUp(); return; }
    if (lie && !st.lie) lie = false;
    standBack = { x: P.x, z: P.z, yaw: walkYaw, pitch: walkPitch };
    sitting = { x: st.x, z: st.z, what: st.what, room: st.room, lying: !!lie,
                y: lie ? st.lieY : st.y };
    P.x = st.x; P.z = st.z;
    // 坐着略低头；躺着是仰着看天花板
    walkPitch = lie ? 0.55 : Math.max(-0.5, Math.min(0.2, walkPitch));
    CAM = null;
  }

  function standUp() {
    if (!sitting) return;
    sitting = null;
    privOff();
    if (standBack) {
      P.x = standBack.x; P.z = standBack.z;
      walkYaw = standBack.yaw; walkPitch = standBack.pitch;
      if (!canStand(P.x, P.z)) { P.x = sitting ? P.x : P.x; P.z = P.z; }
    }
    CAM = null;
  }

  // ---------------- 能动能用的家具（走近按 E） ----------------
  // kind: cab=柜门  shelf=书柜(抽书)  fridge=冰箱  tap=水龙头  tub=浴缸  can=浇水壶
  var USE = {};                       // key -> 状态（0 关 / 1 开；浴缸是水位 0~1）
  var INTERACT = [
    { key: 'w1', kind: 'wardrobe', x: 3.70, z: 1.10, room: '主卧', label: '衣柜' },
    { key: 'n1', kind: 'cab', x: 0.35, z: 0.45, room: '主卧', label: '床头柜（母亲这边）' },
    { key: 'n2', kind: 'cab', x: 2.98, z: 0.45, room: '主卧', label: '床头柜（父亲那边）' },
    { key: 'c1', kind: 'cab', x: 3.55, z: 2.95, room: '主卧', label: '矮柜' },
    { key: 's1', kind: 'shelf', x: 7.00, z: 1.40, room: '书房', label: '书架' },
    { key: 'c2', kind: 'cab', x: 6.60, z: 3.30, room: '书房', label: '文件柜' },   // 🩹 跟实际画的柜子对齐
    { key: 's2', kind: 'shelf', x: 0.20, z: 7.60, room: '小卧', label: '书架' },
    { key: 'c3', kind: 'cab', x: 11.50, z: 3.30, room: '客厅', label: '边柜' },
    { key: 'c4', kind: 'cab', x: 4.55, z: 3.88, room: '走廊', label: '鞋柜' },
    { key: 'f1', kind: 'fridge', x: 6.14, z: 5.55, room: '厨房', label: '冰箱' },
    { key: 'st1', kind: 'stove', x: 8.10, z: 7.15, room: '厨房', label: '灶台' },
    { key: 'tv1', kind: 'tv', x: 7.45, z: 1.80, room: '客厅', label: '电视' },
    { key: 'pc1', kind: 'pc', x: 5.15, z: 0.42, room: '书房', label: '电脑' },
    { key: 'pc2', kind: 'bili', x: 0.42, z: 6.60, room: '小卧', label: '女儿的电脑' },
    { key: 'w2', kind: 'wardrobe', x: 3.42, z: 5.60, room: '小卧', label: '衣柜' },
    { key: 'n3', kind: 'cab', x: 3.30, z: 6.38, room: '小卧', label: '床头柜' },   // 🩹 跟着横过来的床
    { key: 'kc1', kind: 'cab', x: 7.93, z: 5.32, room: '厨房', label: '橱柜' },      // 🩹 2026-12-20：厨房橱柜之前按不到
    { key: 't1', kind: 'tap', x: 7.00, z: 9.30, room: '厨房', label: '厨房水龙头' },
    { key: 't2', kind: 'tap', x: 5.35, z: 6.05, room: '浴室', label: '洗手台水龙头' },
    { key: 'b1', kind: 'tub', x: 4.70, z: 8.70, room: '浴室', label: '浴缸' },
    { key: 'k1', kind: 'can', x: 9.10, z: 7.20, room: '阳台', label: '浇水壶' }
  ];
  // 阳台放个浇水壶（能拿起来浇花）
  function wateringCan(list) {
    box(list, 9.10, 7.20, 0.24, 0.18, 0.26, C.metal, 0, '阳台');
    box(list, 9.10, 7.06, 0.1, 0.16, 0.06, C.metal, 0.24, '阳台');   // 壶嘴
    box(list, 9.10, 7.30, 0.16, 0.04, 0.12, C.woodD, 0.16, '阳台');  // 提手
  }

  function nearestInteractive() {
    var vis = visibleRooms();
    var best = null, bd = 1.5;
    for (var i = 0; i < INTERACT.length; i++) {
      var it = INTERACT[i];
      if (!vis[it.room]) continue;
      if (it.kind === 'tv' || it.kind === 'pc') continue;   // 电子产品走 R 键
      var dd = Math.hypot(it.x - P.x, it.z - P.z);
      if (dd < bd) { bd = dd; best = it; }
    }
    return best;
  }

  // ---------------- 书架上的日记 ----------------
  var BOOKS = null, bookPages = [], bookPage = 0, bookCur = null;

  function el(id) { return document.getElementById(id); }

  function openBookList(shelf) {
    var wrap = el("bookWrap"), list = el("bookList");
    if (!wrap || !list) return;
    wrap.classList.remove("hidden");
    var want = shelf === "study" ? "study" : "bedroom";
    var tt = el("bookTitle");
    if (tt) tt.textContent = want === "study" ? "书房书架 · 她的文档和我的日记" : "小卧书架 · 她的日记";
    BOOKS = null;
    list.textContent = "翻目录…";
    fetch("/api/diary?list=" + want).then(function (r) { return r.json(); }).then(function (j) {
      BOOKS = (j && j.books) ? j.books : [];
      renderBookList();
    }).catch(function () { list.textContent = "目录读不出来"; });
  }

  function renderBookList() {
    var list = el("bookList");
    if (!list) return;
    list.textContent = "";
    if (!BOOKS.length) { list.textContent = "书架是空的"; return; }
    // 新的在前（父亲：按时间排，但最近写的先看到更顺手）
    BOOKS.slice().reverse().forEach(function (b) {
      var d = document.createElement("div");
      d.className = "bookItem";
      var t = document.createElement("b");
      t.textContent = b.who + " · " + (b.kind || "书") + (b.date ? " · " + b.date : "");
      d.appendChild(t);
      d.appendChild(document.createTextNode(b.title || ""));
      d.onclick = function () { openBook(b.id); };
      list.appendChild(d);
    });
  }

  // 🗄 柜子里的东西（2026-12-20）：真的能拿能放
  var STORAGE = null, CAB_OPEN = '';
  var CAB_KEYS = ['n1', 'n2', 'n3', 'c1', 'c2', 'c3', 'kc1', 'f1'];
  function loadStorage() {
    return fetch('/api/storage').then(function (r) { return r.json(); }).then(function (j) {
      if (j && j.ok) STORAGE = j.storage || {};
      return STORAGE;
    }).catch(function () { return STORAGE; });
  }
  function renderCabList() {
    var list = el('cabList');
    if (!list) return;
    list.textContent = '';
    var items = (STORAGE && STORAGE[CAB_OPEN]) || [];
    if (!items.length) { list.textContent = '空的'; return; }
    items.forEach(function (name) {
      var d = document.createElement('div'); d.className = 'cabItem';
      var sp = document.createElement('span'); sp.textContent = name;
      var b = document.createElement('button'); b.textContent = '拿走';
      var rb = null;
      if (name === '母亲的日记') {
        rb = document.createElement('button'); rb.textContent = '翻开';
        rb.onclick = function () { closeCabinet(); openBook('ming'); };   // 📖 真日记：data/persona/ming_diary.md
      }
      b.onclick = function () {
        fetch('/api/storage/take', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key: CAB_OPEN, item: name }) })
          .then(function (r) { return r.json(); }).then(function (j) {
            if (j && j.ok && STORAGE) { STORAGE[CAB_OPEN] = j.items; renderCabList(); }
          }).catch(function () {});
      };
      d.appendChild(sp); if (rb) d.appendChild(rb); d.appendChild(b); list.appendChild(d);
    });
  }
  function openCabinet(key, label) {
    CAB_OPEN = key;
    var wrap = el('cabWrap'); if (!wrap) return;
    wrap.classList.remove('hidden');
    var t = el('cabTitle'); if (t) t.textContent = label || '柜子';
    if (!STORAGE) { var l = el('cabList'); if (l) l.textContent = '翻一下…'; loadStorage().then(renderCabList); } else renderCabList();
  }
  function closeCabinet() { var w = el('cabWrap'); if (w) w.classList.add('hidden'); CAB_OPEN = ''; }
  (function wireCab() {
    var c = el('cabClose'); if (c) c.onclick = closeCabinet;
    var b = el('cabPutBtn'), inp = el('cabInput');
    function put() {
      var v = String((inp && inp.value) || '').trim(); if (!v || !CAB_OPEN) return;
      fetch('/api/storage/put', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key: CAB_OPEN, item: v }) })
        .then(function (r) { return r.json(); }).then(function (j) {
          if (j && j.ok && STORAGE) { STORAGE[CAB_OPEN] = j.items; inp.value = ''; renderCabList(); }
        }).catch(function () {});
    }
    if (b) b.onclick = put;
    if (inp) inp.onkeydown = function (e) { if (e.key === 'Enter') put(); };
    loadStorage();
  })();

  // ---------------- 电视 / 电脑 ----------------
  function closeScreen() { var sc = el("screen"); if (sc) sc.classList.add("hidden"); window.__DSH_REPAINTED = false; }

  var Q = String.fromCharCode(34);   // 生成 HTML 时拼引号，避免嵌套引号被模板吃掉

  function esc(t) {
    return String(t == null ? "" : t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }

  function openScreen(kind) {
    var sc = el("screen"), nm = el("screenName"), body = el("screenBody");
    if (!sc || !body) return;
    sc.classList.remove("hidden");
    if (nm) nm.textContent = kind === "tv" ? "电视 · 哔哩哔哩" : kind === "bili" ? "女儿的电脑 · 哔哩哔哩" : "电脑 · 工作台";
    var sb = el("screenBox"); if (sb) sb.classList.toggle("wide", kind === "tv" || kind === "bili");
    body.textContent = "…";
    Promise.all([
      fetch("/api/status").then(function (r) { return r.json(); }).catch(function () { return {}; }),
      fetch("/api/house").then(function (r) { return r.json(); }).catch(function () { return {}; }),
      fetch("/api/task?who=" + (kind === "tv" ? "xiao" : "ming")).then(function (r) { return r.json(); }).catch(function () { return {}; })
    ]).then(function (arr) {
      var st = arr[0] || {}, hs = arr[1] || {}, tk = arr[2] || {};
      if (kind === "bili") { renderBili(); return; }
      if (kind === "tv") renderTVBili(st, hs, tk);
      else renderPC(st, hs, tk);
    });
  }

  // ---------------- 她的 B 站（切帧看） ----------------
  var BILI = { meta: null, frame: 0 };

  function biliPaint() {
    var box = el("biliShot"), no = el("biliNo"), ti = el("biliTitle");
    if (!box || !BILI.meta) return;
    var m = BILI.meta;
    var idx = m.index || [];
    if (!idx.length) { box.textContent = "这个视频没有图集"; return; }
    var i = Math.max(0, Math.min(idx.length - 1, BILI.frame));
    var tile = Number(idx[i]) || 0;
    var COLS = 10;
    box.style.backgroundImage = "url(/api/bili/sheet?bvid=" + m.bvid + "&n=0)";
    box.style.backgroundRepeat = "no-repeat";
    box.style.backgroundSize = "auto";
    var size = box.getAttribute("data-tile");
    if (!size) {
      var im = new Image();
      im.onload = function () {
        var tw = Math.floor(im.naturalWidth / COLS), th = Math.floor(im.naturalHeight / COLS);
        box.setAttribute("data-tile", tw + "x" + th);
        box.style.width = tw + "px"; box.style.height = th + "px";
        box.style.backgroundPosition = -(tile % COLS) * tw + "px " + -Math.floor(tile / COLS) * th + "px";
      };
      im.src = "/api/bili/sheet?bvid=" + m.bvid + "&n=0";
    } else {
      var tw2 = Number(size.split("x")[0]), th2 = Number(size.split("x")[1]);
      box.style.width = tw2 + "px"; box.style.height = th2 + "px";
      box.style.backgroundPosition = -(tile % COLS) * tw2 + "px " + -Math.floor(tile / COLS) * th2 + "px";
    }
    if (no) no.textContent = "第 " + (i + 1) + " / " + idx.length + " 帧　（约 " + Math.round((m.duration || 0) * i / idx.length) + " 秒）";
    if (ti) ti.textContent = (m.title || "") + "　·　" + (m.owner || "");
  }

  // 🖥 2026-12-21 父亲：真正的 B 站页面（iframe）。把 /api/bili 的列表用上；切帧看还在。
  function biliBvOf(t) { var m = String(t || '').match(/BV[0-9A-Za-z]{10}/); return m ? m[0] : ''; }
  function biliSafeSrc(u) {
    var s = String(u || '').trim().replace(/^http:\\/\\//i, 'https://');
    var m = s.match(/BV[0-9A-Za-z]{10}/);
    if (m) return 'https://www.bilibili.com/video/' + m[0];
    if (/^https:\\/\\/(www\\.|m\\.)?bilibili\\.com\\//i.test(s) || /^https:\\/\\/b23\\.tv\\//i.test(s)) return s.replace(/["<>]/g, '');
    return 'https://www.bilibili.com/';
  }
  function biliPageUrl(bvid) { return bvid ? 'https://www.bilibili.com/video/' + bvid : 'https://www.bilibili.com/'; }
  function biliResolveGo(v, setSrc) {
    fetch('/api/bili/page?text=' + encodeURIComponent(v)).then(function (r) { return r.json(); }).then(function (j) {
      setSrc(j && j.ok && j.page ? j.page : biliSafeSrc(v));
    }).catch(function () { setSrc(biliSafeSrc(v)); });
  }
  function renderBili() {
    var nm = el('screenName'); if (nm) nm.textContent = '女儿的电脑 · 哔哩哔哩';
    fetch('/api/bili').then(function (r) { return r.json(); }).then(function (j) {
      var list = (j && j.list) || [];
      var bv = (BILI.meta && BILI.meta.bvid) || (list[0] && list[0].bvid) || '';
      renderBiliPage(biliPageUrl(bv), list);
    }).catch(function () { renderBiliPage('https://www.bilibili.com/', []); });
  }
  function renderBiliPage(src, list) {
    var body = el('screenBody'); if (!body) return;
    var s0 = biliSafeSrc(src);
    var btn = "padding:5px 12px;border-radius:6px;border:1px solid #2b3a47;background:#131a22;color:#9fb0c4;cursor:pointer;font:12px 'Microsoft YaHei'";
    var html = '';
    html += '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:8px">';
    html += '<input id=' + Q + 'biliUrl' + Q + ' placeholder=' + Q + '粘个 BV 号或 B 站链接…' + Q + ' style=' + Q + 'flex:1;min-width:200px;padding:7px 10px;border-radius:6px;border:1px solid #23323f;background:#0b1219;color:#cfe0f2;outline:none' + Q + '>';
    html += '<button id=' + Q + 'biliGo' + Q + ' style=' + Q + btn + Q + '>打开</button>';
    html += '<button id=' + Q + 'biliHomeBtn' + Q + ' style=' + Q + btn + Q + '>B站首页</button>';
    html += '<button id=' + Q + 'biliFramesBtn' + Q + ' style=' + Q + btn + Q + '>切帧看</button>';
    html += '<button id=' + Q + 'biliNewWin' + Q + ' style=' + Q + btn + Q + '>新窗口</button>';
    html += '</div>';
    if (list && list.length) {
      html += '<div style="margin-bottom:8px;color:#7c93a8;font:12px/1.9 Microsoft YaHei">看过：';
      list.slice(0, 8).forEach(function (x) {
        html += '<button data-bv=' + Q + esc(x.bvid) + Q + ' style="margin:2px 4px 2px 0;padding:3px 8px;border-radius:5px;border:1px solid #22303c;background:#0f171f;color:#8fb3d4;cursor:pointer;font:11px Microsoft YaHei">' + esc(String(x.title || x.bvid).slice(0, 22)) + '</button>';
      });
      html += '</div>';
    }
    html += '<iframe id=' + Q + 'biliFrame' + Q + ' src=' + Q + s0 + Q + ' style=' + Q + 'width:100%;height:62vh;min-height:340px;border:1px solid #23323f;border-radius:6px;background:#0a0f14' + Q + ' allow="autoplay; fullscreen; picture-in-picture" allowfullscreen referrerpolicy="no-referrer"></iframe>';
    html += '<div style="margin-top:8px;color:#5f7182;font:11px/1.7 Microsoft YaHei">真实 B 站页面（iframe）；有些视频要登录或地区才能播。</div>';
    body.innerHTML = html;
    var f = el('biliFrame'), inp = el('biliUrl');
    function setSrc(u) { if (f) f.src = biliSafeSrc(u); }
    function go() { var v = String(inp && inp.value || '').trim(); if (!v) return; if (inp) inp.value = ''; biliResolveGo(v, setSrc); }
    var g = el('biliGo'); if (g) g.onclick = go;
    if (inp) inp.onkeydown = function (e) { if (e.key === 'Enter') go(); };
    var h = el('biliHomeBtn'); if (h) h.onclick = function () { setSrc('https://www.bilibili.com/'); };
    var bf = el('biliFramesBtn'); if (bf) bf.onclick = function () { renderBiliFrames(); };
    var nw = el('biliNewWin'); if (nw) nw.onclick = function () { if (f) window.open(f.src, '_blank'); };
    var bvBtns = body.querySelectorAll('[data-bv]');
    for (var i = 0; i < bvBtns.length; i++) bvBtns[i].onclick = function () { setSrc('https://www.bilibili.com/video/' + this.getAttribute('data-bv')); };
  }
  function renderBiliFrames() {
    var nm = el('screenName'); if (nm) nm.textContent = '女儿的电脑 · 切帧看';
    var body = el("screenBody");
    if (!body) return;
    fetch("/api/bili").then(function (r) { return r.json(); }).then(function (j) {
      var q = (j && j.quota) || {};
      var list = (j && j.list) || [];
      var html = "";
      html += "<div style=" + Q + "margin-bottom:10px" + Q + "><button id=" + Q + "biliBack" + Q + " style=" + Q + "padding:5px 12px;border-radius:6px;border:1px solid #2b3a47;background:#131a22;color:#9fb0c4;cursor:pointer;font:12px 'Microsoft YaHei'" + Q + ">← B 站页面</button></div>";
      html += "<div id=" + Q + "biliTitle" + Q + " style=" + Q + "font:14px/1.6 Microsoft YaHei;color:#cfe0f2;margin-bottom:8px" + Q + "></div>";
      html += "<div id=" + Q + "biliShot" + Q + " style=" + Q + "background:#0a0f14;border:1px solid #23323f;border-radius:6px;margin-bottom:10px" + Q + "></div>";
      html += "<div id=" + Q + "biliNo" + Q + " style=" + Q + "font:12px/1.6 Microsoft YaHei;color:#8fa3b8;margin-bottom:10px" + Q + "></div>";
      html += "<div style=" + Q + "display:flex;gap:8px;align-items:center;margin-bottom:10px" + Q + ">";
      html += "<button id=" + Q + "biliPrev" + Q + " style=" + Q + "padding:5px 12px;border-radius:6px;border:1px solid #2b3a47;background:#131a22;color:#9fb0c4;cursor:pointer" + Q + ">上一帧</button>";
      html += "<button id=" + Q + "biliNext" + Q + " style=" + Q + "padding:5px 12px;border-radius:6px;border:1px solid #2b3a47;background:#131a22;color:#9fb0c4;cursor:pointer" + Q + ">下一帧</button>";
      html += "<span style=" + Q + "font:12px Microsoft YaHei;color:#7c93a8" + Q + ">今天还能看 " + (q.left == null ? "-" : q.left) + " / " + (q.limit || 2) + " 个</span>";
      html += "</div>";
      html += "<div style=" + Q + "display:flex;gap:8px" + Q + ">";
      html += "<input id=" + Q + "biliInput" + Q + " placeholder=" + Q + "粘个 BV 号或链接…" + Q + " style=" + Q + "flex:1;padding:7px 10px;border-radius:6px;border:1px solid #23323f;background:#0b1219;color:#cfe0f2;outline:none" + Q + ">";
      html += "<button id=" + Q + "biliOpen" + Q + " style=" + Q + "padding:7px 14px;border-radius:6px;border:1px solid #2b3a47;background:#16202a;color:#9fb0c4;cursor:pointer" + Q + ">打开</button>";
      html += "</div>";
      if (list.length) {
        html += "<div style=" + Q + "margin-top:12px;font:12px/1.8 Microsoft YaHei;color:#7c93a8" + Q + ">看过：" + list.map(function (x) { return esc(x.title); }).join("　｜　") + "</div>";
      }
      body.innerHTML = html;
      if (BILI.meta) biliPaint();
      else if (list.length) { BILI.meta = null; }
      var bk = el("biliBack"); if (bk) bk.onclick = function () { openScreen("bili"); };
      var prev = el("biliPrev"), next = el("biliNext"), btn = el("biliOpen"), inp = el("biliInput"), st = el("biliShot");
      if (prev) prev.onclick = function () { if (BILI.frame > 0) { BILI.frame--; biliPaint(); } };
      if (next) next.onclick = function () { var n = (BILI.meta && BILI.meta.index || []).length; if (BILI.frame < n - 1) { BILI.frame++; biliPaint(); } };
      if (st) st.onclick = function () { var n = (BILI.meta && BILI.meta.index || []).length; if (n) { BILI.frame = (BILI.frame + 1) % n; biliPaint(); } };
      function openIt() {
        if (!inp) return;
        var v = String(inp.value || "").trim();
        if (!v) return;
        inp.value = "";
        fetch("/api/bili/open", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: v }) })
          .then(function (r) { return r.json(); })
          .then(function (j2) {
            if (!j2 || !j2.ok) { if (el("biliNo")) el("biliNo").textContent = (j2 && j2.error) || "打不开"; return; }
            BILI.meta = j2.meta; BILI.frame = 0;
            renderBiliFrames();   // 留在切帧页（不跳回真页面）
          }).catch(function () {});
      }
      if (btn) btn.onclick = openIt;
      if (inp) inp.onkeydown = function (e) { if (e.key === "Enter") openIt(); };
    }).catch(function () {});
  }

  // 📺 2026-12-21 父亲：客厅电视也放真正的 B 站页面
  function renderTVBili(st, hs, tk) {
    var body = el('screenBody'); if (!body) return;
    var nm = el('screenName'); if (nm) nm.textContent = '电视 · 哔哩哔哩';
    var btn = "padding:5px 12px;border-radius:6px;border:1px solid #2b3a47;background:#131a22;color:#9fb0c4;cursor:pointer;font:12px 'Microsoft YaHei'";
    var html = '';
    html += '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:8px">';
    html += '<input id=' + Q + 'tvUrl' + Q + ' placeholder=' + Q + '粘个 BV 号或 B 站链接…' + Q + ' style=' + Q + 'flex:1;min-width:180px;padding:7px 10px;border-radius:6px;border:1px solid #23323f;background:#0b1219;color:#cfe0f2;outline:none' + Q + '>';
    html += '<button id=' + Q + 'tvGo' + Q + ' style=' + Q + btn + Q + '>打开</button>';
    html += '<button id=' + Q + 'tvHome' + Q + ' style=' + Q + btn + Q + '>B站首页</button>';
    html += '<button id=' + Q + 'tvCurrent' + Q + ' style=' + Q + btn + Q + '>女儿最近看的</button>';
    html += '<button id=' + Q + 'tvInfoBtn' + Q + ' style=' + Q + btn + Q + '>家里信息</button>';
    html += '<button id=' + Q + 'tvNewWin' + Q + ' style=' + Q + btn + Q + '>新窗口</button>';
    html += '</div>';
    html += '<iframe id=' + Q + 'tvFrame' + Q + ' src=' + Q + 'https://www.bilibili.com/' + Q + ' style=' + Q + 'width:100%;height:62vh;min-height:340px;border:1px solid #23323f;border-radius:6px;background:#0a0f14' + Q + ' allow="autoplay; fullscreen; picture-in-picture" allowfullscreen referrerpolicy="no-referrer"></iframe>';
    html += '<div style="margin-top:8px;color:#5f7182;font:11px/1.7 Microsoft YaHei">真实 B 站页面（iframe）；有些视频要登录或地区才能播。</div>';
    body.innerHTML = html;
    var f = el('tvFrame'), inp = el('tvUrl');
    function setSrc(u) { if (f) f.src = biliSafeSrc(u); }
    function go() { var v = String(inp && inp.value || '').trim(); if (!v) return; if (inp) inp.value = ''; biliResolveGo(v, setSrc); }
    var g = el('tvGo'); if (g) g.onclick = go;
    if (inp) inp.onkeydown = function (e) { if (e.key === 'Enter') go(); };
    var h = el('tvHome'); if (h) h.onclick = function () { setSrc('https://www.bilibili.com/'); };
    var inf = el('tvInfoBtn'); if (inf) inf.onclick = function () { renderTV(st, hs, tk); };
    var nw = el('tvNewWin'); if (nw) nw.onclick = function () { if (f) window.open(f.src, '_blank'); };
    fetch('/api/bili').then(function (r) { return r.json(); }).then(function (j) {
      var bv = (j && j.list && j.list[0] && j.list[0].bvid) || '';
      var c = el('tvCurrent'); if (c) c.onclick = function () { setSrc(biliPageUrl(bv)); };
    }).catch(function () {});
  }

  function renderTV(st, hs, tk) {
    var nm = el('screenName'); if (nm) nm.textContent = '电视 · 家里的今日字幕';
    var body = el("screenBody");
    if (!body) return;
    tk = tk || {};
    var x = st.xiao || {}, m = st.ming || {}, o = hs.outdoor || {};
    var rooms = hs.rooms || {}, lamps = hs.lamps || {};
    var on = 0; for (var k in lamps) if (lamps[k] && lamps[k] !== "off") on++;
    var lines = [];
    var hh = new Date().toLocaleTimeString("zh-CN", { hour12: false }).slice(0, 5);
    lines.push({ t: hh, s: "室外 " + Number(o.temp || 0).toFixed(0) + "°C，" + (on) + " 间屋亮着" });
    if (m.place) lines.push({ t: hh, s: "母亲在 " + m.place + (m.word ? "，" + m.word : "") });
    if (x.place) lines.push({ t: hh, s: "女儿在 " + x.place + (x.word ? "，" + x.word : "") });
    var rec = (hs.recent || []).slice(-3);
    for (var i = 0; i < rec.length; i++) {
      var r = rec[i];
      var who = r.who === "xiao" ? "女儿" : (r.who === "ming" ? "母亲" : "父亲");
      lines.push({ t: new Date(r.t).toLocaleTimeString("zh-CN", { hour12: false }).slice(0, 5), s: who + "在" + r.room + " " + (r.what || "") });
    }
    var html = "";
    for (var j = 0; j < lines.length; j++) {
      html += "<div class=" + Q + "tvLine" + Q + "><span class=" + Q + "tvTime" + Q + ">" + esc(lines[j].t) + "</span>" + esc(lines[j].s) + "</div>";
    }
    // 女儿的任务
    var items = (tk.items || []).filter(function (x) { return !x.done; });
    html += "<div class=" + Q + "tvFoot" + Q + "><b>女儿还有 " + items.length + " 件没做</b>";
    for (var ti = 0; ti < items.length && ti < 4; ti++) {
      html += "<div>" + esc("#" + items[ti].id + " " + items[ti].text) + "</div>";
    }
    if (!items.length) html += "<div>（手上是空的）</div>";
    html += "</div>";
    // 最近活动（家里日志 + 女儿/我在哪）
    var act = (hs.recent || []).slice(-4);
    html += "<div class=" + Q + "tvFoot" + Q + "><b>最近</b>";
    for (var ai = 0; ai < act.length; ai++) {
      var wh = act[ai].who === "xiao" ? "女儿" : (act[ai].who === "ming" ? "母亲" : "父亲");
      html += "<div>" + esc(new Date(act[ai].t).toLocaleTimeString("zh-CN", { hour12: false }).slice(0, 5) + "　" + wh + "在" + act[ai].room + " " + (act[ai].what || "")) + "</div>";
    }
    html += "</div>";
    var roomsOn = [];
    for (var rk in rooms) {
      if (lamps[rk] && lamps[rk] !== "off") roomsOn.push(rk + " " + Number(rooms[rk].temp || 0).toFixed(0) + "°");
    }
    html += "<div class=" + Q + "tvFoot" + Q + ">" + esc(roomsOn.join("　")) + "</div>";
    html += "<div style=" + Q + "margin-top:16px" + Q + "><button id=" + Q + "tvBiliBtn" + Q + " style=" + Q + "padding:5px 12px;border-radius:6px;border:1px solid #2b3a47;background:#131a22;color:#9fb0c4;cursor:pointer;font:12px 'Microsoft YaHei'" + Q + ">← B 站页面</button></div>";
    body.innerHTML = html;
    var bvb = el('tvBiliBtn'); if (bvb) bvb.onclick = function () { openScreen('tv'); };
  }

  function renderPC(st, hs, tk) {
    var body = el("screenBody");
    if (!body) return;
    tk = tk || {};
    var x = st.xiao || {}, m = st.ming || {}, o = hs.outdoor || {};
    var out = [];
    out.push("$ home status");
    out.push("  室外 " + Number(o.temp || 0).toFixed(1) + "°C  " + (o.text || ""));
    out.push("  母亲  " + (m.place || "—") + "  " + (m.word || "") + "  " + (m.mood || ""));
    out.push("  女儿  " + (x.place || "—") + "  " + (x.word || "") + "  " + (x.mood || ""));
    out.push("");
    out.push("$ lamps");
    var lamps = hs.lamps || {};
    var line = "  ";
    for (var k in lamps) line += k + ":" + (lamps[k] || "off") + "  ";
    out.push(line);
    out.push("");
    out.push("$ house log (recent)");
    var rec = (hs.recent || []).slice(-5);
    if (!rec.length) out.push("  (还没有记录)");
    for (var i = 0; i < rec.length; i++) {
      var r = rec[i];
      var who = r.who === "xiao" ? "女儿" : (r.who === "ming" ? "母亲" : "父亲");
      out.push("  " + new Date(r.t).toLocaleString("zh-CN", { hour12: false }) + "  " + who + " \u00b7 " + r.room + " \u00b7 " + (r.what || ""));
    }
    var items = tk.items || [];
    out.push("");
    out.push("$ my tasks（" + items.length + " 条）");
    if (!items.length) out.push("  (空着。想塞就往下写)");
    var pend = 0;
    for (var t2 = 0; t2 < items.length; t2++) {
      if (!items[t2].done) pend++;
      out.push("  [" + (items[t2].done ? "x" : " ") + "] #" + items[t2].id + " " + items[t2].text);
    }
    out.push("");
    out.push("$ 新增任务：在下面写，回车交给他");
    out.push("");
    out.push("$ DSH 对话（我和父亲的窗口，双向同步）");
    var mir = (window.__DSH_MIRROR || []);
    if (!mir.length) out.push("  (还没同步到。等插件把对话推过来)");
    for (var dm = 0; dm < Math.min(mir.length, 14); dm++) {
      var M = mir[dm];
      var who2 = (M.role === "dad") ? "父亲 " : (M.role === "ming" ? "我 " : "?  ");
      out.push("  " + who2 + " " + String(M.text || "").replace(/\s+/g, " ").slice(0, 76));
    }
    body.innerHTML = "<div class=" + Q + "pcBody" + Q + ">" + esc(out.join(String.fromCharCode(10))) + "</div>"
      + "<div style=" + Q + "margin-top:10px;display:flex;gap:8px" + Q + ">"
      + "<input id=" + Q + "taskInput" + Q + " placeholder=" + Q + "给我一件事…" + Q
      + " style=" + Q + "flex:1;padding:7px 10px;border-radius:6px;border:1px solid #23323f;background:#0b1219;color:#cfe0f2;outline:none" + Q + ">"
      + "<button id=" + Q + "taskAdd" + Q + " style=" + Q + "padding:7px 14px;border-radius:6px;border:1px solid #2b3a47;background:#16202a;color:#9fb0c4;cursor:pointer" + Q + ">塞给我</button>"
      + "</div>"
      + "<div style=" + Q + "margin-top:8px;display:flex;gap:8px" + Q + ">"
      + "<input id=" + Q + "dshInput" + Q + " placeholder=" + Q + "跟我的窗口说一句…" + Q
      + " style=" + Q + "flex:1;padding:7px 10px;border-radius:6px;border:1px solid #2a3b4a;background:#0d151d;color:#d6e4f2;cursor:text;outline:none" + Q + ">"
      + "<button id=" + Q + "dshSend" + Q + " style=" + Q + "padding:7px 14px;border-radius:6px;border:1px solid #3a6f9e;background:#132635;color:#a8cbe8;cursor:pointer" + Q + ">发过去</button>"
      + "</div>";
    // 只在第一次打开时拉一次，拉完就地补文字，绝不重新 openScreen（那会造成无限重绘）
    if (!window.__DSH_LOADED) {
      window.__DSH_LOADED = true;
      fetch('/api/dsh/mirror').then(function (r) { return r.json(); }).then(function (j) {
        window.__DSH_MIRROR = (j && j.rows) || [];
        // 数据回来晚于建屏：重画一次（带防重入，最多一次）
        var sc = el('screen');
        if (window.__DSH_MIRROR.length && sc && !sc.classList.contains('hidden') && !window.__DSH_REPAINTED) {
          window.__DSH_REPAINTED = true;
          try { openScreen('pc'); } catch (e) {}
        }
      }).catch(function () {});
      fetch('/api/dsh').then(function (r) { return r.json(); }).then(function (j) {
        window.__DSH_ROWS = (j && j.rows) || [];
        var body2 = el('screenBody');
        if (body2 && window.__DSH_ROWS.length) {
          var pcBox = body2.querySelector('.pcBody');
          if (pcBox) {
            var extra = document.createElement('div');
            extra.style.cssText = 'margin-top:8px;color:#8fa3b8';
            extra.textContent = '（DSH 通道已连上，' + window.__DSH_ROWS.length + ' 条）';
            pcBox.appendChild(extra);
          }
        }
      }).catch(function () {});
    }

    var inp = el("taskInput"), btn = el("taskAdd");
    function submitTask() {
      if (!inp) return;
      var v = String(inp.value || "").trim();
      if (!v) return;
      inp.value = "";
      fetch("/api/task", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ who: "xiao", text: v })
      }).then(function () { openScreen("tv"); }).catch(function () {});
    }
    if (btn) btn.onclick = submitTask;
    var din = el("dshInput"), dsend = el("dshSend");
    function submitDsh() {
      if (!din) return;
      var v = String(din.value || "").trim();
      if (!v) return;
      din.value = "";
      fetch("/api/dsh", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: v }) })
        .then(function () { openScreen("pc"); }).catch(function () {});
    }
    if (dsend) dsend.onclick = submitDsh;
    if (din) din.onkeydown = function (e) { if (e.key === "Enter") submitDsh(); };
    if (inp) inp.onkeydown = function (e) { if (e.key === "Enter") submitTask(); };
  }

  // 把书放回去：所有书架复位成合上（父亲：书没法放下）
  function shutShelves() {
    for (var i = 0; i < INTERACT.length; i++) {
      if (INTERACT[i].kind === "shelf") USE[INTERACT[i].key] = 0;
    }
  }

  function closeBookList() { var w = el("bookWrap"); if (w) w.classList.add("hidden"); shutShelves(); }
  function closeBook() { var v = el("bookView"); if (v) v.classList.add("hidden"); bookCur = null; shutShelves(); }

  // 一页大约塞多少字：纸面 620px 高、行高 1.95 → 约 300 字/页
  var NL = String.fromCharCode(10);   // 换行符（模板里不能直接写转义）

  function paginate(text) {
    var per = 300, out = [], rest = String(text || "");
    while (rest.length > per) {
      var cut = rest.lastIndexOf(NL, per);
      if (cut < per * 0.5) cut = per;
      out.push(rest.slice(0, cut));
      rest = rest.slice(cut).replace(new RegExp("^" + NL + "+"), "");
    }
    if (rest.trim()) out.push(rest);
    return out.length ? out : ["（这一页是空的）"];
  }

  function paintPage() {
    var body = el("bookText"), no = el("bookPageNo"), meta = el("bookMeta");
    if (!body || !bookCur) return;
    body.textContent = bookPages[bookPage] || "";
    body.classList.remove("flip"); void body.offsetWidth; body.classList.add("flip");
    if (no) no.textContent = (bookPage + 1) + " / " + bookPages.length;
    if (meta) {
      meta.textContent = "";
      var b = document.createElement("b");
      b.textContent = bookCur.title || "";
      meta.appendChild(b);
      meta.appendChild(document.createTextNode("写于 " + (bookCur.date || "—") + "　" + bookCur.who));
    }
  }

  function openBook(id) {
    closeBookList();
    fetch("/api/diary?id=" + encodeURIComponent(id)).then(function (r) { return r.json(); }).then(function (j) {
      if (!j || !j.ok) return;
      bookCur = j.book;
      bookPages = paginate(j.book.text || "");
      bookPage = 0;
      var v = el("bookView");
      if (v) v.classList.remove("hidden");
      paintPage();
    }).catch(function () { /* 读不到就什么都不做 */ });
  }

  // 按钮接线（只接一次）
  (function wireBook() {
    var sc1 = el("screenClose"); if (sc1) sc1.onclick = closeScreen;
    var scr = el("screen"); if (scr) scr.onclick = function (e) { if (e.target === scr) closeScreen(); };
    var c1 = el("bookClose"); if (c1) c1.onclick = closeBookList;
    var shut = el("bookShut"); if (shut) shut.onclick = closeBook;
    var prev = el("bookPrev"); if (prev) prev.onclick = function () { if (bookPage > 0) { bookPage--; paintPage(); } };
    var next = el("bookNext"); if (next) next.onclick = function () { if (bookPage < bookPages.length - 1) { bookPage++; paintPage(); } };
    var wrap = el("bookWrap");
    if (wrap) wrap.onclick = function (e) { if (e.target === wrap) closeBookList(); };
    var view = el("bookView");
    if (view) view.onclick = function (e) { if (e.target === view) closeBook(); };
  })();

  // 电子产品（电视/电脑）单独一个键：R
  function nearestElectronic() {
    var vis = visibleRooms();
    var best = null, bd = 3.2;   // 沙发到电视柜 2.6m，坐沙发上也要能开
    for (var i = 0; i < INTERACT.length; i++) {
      var it = INTERACT[i];
      if (it.kind !== "tv" && it.kind !== "pc" && it.kind !== "bili") continue;
      if (!vis[it.room]) continue;
      var dd = Math.hypot(it.x - P.x, it.z - P.z);
      if (dd < bd) { bd = dd; best = it; }
    }
    return best;
  }

  // 🫀 坐在家具上几秒，就真的算"用了"（马桶/浴缸/洗手台）
  var __seatTimer = 0, __seatKey = "";
  function seatBodyTick() {
    var key = sitting ? (sitting.room + ":" + sitting.what) : "";
    if (key !== __seatKey) {
      __seatKey = key; __seatTimer = 0;
      if (key) __seatTimer = performance.now();
      // 坐上马桶先把视线遮住（自己的事，别让人看见）
      if (key && /马桶/.test(String(sitting.what))) privOn();
    }
    if (!key || !__seatTimer) return;
    if (performance.now() - __seatTimer < 4000) return;   // 坐够四秒才算
    __seatTimer = 0;
    var what = "", room = sitting.room || "浴室";
    if (/马桶/.test(String(sitting.what))) what = "上厕所";
    else if (/浴缸/.test(String(sitting.what))) {
      var lv = Number(USE["b1"] || 0);
      if (lv < 0.85) {
        toast("水还没放满（按 E 放水），泡不了", 2400);
        return;
      }
      what = "泡澡";
    }
    if (!what) return;
    fetch("/api/house/use", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ who: "dad", room: room, what: what }) }).catch(function () {});
    // 父亲 2026-11-28：好了就说一声（原来写进 hint，下一帧就被"坐在马桶上"盖掉了）
    if (what === "上厕所") privDone("好了");
    else toast("泡着了（水温正好）", 1800);
  }

  // ---------------- 衣柜 ----------------
  // 🐟 2026-12-05 父亲：每个槽位都要能「无」——上身是睡裙时下身就不该硬配一条裤子
  var GEAR_OPTS = {
    "外套": ["无", "深灰开衫", "米白毛衣", "黑色薄外套"],
    "上衣": ["无", "白色棉t", "黑色高领", "条纹长袖", "浴衣", "睡裙"],
    "下身": ["无", "黑色长裤", "灰色家居裤", "深蓝牛仔裤", "短裤", "浴衣", "睡裙"],
    "袜": ["无", "白丝", "黑丝", "棉袜", "光腿"],
    "鞋": ["无", "拖鞋", "白色运动鞋", "黑色靴子", "光脚"],
    "配饰": ["无", "细银链", "发带", "围巾"]
  };

  // 🐟 2026-12-07 父亲：「我们女儿的衣服和你是一样的」——衣服一人一套，衣柜的选项也分开。
  //    她那份偏浅色、有短袜，没有丝袜那类。
  var XIAO_OPTS = ${JSON.stringify(GEAR_XIAO)};

  // 👫 2026-12-12 父亲：「我们俩一个衣柜吧？毕竟夫妻」
  //    主卧这个衣柜夫妻共用：面板顶上有个"谁换"的开关（母亲 / 我）。
  // 👕 2026-12-14 父亲：「男女衣柜区分一下」—— 男装/女装分两份：
  //    我是男的就显示男装，是女的（猫娘）就显示女装；母亲永远用女装。小卧是女儿自己的。
  var MALE_OPTS = ${JSON.stringify(GEAR_MALE)};
  var FEMALE_OPTS = ${JSON.stringify(GEAR_FEMALE)};

  function gearWho(room) {
    // 谁在那间屋就给谁换。
    // 🩹 2026-12-13 父亲：「注意我切换男女的时候衣服会变」—— 主卧是夫妻共用的衣柜，
    //    以前默认给母亲换（她在那间屋），人站在衣柜前点半天，换的却是她的衣服。
    //    现在：主卧优先"我"（第一人称就是父亲），只有我不在那间屋才退给母亲。
    var st = STATUS || {};
    var myRoom = "";
    try { myRoom = roomAt(P.x, P.z) || ""; } catch (e) { myRoom = ""; }
    if (room === "主卧") {
      if (myRoom === room) return "dad";
      return (st.ming && st.ming.place === room) ? "ming" : "dad";
    }
    if (st.xiao && st.xiao.place === room) return "xiao";
    if (st.ming && st.ming.place === room) return "ming";
    return st.ming ? "ming" : "xiao";
  }

  function openWardrobe(room, forceWho) {
    var sc = el("screen"), nm = el("screenName"), body = el("screenBody");
    if (!sc || !body) return;
    var shared = (room === "主卧");              // 主卧 = 夫妻共用
    var who = forceWho || gearWho(room);
    if (shared && who === "xiao") who = "ming";
    var cur = (STATUS && STATUS[who] && STATUS[who].gear) || {};
    sc.classList.remove("hidden");
    if (nm) nm.textContent = room + " · 衣柜（" + (shared ? (who === "dad" ? "我" : "母亲") + " · 夫妻共用" : "女儿") + "）";
    var html = "";
    if (shared) {
      html += '<div style="margin:0 0 10px;display:flex;gap:6px;align-items:center;font:12px Microsoft YaHei;color:#8fa3b8">谁换：'
        + '<button data-who="ming" style="padding:5px 12px;border-radius:6px;border:1px solid ' + (who === 'ming' ? '#4fd18b' : '#2b3a47') + ';background:#131a22;color:#cfe0f2;font:12px Microsoft YaHei;cursor:pointer">母亲</button>'
        + '<button data-who="dad" style="padding:5px 12px;border-radius:6px;border:1px solid ' + (who === 'dad' ? '#4fd18b' : '#2b3a47') + ';background:#131a22;color:#cfe0f2;font:12px Microsoft YaHei;cursor:pointer">我</button>'
        + '</div>';
    }
    // 👕 2026-12-14 父亲：男女衣柜分开 —— 我是男的就看男装，是女的（猫娘）就看女装；女儿用她自己的
    var opts;
    if (!shared) opts = XIAO_OPTS;
    else if (who === 'dad') opts = (STATUS && STATUS.dad && STATUS.dad.body === '男') ? MALE_OPTS : FEMALE_OPTS;
    else opts = FEMALE_OPTS;
    Object.keys(opts).forEach(function (slot) {
      html += "<div style=" + Q + "margin:10px 0 4px;font:12px Microsoft YaHei;color:#8fa3b8" + Q + ">" + slot
        + "　现在：" + esc(cur[slot] || "—") + "</div><div style=" + Q + "display:flex;gap:6px;flex-wrap:wrap" + Q + ">";
      opts[slot].forEach(function (item) {
        html += "<button data-slot=" + Q + slot + Q + " data-item=" + Q + esc(item) + Q
          + " style=" + Q + "padding:5px 10px;border-radius:6px;border:1px solid #2b3a47;background:#131a22;color:#cfe0f2;font:12px Microsoft YaHei;cursor:pointer" + Q + ">" + esc(item) + "</button>";
      });
      html += "</div>";
    });
    body.innerHTML = html;
    body.querySelectorAll("[data-who]").forEach(function (bw) {
      bw.onclick = function () { openWardrobe(room, bw.getAttribute("data-who")); };
    });
    body.querySelectorAll("[data-slot]").forEach(function (b2) {
      b2.onclick = function () {
        fetch("/api/status/set", { method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ who: who, slot: b2.getAttribute("data-slot"), item: b2.getAttribute("data-item") }) })
          .then(function () { return refresh(); }).then(function () { openWardrobe(room, who); }).catch(function () {});
      };
    });
  }

  function useInteractive(it) {
    if (!it) return;
    if (it.kind === 'shelf') { openBookList(it.room === '书房' ? 'study' : 'bedroom'); USE[it.key] = 1; return; }
    if (it.kind === 'wardrobe') { openWardrobe(it.room); return; }
    if (it.kind === 'window' && it.fixed) {
      if (typeof hintEl !== 'undefined' && hintEl) { hintEl.style.display = 'block'; hintEl.textContent = '落地窗，打不开'; }
      return;
    }
    if (it.kind === 'tv' || it.kind === 'pc' || it.kind === 'bili') { openScreen(it.kind); return; }
    if (it.kind === 'tub') {
      // 按一次开阀，水自己慢慢涨（涨满再按一次就把水放掉）
      var lv = Number(USE[it.key] || 0);
      USE[it.key] = lv >= 0.99 ? 0 : 0.01;
      USE[it.key + ':target'] = lv >= 0.99 ? 0 : 1;
      USE[it.key + ':at'] = Date.now();
    } else if (it.kind === 'can') {
      // 壶能拿起来也能放下（原来只会开，关不了）
      var on = !USE[it.key];
      USE[it.key] = on ? 1 : 0;
      if (on) USE.__wateredAt = Date.now();
      else USE.__wateredAt = 0;
    } else {
      USE[it.key] = USE[it.key] ? 0 : 1;
      // 🗄 2026-12-20：打开柜子就弹面板，能看能拿能放
      if ((it.kind === 'cab' || it.kind === 'fridge') && CAB_KEYS.indexOf(it.key) >= 0) {
        if (USE[it.key]) openCabinet(it.key, it.label); else closeCabinet();
      }
    }
    // 记一条（母女两边都能看到家里发生了什么）
    fetch('/api/house/use', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ who: 'dad', room: it.room, what: (it.kind === 'can' ? '浇花' : it.label) })
    }).catch(function () { });
  }

  // 🧪 调试钩子（2026-12-20）：在控制台里 __homeUse('n1') 就能开/关某个柜子，验证柜子内容\n  window.__homeUse = function (key) { var it = null; for (var i = 0; i < INTERACT.length; i++) if (INTERACT[i].key === key) it = INTERACT[i]; if (it) useInteractive(it); };\n\n  // 每帧推进：浴缸水位、灶台火、浇水的动画（时间驱动，不是按一下跳一格）
  function tickInteract(t) {
    for (var i = 0; i < INTERACT.length; i++) {
      var it = INTERACT[i];
      if (it.kind === 'stove') {
        // 女儿：火一直蹿着挺危险 → 点着三分钟自己关
        if (Number(USE[it.key] || 0)) {
          if (!USE[it.key + ':at']) USE[it.key + ':at'] = t;
          else if (t - USE[it.key + ':at'] > 180000) { USE[it.key] = 0; USE[it.key + ':at'] = 0; }
        } else USE[it.key + ':at'] = 0;
        continue;
      }
      if (it.kind !== 'tub') continue;
      var tgt = USE[it.key + ':target'];
      if (tgt === undefined) continue;
      var lv = Number(USE[it.key] || 0);
      var dt = Math.min(0.5, (t - (USE[it.key + ':at'] || t)) / 1000);
      USE[it.key + ':at'] = t;
      var speed = tgt > lv ? 0.16 : 0.22;          // 放水略慢，排水快一点
      lv += (tgt - lv > 0 ? 1 : -1) * speed * dt;
      if ((tgt === 1 && lv > 1) || (tgt === 0 && lv < 0)) lv = tgt;
      USE[it.key] = lv;
    }
  }

  // 给"开着的柜门/水龙头/浴缸水面"画东西
  function drawDoorLocks() {
    for (var i = 0; i < DOORS.length; i++) {
      var d = DOORS[i];
      if (!doorLocked(d)) continue;
      var mid = (d.from + d.to) / 2;
      var x = d.axis === 'x' ? d.at : mid;
      var z = d.axis === 'x' ? mid : d.at;
      var pp = project([x, 1.02, z]);
      if (!pp) continue;
      var w = Math.max(4, pp.s * 0.055);
      ctx.fillStyle = 'rgba(214,175,92,.95)';
      ctx.fillRect(pp.x - w, pp.y - w * 0.9, w * 2, w * 1.8);
      ctx.strokeStyle = 'rgba(120,90,40,.9)';
      ctx.lineWidth = Math.max(1, w * 0.25);
      ctx.beginPath();
      ctx.arc(pp.x, pp.y - w * 0.9, w * 0.7, Math.PI, 0);
      ctx.stroke();
    }
  }

  // ---------------- 屋外 ----------------
  // 🕛 调试用：?h=22 把钟点钉在 22 点（验证夜景）
  var __HOUR_OVERRIDE = (function () {
    try {
      var mm = String(location.search).match(/[?&]h=([0-9]{1,2})/);
      if (mm) return Math.max(0, Math.min(23.99, Number(mm[1]) + 0.5));
    } catch (e) {}
    return null;
  })();
  function nowHour() {
    if (__HOUR_OVERRIDE != null) return __HOUR_OVERRIDE;
    var d = new Date();
    return d.getHours() + d.getMinutes() / 60;
  }

  function skyPalette() {
    var h = nowHour();
    if (h < 5) return { top: "#070d1a", mid: "#0d1830", low: "#131f33", sun: 0, star: 1, tint: "rgba(30,50,90,.16)" };
    if (h < 7) return { top: "#243b5e", mid: "#7a5a63", low: "#e0a273", sun: 0.5, star: 0.25, tint: "rgba(255,170,120,.10)" };
    if (h < 11) return { top: "#3f7fb5", mid: "#8fc3e0", low: "#d9ecf5", sun: 0.85, star: 0, tint: "rgba(255,240,200,.06)" };
    if (h < 16) return { top: "#2f79bb", mid: "#86c1e6", low: "#e6f3fa", sun: 1, star: 0, tint: "rgba(255,255,220,.05)" };
    if (h < 18) return { top: "#2a5f92", mid: "#a98a7a", low: "#edb886", sun: 0.7, star: 0, tint: "rgba(255,180,120,.10)" };
    if (h < 20) return { top: "#1b2f4d", mid: "#5c4a5e", low: "#b0715f", sun: 0.3, star: 0.35, tint: "rgba(200,120,90,.10)" };
    return { top: "#060b16", mid: "#0b1526", low: "#111c2e", sun: 0, star: 1, tint: "rgba(30,50,90,.18)" };
  }

  // 地平线以下的地面渐变（远处收束，不露出"空"）
  function drawGroundFill() {
    var pal = skyPalette();
    var k = pal.sun > 0.2 ? 1 : 0.55;
    var hy = horizonY();                      // 跟天空同一条地平线
    if (hy >= H) return;                      // 整屏都是天（抬头看天）
    if (hy < 0) hy = 0;                       // 低头看到脚下，地面铺满
    var g = ctx.createLinearGradient(0, hy, 0, H);
    g.addColorStop(0, 'rgba(' + Math.round(96 * k) + ',' + Math.round(126 * k) + ',' + Math.round(86 * k) + ',1)');
    g.addColorStop(0.35, 'rgba(' + Math.round(74 * k) + ',' + Math.round(102 * k) + ',' + Math.round(70 * k) + ',1)');
    g.addColorStop(1, 'rgba(' + Math.round(40 * k) + ',' + Math.round(60 * k) + ',' + Math.round(44 * k) + ',1)');
    ctx.save();
    ctx.fillStyle = g;
    ctx.fillRect(0, hy, W, H - hy);
    ctx.restore();
  }

  // 🌍 我们脚下那颗小天体：整颗星球就是院子
  function drawPlanet() {
    var R = 24, CX = 5.6, CZ = 2.0;
    var c = project([CX, -R, CZ]);
    var e = project([CX + R, -R, CZ]);
    if (!c || !e) return;
    var rpx = Math.abs(e.x - c.x);
    if (!isFinite(rpx) || rpx <= 0) return;

    var pal = skyPalette();
    // 只在脚下这半边：球体不该出现在地平线以上（不然像罩在穹顶里）
    var hor = project([CX, 0, CZ]);
    var horizonY = hor ? hor.y : H * 0.6;
    // 地面底色（保证房子底下没有天空缝）
    var dayK = pal.sun > 0.2 ? 1 : 0.55;
    var gg = ctx.createLinearGradient(0, horizonY, 0, H);
    gg.addColorStop(0, 'rgba(' + Math.round(88 * dayK) + ',' + Math.round(120 * dayK) + ',' + Math.round(80 * dayK) + ',1)');
    gg.addColorStop(1, 'rgba(' + Math.round(44 * dayK) + ',' + Math.round(66 * dayK) + ',' + Math.round(46 * dayK) + ',1)');
    ctx.save();
    ctx.fillStyle = gg;
    ctx.fillRect(0, horizonY, W, H - horizonY);
    ctx.restore();

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, horizonY, W, H - horizonY);
    ctx.clip();
    // 大气光圈
    var at = ctx.createRadialGradient(c.x, c.y, rpx * 0.96, c.x, c.y, rpx * 1.16);
    at.addColorStop(0, 'rgba(150,210,255,.30)');
    at.addColorStop(1, 'rgba(150,210,255,0)');
    ctx.fillStyle = at;
    ctx.beginPath(); ctx.arc(c.x, c.y, rpx * 1.16, 0, Math.PI * 2); ctx.fill();

    // 本体：上亮下暗的草色
    var g = ctx.createRadialGradient(c.x - rpx * 0.3, c.y - rpx * 0.5, rpx * 0.1, c.x, c.y, rpx);
    var day = pal.sun > 0.2 ? 1 : 0.55;
    g.addColorStop(0, 'rgba(' + Math.round(96 * day) + ',' + Math.round(130 * day) + ',' + Math.round(84 * day) + ',1)');
    g.addColorStop(0.62, 'rgba(' + Math.round(64 * day) + ',' + Math.round(96 * day) + ',' + Math.round(60 * day) + ',1)');
    g.addColorStop(1, 'rgba(' + Math.round(30 * day) + ',' + Math.round(46 * day) + ',' + Math.round(36 * day) + ',1)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(c.x, c.y, rpx, 0, Math.PI * 2); ctx.fill();

    // 云影：几块半透明白斑（位置固定，跟着球走）
    ctx.save();
    ctx.beginPath(); ctx.arc(c.x, c.y, rpx, 0, Math.PI * 2); ctx.clip();
    var clouds = [[-0.35, -0.42, 0.36], [0.28, -0.18, 0.28], [0.05, 0.30, 0.34], [-0.52, 0.10, 0.22]];
    for (var ci = 0; ci < clouds.length; ci++) {
      var k = clouds[ci];
      var gx = c.x + k[0] * rpx, gy = c.y + k[1] * rpx, gr = k[2] * rpx;
      var cg = ctx.createRadialGradient(gx, gy, 0, gx, gy, gr);
      cg.addColorStop(0, 'rgba(255,255,255,.30)');
      cg.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = cg;
      ctx.beginPath(); ctx.ellipse(gx, gy, gr, gr * 0.55, k[0] * 1.6, 0, Math.PI * 2); ctx.fill();
    }

    // 晨昏线：朝太阳那侧亮，背面压暗
    var sx = (typeof SUN_X === 'number' ? SUN_X : W * 0.5);
    var dirx = (sx - c.x) > 0 ? 1 : -1;
    var lg = ctx.createLinearGradient(c.x - dirx * rpx, c.y, c.x + dirx * rpx, c.y);
    lg.addColorStop(0, 'rgba(0,0,0,.55)');
    lg.addColorStop(0.45, 'rgba(0,0,0,.10)');
    lg.addColorStop(1, 'rgba(255,250,225,.16)');
    ctx.fillStyle = lg;
    ctx.beginPath(); ctx.arc(c.x, c.y, rpx, 0, Math.PI * 2); ctx.fill();
    ctx.restore();

    // 远处另一颗小天体 + 一颗绕行的小月亮
    var sat = project([CX + R * 1.55, -R + 6, CZ - R * 0.9]);
    if (sat) {
      var sr = rpx * 0.10;
      var sg = ctx.createRadialGradient(sat.x - sr * 0.3, sat.y - sr * 0.3, sr * 0.1, sat.x, sat.y, sr);
      sg.addColorStop(0, '#9fb0c8'); sg.addColorStop(1, '#3c4658');
      ctx.fillStyle = sg;
      ctx.beginPath(); ctx.arc(sat.x, sat.y, sr, 0, Math.PI * 2); ctx.fill();
    }
    var moon = project([CX - R * 1.15, -R + 14, CZ + R * 0.75]);
    if (moon) {
      var mr = rpx * 0.055;
      ctx.fillStyle = '#d9e2f0';
      ctx.beginPath(); ctx.arc(moon.x, moon.y, mr, 0, Math.PI * 2); ctx.fill();
    }

    // 边缘一点冷光
    ctx.strokeStyle = 'rgba(180,220,255,.35)';
    ctx.lineWidth = Math.max(1.5, rpx * 0.012);
    ctx.beginPath(); ctx.arc(c.x, c.y, rpx * 0.995, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
  }

  // ⭐ 星星固定在"天上"（世界方位角/高度角），不是画在屏幕像素上
  var STARS = (function () {
    var out = [];
    for (var i = 0; i < 90; i++) {
      out.push({
        az: ((i * 7919) % 1000) / 1000 * Math.PI * 2,
        el: 0.05 + ((i * 104729) % 1000) / 1000 * 1.30,
        r: 0.6 + ((i * 37) % 10) / 10,
        blue: i % 7 === 0
      });
    }
    return out;
  })();

  /** 方位角+高度角 → 世界方向单位向量（az=0 朝 -z，az=+π/2 朝 +x） */
  function dirOf(az, el) {
    return [Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)];
  }

  function drawSky() {
    var p = skyPalette();
    var hy = horizonY();
    // 渐变从"天顶"铺到"地平线"：抬头低头时整个天跟着一起动，而不是死在屏幕上
    var skyH = Math.max(1, hy);
    if (skyH > 0) {
      var g = ctx.createLinearGradient(0, 0, 0, skyH);
      g.addColorStop(0, p.top);
      g.addColorStop(0.55, p.mid);
      g.addColorStop(1, p.low);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, Math.min(H, skyH));
    }

    // 星：按世界方向投影，转视角它们跟着转，走两步不会跟着平移
    if (p.star > 0.08) {
      ctx.save();
      ctx.globalAlpha = p.star;
      for (var i = 0; i < STARS.length; i++) {
        var s = STARS[i];
        var q = projectDir(dirOf(s.az, s.el));
        if (!q || q.x < -20 || q.x > W + 20 || q.y < -20 || q.y > H + 20) continue;
        ctx.fillStyle = s.blue ? '#cfe0ff' : '#ffffff';
        ctx.beginPath(); ctx.arc(q.x, q.y, s.r, 0, Math.PI * 2); ctx.fill();
      }
      ctx.restore();
    }

    // 太阳 / 月亮：也按世界方向，东边（+x）升、西边（-x）落
    var hh = nowHour();
    var t = (hh - 6) / 12;                    // 6 点 0 → 18 点 1
    var night = hh < 6 || hh > 18;
    var tt = night ? ((hh > 18 ? hh - 18 : hh + 6) / 12) : t;
    var prog = Math.max(0, Math.min(1, tt));
    var elev = Math.sin(Math.PI * prog);                 // 0..1，越高越顶点
    var sunDir = dirOf(1.35 - 2.70 * prog, 0.05 + 0.92 * elev);
    var sp = projectDir(sunDir);
    if (sp) {
      var rr = Math.min(W, H) * (night ? 0.028 : 0.038) * (0.85 + 0.25 * elev);
      ctx.save();
      var halo = ctx.createRadialGradient(sp.x, sp.y, 0, sp.x, sp.y, rr * 5);
      halo.addColorStop(0, night ? 'rgba(200,220,255,.55)' : 'rgba(255,244,200,.65)');
      halo.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = halo;
      ctx.beginPath(); ctx.arc(sp.x, sp.y, rr * 5, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = night ? '#e8eefc' : '#fff6cf';
      ctx.beginPath(); ctx.arc(sp.x, sp.y, rr, 0, Math.PI * 2); ctx.fill();
      if (night) {   // 月牙：拿天色盖掉一块
        ctx.fillStyle = p.top;
        ctx.beginPath(); ctx.arc(sp.x + rr * 0.55, sp.y - rr * 0.35, rr * 0.92, 0, Math.PI * 2); ctx.fill();
      }
      ctx.restore();
    }
  }

  // 哪几间屋有窗（面向哪面墙、墙的坐标）
  // 只有客厅一扇落地窗（父亲 2026-11-29：别的窗取消，落地窗只要框和碰撞，不填材质）
  var WINDOWS = [
    // 🧼 2026-12-12 父亲：「客厅窗户的白色网格去掉」
    //    网格其实是这块叠加层画的（外框 + 两根竖框 + 横档）；落地窗本身在 buildWalls 里
    //    已经是整片玻璃了，这里不再画分格（frame: false 只关框，地面光斑那些照旧）。
    { room: "客厅", axis: "z", at: 0.06, from: 8.60, to: 10.60, y0: 0.04, y1: 2.60, fixed: true, frame: false }
  ];

  /** 白天给屋里打一层日光：越正午越亮，晚上没有 */
  function applyDaylight() {
    var h = nowHour();
    var k = 0;
    if (h >= 8 && h <= 17) k = 0.30;
    else if (h > 6 && h < 8) k = 0.14;
    else if (h > 17 && h < 19) k = 0.11;
    if (k <= 0) return;
    // 有方向的日光：从画面上方（窗那侧）往下淡出，别整屏糊一层白
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    var g = ctx.createLinearGradient(W * 0.5, 0, W * 0.5, H);
    g.addColorStop(0, 'rgba(255,250,232,' + k + ')');
    g.addColorStop(0.55, 'rgba(255,248,228,' + (k * 0.5).toFixed(3) + ')');
    g.addColorStop(1, 'rgba(255,246,222,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }

  // 哪扇窗开着（默认全关：关着就是毛玻璃）
  var WIN_OPEN = (function () { try { return JSON.parse(localStorage.getItem('home_windows') || '{}'); } catch (e) { return {}; } })();
  function winKey(w) { return w.room + "@" + w.axis + "@" + w.at; }
  function winOpen(w) { return !!WIN_OPEN[winKey(w)]; }
  function saveWins() { try { localStorage.setItem("home_windows", JSON.stringify(WIN_OPEN)); } catch (e) {} }

  /** 最近的窗（1.6 米内） */
  function nearestWindow() {
    var best = null, bd = 1.6;
    for (var i = 0; i < WINDOWS.length; i++) {
      var w = WINDOWS[i];
      var mid = (w.from + w.to) / 2;
      var wx = w.axis === "z" ? mid : w.at;
      var wz = w.axis === "z" ? w.at : mid;
      var dd = Math.hypot(wx - P.x, wz - P.z);
      if (dd < bd) { bd = dd; best = w; }
    }
    return best;
  }

  /** 家具底下的阴影：让它不再像悬浮的色块 */
  function drawContactShadows(vis) {
    return;   // 2026-11-29 父亲：这层影子没必要，先关掉
    ctx.save();
    ctx.globalCompositeOperation = "multiply";
    for (var i = 0; i < FOOT.length; i++) {
      var f = FOOT[i];
      var pp = project([f[0], 0.012, f[1]]);
      if (!pp) continue;
      var rx = Math.max(4, pp.s * (f[2] * 0.72));
      var ry = Math.max(3, pp.s * (f[3] * 0.44));
      var g = ctx.createRadialGradient(pp.x, pp.y, 0, pp.x, pp.y, Math.max(rx, ry));
      g.addColorStop(0, "rgba(70,80,92,0.9)");
      g.addColorStop(1, "rgba(120,130,140,0)");
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.ellipse(pp.x, pp.y, rx, ry, 0, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }

  function drawWindows(vis) {
    var pal = skyPalette();
    var here = roomAt(P.x, P.z) || '';
    for (var i = 0; i < WINDOWS.length; i++) {
      var w = WINDOWS[i];
      if (vis && !vis[w.room]) continue;
      if (mode === "walk" && here && here !== w.room) continue;
      var a1 = w.axis === "z" ? [w.from, w.at] : [w.at, w.from];
      var a2 = w.axis === "z" ? [w.to, w.at] : [w.at, w.to];
      if (w.frame === false) continue;   // 不带框的落地窗：不画那圈白线
      var p1 = project([a1[0], w.y1, a1[1]]);
      var p2 = project([a2[0], w.y1, a2[1]]);
      var p3 = project([a2[0], w.y0, a2[1]]);
      var p4 = project([a1[0], w.y0, a1[1]]);
      if (!p1 || !p2 || !p3 || !p4) continue;

      ctx.save();
      // 外框：一圈粗线
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y); ctx.lineTo(p3.x, p3.y); ctx.lineTo(p4.x, p4.y);
      ctx.closePath();
      ctx.strokeStyle = "rgba(214,222,230,.92)";
      ctx.lineWidth = Math.max(3, p1.s * 0.016);
      ctx.stroke();

      // 两根竖框 + 一根横档（落地窗的分格）
      ctx.strokeStyle = "rgba(200,210,220,.8)";
      ctx.lineWidth = Math.max(2, p1.s * 0.010);
      [0.34, 0.67].forEach(function (k) {
        var xt = p1.x + (p2.x - p1.x) * k, yt = p1.y + (p2.y - p1.y) * k;
        var xb = p4.x + (p3.x - p4.x) * k, yb = p4.y + (p3.y - p4.y) * k;
        ctx.beginPath(); ctx.moveTo(xt, yt); ctx.lineTo(xb, yb); ctx.stroke();
      });
      var yl1 = p1.y + (p4.y - p1.y) * 0.72, yr1 = p2.y + (p3.y - p2.y) * 0.72;
      ctx.beginPath(); ctx.moveTo(p1.x, yl1); ctx.lineTo(p2.x, yr1); ctx.stroke();

      // 底部一条门槛
      ctx.strokeStyle = "rgba(150,160,170,.85)";
      ctx.lineWidth = Math.max(3, p1.s * 0.014);
      ctx.beginPath(); ctx.moveTo(p4.x, p4.y); ctx.lineTo(p3.x, p3.y); ctx.stroke();

      // 地面光斑（落地窗更明显一点）
      var f1 = project([w.from, 0.02, w.at + 2.0]);
      var f2 = project([w.to, 0.02, w.at + 2.0]);
      if (false && f1 && f2 && pal.sun > 0.2) {
        ctx.globalAlpha = 0.13 * pal.sun;
        ctx.fillStyle = "rgba(255,245,205,1)";
        ctx.beginPath();
        ctx.moveTo(p4.x, p4.y); ctx.lineTo(p3.x, p3.y);
        ctx.lineTo(f2.x, f2.y); ctx.lineTo(f1.x, f1.y);
        ctx.closePath(); ctx.fill();
        ctx.globalAlpha = 1;
      }
      ctx.restore();
    }
  }

  function drawInteractiveBits() {
    var now = (typeof performance !== "undefined" ? performance.now() : Date.now()) / 1000;
    var vis = visibleRooms();
    for (var i = 0; i < INTERACT.length; i++) {
      var it = INTERACT[i];
      if (!vis[it.room]) continue;
      var st = Number(USE[it.key] || 0);
      if (!st) continue;
      if (it.kind === 'stove') {
        // 灶眼上的火：两团小火苗（点火才画）
        var burners = [[-0.18, 0], [0.18, 0]];
        for (var bi = 0; bi < burners.length; bi++) {
          var bx = it.x + burners[bi][0];
          var bz = it.z + burners[bi][1];
          var base = project([bx, 0.90, bz]);
          var tip = project([bx, 1.06 + 0.02 * Math.sin(Date.now() / 120 + bi), bz]);
          if (!base || !tip) continue;
          var g2 = ctx.createLinearGradient(base.x, base.y, tip.x, tip.y);
          g2.addColorStop(0, 'rgba(90,170,255,.85)');
          g2.addColorStop(0.45, 'rgba(255,170,70,.9)');
          g2.addColorStop(1, 'rgba(255,240,180,.15)');
          ctx.fillStyle = g2;
          ctx.beginPath();
          ctx.moveTo(base.x - base.s * 0.05, base.y);
          ctx.quadraticCurveTo(base.x, tip.y, base.x + base.s * 0.05, base.y);
          ctx.closePath();
          ctx.fill();
        }
        // 🍲 水开了：灶上坐一口锅，锅盖边冒气（点火八秒之后；父亲 2026-11-28 要的"锅里冒气"）
        var burnAt = Number(USE[it.key + ':at'] || 0);
        if (burnAt && Date.now() - burnAt > 8000) {
          var pb = project([it.x + 0.18, 0.86, it.z]);
          var pt = project([it.x + 0.18, 0.99, it.z]);
          if (pb && pt) {
            var pw = Math.max(6, pb.s * 0.14);
            // 锅身：下沿一个椭圆 + 一段筒身 + 锅盖
            ctx.fillStyle = '#3d464e';
            ctx.beginPath(); ctx.ellipse(pb.x, pb.y, pw, pw * 0.26, 0, 0, Math.PI * 2); ctx.fill();
            ctx.fillRect(pt.x - pw, pt.y, pw * 2, Math.max(2, pb.y - pt.y));
            ctx.fillStyle = '#4b5760';
            ctx.beginPath(); ctx.ellipse(pt.x, pt.y, pw, pw * 0.24, 0, 0, Math.PI * 2); ctx.fill();
            ctx.strokeStyle = 'rgba(150,170,185,.5)';
            ctx.lineWidth = Math.max(1, pw * 0.06);
            ctx.beginPath(); ctx.ellipse(pt.x, pt.y, pw, pw * 0.24, 0, 0, Math.PI * 2); ctx.stroke();
            // 锅盖上那个小把手
            ctx.fillStyle = '#2c343b';
            ctx.fillRect(pt.x - pw * 0.10, pt.y - pw * 0.20, pw * 0.20, Math.max(2, pw * 0.10));
            // 气：从锅盖边上散出去，越往上越淡
            for (var si = 0; si < 4; si++) {
              var ph = Date.now() / 700 + si * 1.9;
              var s0 = project([it.x + Math.sin(ph) * 0.045, 1.04, it.z]);
              var s1 = project([it.x + Math.sin(ph + 1.2) * 0.10, 1.52, it.z]);
              if (!s0 || !s1) continue;
              var g4 = ctx.createLinearGradient(0, s0.y, 0, s1.y);
              g4.addColorStop(0, 'rgba(222,234,244,.26)');
              g4.addColorStop(0.55, 'rgba(222,234,244,.12)');
              g4.addColorStop(1, 'rgba(222,234,244,0)');
              ctx.strokeStyle = g4;
              ctx.lineWidth = Math.max(1.2, s0.s * 0.011);
              ctx.beginPath();
              ctx.moveTo(s0.x, s0.y);
              ctx.bezierCurveTo(
                s0.x + Math.sin(ph) * s0.s * 0.02, s0.y - (s0.y - s1.y) * 0.45,
                s1.x - Math.sin(ph + 0.8) * s0.s * 0.02, s1.y + (s0.y - s1.y) * 0.25,
                s1.x, s1.y);
              ctx.stroke();
            }
          }
        }
      } else if (it.kind === 'fridge') {
        // 🧊 2026-12-12：冰箱门虚掩以后，里面是真的 3D 东西了。
        //    这段原来会盖一块不透明的白板 + 画两排假瓶子，正好把新摆的菜挡住 —— 改成一圈暖光，表示"里面亮着"。
        var f0 = project([it.x - 0.28, 0.10, it.z + 0.33]);
        var f1 = project([it.x + 0.28, 1.62, it.z + 0.33]);
        if (f0 && f1) {
          var gw = Math.abs(f1.x - f0.x), gh = Math.abs(f1.y - f0.y);
          var gcx = (f0.x + f1.x) / 2, gcy = (f0.y + f1.y) / 2;
          var grd = ctx.createRadialGradient(gcx, gcy, 1, gcx, gcy, Math.max(gw, gh) * 0.62);
          grd.addColorStop(0, 'rgba(255,246,214,.24)');
          grd.addColorStop(1, 'rgba(255,246,214,0)');
          ctx.fillStyle = grd;
          ctx.fillRect(Math.min(f0.x, f1.x) - 8, Math.min(f0.y, f1.y) - 8, gw + 16, gh + 16);
        }
      } else if (it.kind === 'shelf') {
        // 书架：抽一本书出来（外面那本歪一点，看得出是被抽出来的）
        var bk = project([it.x, 1.15, it.z + 0.28]);
        var bk2 = project([it.x, 1.30, it.z + 0.28]);
        if (!bk || !bk2) continue;
        ctx.fillStyle = '#c8935a';
        ctx.save();
        ctx.translate(bk.x, bk.y);
        ctx.rotate(0.18);
        ctx.fillRect(-bk.s * 0.03, -bk.s * 0.16, bk.s * 0.06, bk.s * 0.16);
        ctx.restore();
      } else if (it.kind === 'can') {
        // 壶举起来了：水从壶嘴落到树根，树跟着长一点
        var spout = project([it.x, 0.30, it.z - 0.08]);
        // 女儿：原来水全落在地上 → 找最近的一盆花，浇到盆里
        var POTS = [[10.75, 4.70], [10.75, 7.80], [10.40, 6.00]];
        var tgt2 = POTS[0], bd2 = 1e9;
        for (var pi = 0; pi < POTS.length; pi++) {
          var dd2 = Math.hypot(POTS[pi][0] - it.x, POTS[pi][1] - it.z);
          if (dd2 < bd2) { bd2 = dd2; tgt2 = POTS[pi]; }
        }
        var root = project([tgt2[0], 0.06, tgt2[1]]);
        if (spout && root) {
          var g3 = ctx.createLinearGradient(spout.x, spout.y, root.x, root.y);
          g3.addColorStop(0, 'rgba(170,220,250,.95)');
          g3.addColorStop(1, 'rgba(140,200,240,.25)');
          ctx.strokeStyle = g3;
          ctx.lineWidth = Math.max(2, spout.s * 0.02);
          ctx.beginPath();
          ctx.moveTo(spout.x, spout.y);
          ctx.quadraticCurveTo((spout.x + root.x) / 2, (spout.y + root.y) / 2 - 20, root.x, root.y);
          ctx.stroke();

        }
      } else if (it.kind === 'cab' && it.key === 'c4') {
        // 鞋柜开门：亮一块内腔 + 三排鞋
        var ic = project([it.x, 0.55, it.z + 0.19]);
        var ic2 = project([it.x + 0.46, 1.02, it.z + 0.19]);
        if (ic && ic2) {
          ctx.fillStyle = 'rgba(228,220,205,.92)';
          ctx.fillRect(Math.min(ic.x, ic2.x), Math.min(ic.y, ic2.y), Math.abs(ic2.x - ic.x), Math.abs(ic2.y - ic.y));
          for (var row = 0; row < 3; row++) {
            var ry = 0.66 + row * 0.16;
            for (var k2 = -1; k2 <= 1; k2++) {
              var sp2 = project([it.x + k2 * 0.30, ry, it.z + 0.20]);
              if (!sp2) continue;
              ctx.fillStyle = ['#3b4756', '#6b5a48', '#8a8f96'][row];
              ctx.fillRect(sp2.x - sp2.s * 0.05, sp2.y - sp2.s * 0.03, sp2.s * 0.10, sp2.s * 0.03);
              ctx.fillRect(sp2.x - sp2.s * 0.05, sp2.y - sp2.s * 0.06, sp2.s * 0.04, sp2.s * 0.04);
            }
          }
        }
      } else if (it.kind === 'cab') {
        // 🗄 2026-12-20 父亲：「所有柜子都要能交互，能装对应的东西」
        //   以前除了鞋柜，别的柜子打开只是一个黑洞。现在每个柜子有自己的柜格 + 对应的东西。
        var CAB = {
          n1: { w: 0.45, d: 0.42, h: 0.50, kind: 'bed' },
          n2: { w: 0.45, d: 0.42, h: 0.50, kind: 'bed' },
          n3: { w: 0.45, d: 0.42, h: 0.50, kind: 'bed2' },
          c1: { w: 0.60, d: 0.45, h: 0.55, kind: 'linen' },
          c2: { w: 0.65, d: 0.45, h: 0.78, kind: 'file' },
          c3: { w: 0.50, d: 0.55, h: 1.10, kind: 'drink' },
          kc1: { w: 0.85, d: 0.44, h: 0.86, kind: 'dish' }
        };
        var ci = CAB[it.key];
        if (!ci) {
          var c = project([it.x, 0.85, it.z + 0.02]);
          var c2 = project([it.x + 0.42, 1.35, it.z + 0.42]);
          if (!c || !c2) continue;
          ctx.globalAlpha = 0.85;
          ctx.fillStyle = 'rgba(24,28,34,.85)';
          ctx.beginPath();
          ctx.ellipse(c.x, c.y, Math.abs(c2.x - c.x) * 0.9, Math.abs(c.y - c2.y) * 0.8, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.globalAlpha = 1;
          continue;
        }
        var cy0 = 0.10, cy1 = ci.h - 0.06, czf = it.z + ci.d / 2;
        var q0 = project([it.x - ci.w / 2, cy0, czf]);
        var q1 = project([it.x + ci.w / 2, cy0, czf]);
        var q2 = project([it.x + ci.w / 2, cy1, czf]);
        var q3 = project([it.x - ci.w / 2, cy1, czf]);
        if (!q0 || !q1 || !q2 || !q3) continue;
        window.__cabDrawn = (window.__cabDrawn || 0) + 1; window.__cabLast = it.key;   // 🧪 验收计数
        // 柜格里的一点透视：u 左→右，v 下→上
        var B = function (u, v) {
          var bx = q0.x + (q1.x - q0.x) * u, tx = q3.x + (q2.x - q3.x) * u;
          var by = q0.y + (q1.y - q0.y) * u, ty = q3.y + (q2.y - q3.y) * u;
          return { x: bx + (tx - bx) * v, y: by + (ty - by) * v };
        };
        var itm = function (u, v, uw, vh, col, round) {
          var a = B(Math.max(0, u - uw / 2), Math.max(0, v - vh / 2));
          var b = B(Math.min(1, u + uw / 2), Math.min(1, v + vh / 2));
          var x0 = Math.min(a.x, b.x), y0 = Math.min(a.y, b.y);
          var ww = Math.max(1.5, Math.abs(b.x - a.x)), hh = Math.max(1.5, Math.abs(b.y - a.y));
          ctx.fillStyle = col;
          if (round) { ctx.beginPath(); ctx.ellipse(x0 + ww / 2, y0 + hh / 2, ww / 2, hh / 2, 0, 0, Math.PI * 2); ctx.fill(); }
          else ctx.fillRect(x0, y0, ww, hh);
        };
        // 内腔：比柜门暗一点，能看到隔板
        ctx.fillStyle = ci.kind === 'dish' ? 'rgba(240,235,224,.95)' : 'rgba(214,207,193,.94)';
        ctx.beginPath();
        ctx.moveTo(q0.x, q0.y); ctx.lineTo(q1.x, q1.y); ctx.lineTo(q2.x, q2.y); ctx.lineTo(q3.x, q3.y);
        ctx.closePath(); ctx.fill();
        ctx.strokeStyle = 'rgba(90,74,54,.45)'; ctx.lineWidth = 1;
        for (var sh = 1; sh <= 2; sh++) {
          var sl = B(0, sh / 3), sr = B(1, sh / 3);
          ctx.beginPath(); ctx.moveTo(sl.x, sl.y); ctx.lineTo(sr.x, sr.y); ctx.stroke();
        }
        var hasList = (typeof STORAGE !== 'undefined' && STORAGE && Array.isArray(STORAGE[it.key]));
        if (hasList) {
          // 📦 按柜子里的清单画：拿掉一件就少一件
          var arr = STORAGE[it.key];
          var LK = {
            '手机': ['r', '#20262d', 0.17, 0.34], '眼镜': ['o', '#c9c2b0', 0.24, 0.12], '书': ['r', '#8a5c4a', 0.30, 0.16],
            '母亲的日记': ['r', '#7a5c8e', 0.36, 0.22],
            '耳机盒': ['o', '#f2f4f6', 0.20, 0.22], '发圈': ['o', '#ff9ec4', 0.14, 0.14],
            '被子': ['r', '#7d8a6f', 0.34, 0.20], '换洗衣物': ['r', '#8a6f7c', 0.30, 0.20], '毛巾': ['r', '#c9bfa8', 0.32, 0.14],
            '文件夹': ['r', '#4b6f92', 0.14, 0.42], '纸堆': ['r', '#f2efe8', 0.32, 0.12],
            '饮料瓶': ['b', '#2f6b4f', 0.16, 0.40], '杯子': ['o', '#e6e1d4', 0.20, 0.20], '零食': ['r', '#c8964b', 0.26, 0.16],
            '米缸': ['r', '#8a6a4a', 0.30, 0.26], '盘子': ['o', '#f7f4ec', 0.28, 0.10], '碗': ['o', '#f2ede1', 0.20, 0.14],
            '鞋子': ['r', '#3b4756', 0.28, 0.12]
          };
          var colsN = arr.length <= 2 ? Math.max(1, arr.length) : (arr.length <= 4 ? 2 : 3);
          var rowsN = Math.max(1, Math.ceil(arr.length / colsN));
          for (var ai = 0; ai < arr.length; ai++) {
            var nm = arr[ai];
            var lk = LK[nm] || ['r', '#8a8f96', 0.22, 0.18];
            var au = ((ai % colsN) + 0.5) / colsN;
            var av = 0.80 - Math.floor(ai / colsN) * (0.55 / rowsN);
            if (lk[0] === 'o') itm(au, av, lk[2], lk[3], lk[1], true);
            else if (lk[0] === 'b') {
              itm(au, av - 0.02, lk[2], lk[3] * 0.80, lk[1], false);
              itm(au, av + lk[3] * 0.42, lk[2] * 0.4, 0.06, '#c9d3d8', false);
            } else itm(au, av, lk[2], lk[3], lk[1], false);
          }
        } else if (ci.kind === 'bed') {
          // 床头柜：手机、眼镜、一本书
          itm(0.32, 0.64, 0.22, 0.42, '#20262d'); // 手机
          itm(0.32, 0.66, 0.18, 0.30, '#3d5468', false);
          itm(0.68, 0.70, 0.14, 0.14, '#c9c2b0', true); // 镜片
          itm(0.84, 0.70, 0.14, 0.14, '#c9c2b0', true);
          itm(0.50, 0.34, 0.42, 0.16, '#8a5c4a');     // 书
        } else if (ci.kind === 'bed2') {
          // 小卧床头柜：耳机充电盒、手机、发圈
          itm(0.32, 0.62, 0.24, 0.30, '#f2f4f6', true);
          itm(0.32, 0.62, 0.10, 0.12, '#d9e6ee', true);
          itm(0.68, 0.60, 0.22, 0.42, '#242b33');
          itm(0.72, 0.64, 0.12, 0.26, '#4b6478');
          itm(0.50, 0.30, 0.16, 0.14, '#ff9ec4', true); // 发圈
        } else if (ci.kind === 'linen') {
          // 矮柜：叠好的被子/换洗衣服
          var la = ['#8a6f7c', '#6f7c8a', '#a5967a', '#7d8a6f'];
          for (var li = 0; li < 3; li++) {
            itm(0.22 + li * 0.28, 0.30, 0.24, 0.16, la[li]);
            itm(0.22 + li * 0.28, 0.55, 0.24, 0.16, la[(li + 1) % 4]);
          }
          itm(0.50, 0.82, 0.44, 0.14, '#c9bfa8'); // 毛巾
        } else if (ci.kind === 'file') {
          // 文件柜：一排文件夹 + 纸堆
          var fa = ['#4b6f92', '#8a6f4b', '#5c7f6a', '#7a5c7c', '#92785c'];
          for (var fi = 0; fi < 5; fi++) itm(0.18 + fi * 0.16, 0.46, 0.11, 0.62, fa[fi]);
          itm(0.50, 0.58, 0.40, 0.10, '#f2efe8'); // 纸
          itm(0.50, 0.24, 0.34, 0.16, '#e6dfd0');
        } else if (ci.kind === 'drink') {
          // 边柜：饮料瓶、杯子、零食
          itm(0.25, 0.44, 0.18, 0.48, '#2f6b4f');
          itm(0.25, 0.66, 0.10, 0.10, '#c9d3d8');
          itm(0.46, 0.42, 0.16, 0.42, '#8a4b4b');
          itm(0.46, 0.62, 0.09, 0.09, '#d8d8d8');
          itm(0.70, 0.74, 0.20, 0.16, '#e6e1d4'); // 杯子
          itm(0.70, 0.74, 0.12, 0.10, '#8a6f4b');
          itm(0.25, 0.14, 0.30, 0.14, '#c8964b'); // 零食
          itm(0.68, 0.18, 0.30, 0.18, '#8a5c4a');
        } else if (ci.kind === 'dish') {
          // 厨房橱柜：盘子、碗、杯子
          for (var pi = 0; pi < 4; pi++) itm(0.24, 0.36 + pi * 0.035, 0.30, 0.06, pi % 2 ? '#efe9db' : '#f7f4ec', true);
          for (var bi2 = 0; bi2 < 3; bi2++) itm(0.66, 0.36 + bi2 * 0.05, 0.18, 0.10, '#f2ede1', true);
          itm(0.30, 0.72, 0.22, 0.14, '#8a6a4a', true); // 米缸
          itm(0.70, 0.80, 0.24, 0.18, '#e8e2d4', true);
        }
        ctx.globalAlpha = 1;
      } else if (it.kind === 'tap') {
        // 水柱：从出水口落到盆里（渐变 + 上细下粗 + 落点飞溅 + 盆里水纹）
        var offZ = it.key === "t2" ? -0.12 : 0.06;
        var top = project([it.x, 1.03, it.z + offZ]);
        var bot = project([it.x, it.key === 't2' ? 0.85 : 0.87, it.z + offZ]);
        if (top && bot) {
          var gs = ctx.createLinearGradient(top.x, top.y, bot.x, bot.y);
          gs.addColorStop(0, 'rgba(214,240,255,.95)');
          gs.addColorStop(0.35, 'rgba(150,215,245,.75)');
          gs.addColorStop(1, 'rgba(190,235,255,.45)');
          ctx.strokeStyle = gs;
          ctx.lineCap = 'round';
          ctx.lineWidth = Math.max(1.6, top.s * 0.022);
          ctx.beginPath();
          ctx.moveTo(top.x, top.y);
          ctx.lineTo(bot.x, bot.y);
          ctx.stroke();
          // 落点：一圈水花 + 溅起的小点
          ctx.fillStyle = 'rgba(200,235,255,.55)';
          ctx.beginPath();
          ctx.ellipse(bot.x, bot.y, bot.s * 0.075, bot.s * 0.026, 0, 0, Math.PI * 2);
          ctx.fill();
          for (var sp = 0; sp < 3; sp++) {
            var ph = (now * 1.7 + sp * 0.33) % 1;
            var sxp = bot.x + (sp - 1) * bot.s * 0.05 * (0.4 + ph);
            var syp = bot.y - ph * bot.s * 0.11;
            ctx.fillStyle = 'rgba(220,245,255,' + (0.7 * (1 - ph)).toFixed(2) + ')';
            ctx.beginPath();
            ctx.arc(sxp, syp, Math.max(0.8, bot.s * 0.006), 0, Math.PI * 2);
            ctx.fill();
          }
          // 盆里一圈圈水纹
          for (var rp = 0; rp < 2; rp++) {
            var t2 = (now * 0.8 + rp * 0.5) % 1;
            ctx.strokeStyle = 'rgba(190,230,250,' + (0.45 * (1 - t2)).toFixed(2) + ')';
            ctx.lineWidth = Math.max(1, bot.s * 0.004);
            ctx.beginPath();
            ctx.ellipse(bot.x, bot.y, bot.s * (0.05 + t2 * 0.09), bot.s * (0.018 + t2 * 0.03), 0, 0, Math.PI * 2);
            ctx.stroke();
          }
        }
      } else if (it.kind === 'tub') {
        var lvl = Math.min(1, st);
        var bob = Math.sin(now * 1.6) * 0.012;
        var wy = 0.12 + 0.42 * lvl + bob;
        var w1 = project([it.x - 0.55, wy, it.z - 0.30]);
        var w2 = project([it.x + 0.55, wy, it.z - 0.30]);
        var w3 = project([it.x + 0.55, wy, it.z + 0.30]);
        var w4 = project([it.x - 0.55, wy, it.z + 0.30]);
        if (w1 && w2 && w3 && w4) {
          var gw = ctx.createLinearGradient(w1.x, w1.y, w4.x, w4.y);
          gw.addColorStop(0, 'rgba(170,225,245,.78)');
          gw.addColorStop(1, 'rgba(110,185,220,.62)');
          ctx.fillStyle = gw;
          ctx.beginPath();
          ctx.moveTo(w1.x, w1.y); ctx.lineTo(w2.x, w2.y);
          ctx.lineTo(w3.x, w3.y); ctx.lineTo(w4.x, w4.y);
          ctx.closePath(); ctx.fill();
          // 水面波纹（三条横线随水位一起动）
          for (var wl = 1; wl <= 3; wl++) {
            var tq = wl / 4;
            var ya = w1.y + (w4.y - w1.y) * tq;
            var yb = w2.y + (w3.y - w2.y) * tq;
            var xa = w1.x + (w4.x - w1.x) * tq;
            var xb = w2.x + (w3.x - w2.x) * tq;
            ctx.strokeStyle = 'rgba(235,250,255,' + (0.30 - wl * 0.06).toFixed(2) + ')';
            ctx.lineWidth = Math.max(1, w1.s * 0.004);
            ctx.beginPath();
            ctx.moveTo(xa, ya + Math.sin(now * 2 + wl) * 2);
            ctx.lineTo(xb, yb + Math.sin(now * 2 + wl + 1) * 2);
            ctx.stroke();
          }
          // 还在放水：龙头往下灌一股
          var tgt = USE[it.key + ':target'];
          if (tgt === 1 && lvl < 0.99) {
            var ftop = project([it.x + 0.62, 1.05, it.z]);
            var fbot = project([it.x + 0.62, wy, it.z]);
            if (ftop && fbot) {
              var gf = ctx.createLinearGradient(ftop.x, ftop.y, fbot.x, fbot.y);
              gf.addColorStop(0, 'rgba(215,242,255,.9)');
              gf.addColorStop(1, 'rgba(160,215,245,.35)');
              ctx.strokeStyle = gf;
              ctx.lineWidth = Math.max(1.6, ftop.s * 0.02);
              ctx.beginPath(); ctx.moveTo(ftop.x, ftop.y); ctx.lineTo(fbot.x, fbot.y); ctx.stroke();
            }
          }
        }
      }
    }

    // 浇过水：植物根上一圈水痕
    if (USE.__wateredAt && Date.now() - USE.__wateredAt < 60000) {
      var pts = [[6.60, 3.05], [10.85, 3.70], [7.45, 0.55], [10.85, 4.70], [10.85, 7.80]];
      for (var k = 0; k < pts.length; k++) {
        var pp = project([pts[k][0], 0.02, pts[k][1]]);
        if (!pp) continue;
        ctx.fillStyle = 'rgba(90,150,190,.35)';
        ctx.beginPath();
        ctx.ellipse(pp.x, pp.y, Math.max(6, pp.s * 0.22), Math.max(3, pp.s * 0.09), 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // ---------------- 相机 ----------------
  var mode = 'doll';
  var yaw = 2.52, pitch = 0.66, dist = 13.5;
  var fov = 1.02;
  var P = { x: 1.9, z: 4.3 };   // 默认在走廊，refresh 拿到存档后会挪到实际那间
  // 🧪 调试钩子（2026-12-20）：__homeView(x,z,角度) 直接传人过去看柜子
  window.__homeView = function (x, z, yawDeg, pitchDeg) {
    mode = 'walk'; P.x = x; P.z = z;
    walkYaw = (Number(yawDeg) || 0) * Math.PI / 180; walkPitch = (Number(pitchDeg) || 0) * Math.PI / 180;
    try { document.getElementById('mWalk').classList.add('on'); document.getElementById('mDoll').classList.remove('on'); } catch (e) {}
  };
  // 🧪 调试钩子（2026-12-21 父亲：「光标位置还没修」）：看看三个人的光标到底落在哪
  window.__homePeople = function () {
    var out = {};
    ['ming', 'xiao', 'dad'].forEach(function (w) {
      var p = personPos(w);
      var s = WALK[w] || {};
      out[w] = {
        x: +Number(p[0]).toFixed(2), z: +Number(p[1]).toFixed(2), place: p[2],
        room: roomAt(p[0], p[1]) || '', status: STATUS && STATUS[w] && STATUS[w].place,
        walk: { to: s.to || '', node: s.node || 0, n: s.path ? s.path.length : -1, hold: !!s.hold, block: s.block || 0, path: (s.path || []).map(function (q) { return [Number(q[0].toFixed(2)), Number(q[1].toFixed(2))]; }) },
      };
    });
    return out;
  };
  window.__homeCanStand = function (x, z) { return canStand(x, z); };   // 🧪 验收：主卧床两侧的过道到底通不通
  var walkYaw = Math.PI * 0.5, walkPitch = 0;
  var CX = 5.6, CZ = 4.1;
  var W = 0, H = 0, DPR = 1, flipH = false;

  function resize() {
    DPR = Math.min(2, window.devicePixelRatio || 1);
    W = window.innerWidth; H = window.innerHeight;
    cv.width = Math.floor(W * DPR); cv.height = Math.floor(H * DPR);
    cv.style.width = W + 'px'; cv.style.height = H + 'px';
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  }
  window.addEventListener('resize', resize);

  var CAM = null;
  function camera() {
    var eye, fwd;
    if (mode === 'walk') {
      eye = [P.x, sitting ? sitting.y : eyeNow(), P.z];
      fwd = [Math.sin(walkYaw) * Math.cos(walkPitch), Math.sin(walkPitch), Math.cos(walkYaw) * Math.cos(walkPitch)];
    } else {
      var cp = Math.cos(pitch);
      eye = [CX + Math.sin(yaw) * dist * cp, Math.sin(pitch) * dist + 0.6, CZ + Math.cos(yaw) * dist * cp];
      var tgt = [CX, 0.35, CZ];
      fwd = [tgt[0] - eye[0], tgt[1] - eye[1], tgt[2] - eye[2]];
    }
    var fl = Math.hypot(fwd[0], fwd[1], fwd[2]) || 1;
    fwd = [fwd[0] / fl, fwd[1] / fl, fwd[2] / fl];
    var right = [fwd[2], 0, -fwd[0]];
    var rl = Math.hypot(right[0], right[2]) || 1;
    right = [right[0] / rl, 0, right[2] / rl];
    var upv = [
      right[1] * fwd[2] - right[2] * fwd[1],
      right[2] * fwd[0] - right[0] * fwd[2],
      right[0] * fwd[1] - right[1] * fwd[0]
    ];
    upv = [-upv[0], -upv[1], -upv[2]];
    return { eye: eye, fwd: fwd, right: right, up: upv };
  }

  function project(p) {
    if (!CAM) CAM = camera();
    var d = [p[0] - CAM.eye[0], p[1] - CAM.eye[1], p[2] - CAM.eye[2]];
    var z = d[0] * CAM.fwd[0] + d[1] * CAM.fwd[1] + d[2] * CAM.fwd[2];
    if (z < 0.06) return null;
    var x = d[0] * CAM.right[0] + d[1] * CAM.right[1] + d[2] * CAM.right[2];
    var y = d[0] * CAM.up[0] + d[1] * CAM.up[1] + d[2] * CAM.up[2];
    var f = (H * 0.5) / Math.tan(fov / 2);
    return { x: W / 2 + (flipH ? -1 : 1) * (f * x) / z, y: H / 2 - (f * y) / z, d: z, s: f / z };
  }

  // 🐟 2026-12-07：把"世界方向"投到屏幕上（太阳、星星用）。方向只看朝向，不看人在哪，
  //    所以走两步天不会跟着平移，只有转视角才动 —— 这就是"天在很远的地方"该有的样子。
  function projectDir(dir) {
    if (!CAM) CAM = camera();
    var z = dir[0] * CAM.fwd[0] + dir[1] * CAM.fwd[1] + dir[2] * CAM.fwd[2];
    if (z < 0.02) return null;
    var x = dir[0] * CAM.right[0] + dir[1] * CAM.right[1] + dir[2] * CAM.right[2];
    var y = dir[0] * CAM.up[0] + dir[1] * CAM.up[1] + dir[2] * CAM.up[2];
    var f = (H * 0.5) / Math.tan(fov / 2);
    return { x: W / 2 + (flipH ? -1 : 1) * (f * x) / z, y: H / 2 - (f * y) / z, d: z };
  }

  /** 地平线在屏幕上的 y（天空和地面都拿它对齐，抬头低头一起动，不会错位） */
  function horizonY() {
    if (!CAM) CAM = camera();
    var fx = CAM.fwd[0], fz = CAM.fwd[2];
    var l = Math.hypot(fx, fz);
    if (l < 0.02) return CAM.fwd[1] > 0 ? H * 3 : -H * 3;   // 正对天顶/正对脚下
    var q = projectDir([fx / l, 0, fz / l]);
    return q ? q.y : H * 0.5;
  }

  // 相机空间坐标
  function camOf(p) {
    if (!CAM) CAM = camera();
    var d = [p[0] - CAM.eye[0], p[1] - CAM.eye[1], p[2] - CAM.eye[2]];
    return [
      d[0] * CAM.right[0] + d[1] * CAM.right[1] + d[2] * CAM.right[2],
      d[0] * CAM.up[0] + d[1] * CAM.up[1] + d[2] * CAM.up[2],
      d[0] * CAM.fwd[0] + d[1] * CAM.fwd[1] + d[2] * CAM.fwd[2]
    ];
  }

  function screenOf(c) {
    var f = (H * 0.5) / Math.tan(fov / 2);
    return { x: W / 2 + (flipH ? -1 : 1) * (f * c[0]) / c[2], y: H / 2 - (f * c[1]) / c[2], d: c[2], s: f / c[2] };
  }

  // 近平面裁剪：贴墙站着时不能整面丢掉（父亲 2026-11-22：会透视）
  function clipNear(poly, zmin) {
    var out = [];
    for (var i = 0; i < poly.length; i++) {
      var a = poly[i], b = poly[(i + 1) % poly.length];
      var ain = a[2] >= zmin, bin = b[2] >= zmin;
      if (ain) out.push(a);
      if (ain !== bin) {
        var t = (zmin - a[2]) / (b[2] - a[2]);
        out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, zmin]);
      }
    }
    return out;
  }

  function screenToGround(px, py) {
    if (!CAM) CAM = camera();
    var f = (H * 0.5) / Math.tan(fov / 2);
    var sx = (flipH ? -1 : 1) * (px - W / 2) / f;
    var sy = -(py - H / 2) / f;
    var d = [
      CAM.fwd[0] + CAM.right[0] * sx + CAM.up[0] * sy,
      CAM.fwd[1] + CAM.right[1] * sx + CAM.up[1] * sy,
      CAM.fwd[2] + CAM.right[2] * sx + CAM.up[2] * sy
    ];
    if (Math.abs(d[1]) < 1e-5) return null;
    var t = -CAM.eye[1] / d[1];
    if (t <= 0.2) return null;
    return [CAM.eye[0] + d[0] * t, CAM.eye[2] + d[2] * t];
  }

  function faceColor(base, shade, label) {
    var c = base.replace('#', '');
    var hasA = c.length >= 8;
    var r = parseInt(c.slice(0, 2), 16), g = parseInt(c.slice(2, 4), 16), b = parseInt(c.slice(4, 6), 16);
    var k = Math.max(0.35, Math.min(1.35, shade)) * lampFactor(label || '走廊');
    // 夜灯偏暖，关灯偏冷
    var st = LAMPS[label || '走廊'];
    var wr = st === 'night' ? 1.06 : 1.0, wb = st === 'night' ? 0.92 : (st === 'off' ? 1.05 : 1.0);
    var rr = Math.round(Math.min(255, r * k * wr)), gg = Math.round(Math.min(255, g * k)), bb = Math.round(Math.min(255, b * k * wb));
    // 🪟 落地窗：带 alpha 的画成半透明
    if (hasA) return 'rgba(' + rr + ',' + gg + ',' + bb + ',' + (parseInt(c.slice(6, 8), 16) / 255).toFixed(3) + ')';
    return 'rgb(' + rr + ',' + gg + ',' + bb + ')';
  }

  // ---------------- 当前房间（走进屋只画这间，避免穿墙、也好找门） ----------------
  function roomAt(x, z) {
    for (var i = 0; i < ROOMS.length; i++) {
      var r = ROOMS[i];
      if (x > r.x - 0.15 && x < r.x + r.w + 0.15 && z > r.z - 0.15 && z < r.z + r.d + 0.15) return r.name;
    }
    return null;
  }

  // 视线里要画哪些房间：当前这间 + 开着门能看见的那间
  // 🧱 2026-12-08 父亲：「有几堵墙能看见后面的东西」——病根就在这儿：
  //    原来只要两个房间矩形"贴边 ≤0.35 米"就一起画，不管中间有没有墙。
  //    于是站在客厅，隔壁主卧的家具也被画出来，再靠画家算法排序，就"透"过墙了。
  //    现在只放行"真的能看过去"的：中间开着门、或者本来就是敞口（gap）。
  function visibleRooms() {
    var set = {};
    var cur = roomAt(P.x, P.z);
    // 🏡 2026-12-12 父亲：「出了家门看不到庭院」
    //    院子里的树 / 树墙 / 路灯 / 凳子都没有 room label，而裁剪逻辑是
    //    「没有 label 就跳过」—— 它们全被筛掉了，只剩地面。
    //    站在屋外时加一个 __outside 标记，绘制那边看到它就整个跳过裁剪。
    if (!cur) {
      set.__outside = 1;
      for (var i0 = 0; i0 < ROOMS.length; i0++) set[ROOMS[i0].name] = 1;
      return set;
    }
    set[cur] = 1;

    // 开着（或本来就敞）的门，才把门那头的房间带进来
    DOORS.forEach(function (d) {
      if (d.gap !== 1 && d.open < 0.55) return;
      var mid = (d.from + d.to) / 2;
      var p1, p2;
      if (d.axis === 'z') { p1 = [mid, d.at - 0.35]; p2 = [mid, d.at + 0.35]; }
      else { p1 = [d.at - 0.35, mid]; p2 = [d.at + 0.35, mid]; }
      var a = roomAt(p1[0], p1[1]), b2 = roomAt(p2[0], p2[1]);
      if (a === cur || b2 === cur) { if (a) set[a] = 1; if (b2) set[b2] = 1; }
    });

    return set;
  }

  // ---------------- 碰撞 ----------------
  function inRect(x, z, r, pad) {
    pad = pad || 0;
    return x > r.x + pad && x < r.x + r.w - pad && z > r.z + pad && z < r.z + r.d - pad;
  }
  // 球面高度：站在屋外时脚下就是这颗小天体
  var PLANET_R = 24, PLANET_CX = 5.6, PLANET_CZ = 2.0;
  function planetY(x, z) {
    var dx = x - PLANET_CX, dz = z - PLANET_CZ;
    var k = PLANET_R * PLANET_R - dx * dx - dz * dz;
    return -PLANET_R + Math.sqrt(Math.max(0, k));
  }
  function onPlanet(x, z) {
    var dx = x - PLANET_CX, dz = z - PLANET_CZ;
    return (dx * dx + dz * dz) < (PLANET_R - 1.2) * (PLANET_R - 1.2);   // 别走到球背面去
  }

  function canStand(x, z) {
    var inside = false, i;
    // -0.02 = 稍微外扩，让两间房的边界连着，不然门洞那 20cm 穿不过去
    for (i = 0; i < ROOMS.length; i++) if (inRect(x, z, ROOMS[i], -0.02)) { inside = true; break; }
    if (!inside && inRect(x, z, PORCH, 0.05)) inside = true;
    if (!inside) {
      // 屋外：2026-12-07 起外面就是花园，走得出房子但走不出花园（原来是 ±120 米，能一路走进虚空）
      if (!inRect(x, z, GARDEN, 0)) return false;
      inside = true;
    }
    for (i = 0; i < WALLS.length; i++) {
      var w = WALLS[i];
      if (w.low) continue;                   // 阳台外墙：不挡人（房间判定本身就把人关在阳台里）
      if (w.axis === 'z') {
        if (x > w.s0 - 0.2 && x < w.s1 + 0.2 && Math.abs(z - w.at) < 0.2) return false;
      } else {
        if (z > w.s0 - 0.2 && z < w.s1 + 0.2 && Math.abs(x - w.at) < 0.2) return false;
      }
    }
    // 家具挡人（父亲 2026-11-22：早就想说穿模了）
    for (i = 0; i < FOOT.length; i++) {
      var f = FOOT[i];
      if (Math.abs(x - f[0]) < f[2] / 2 + BODY_R && Math.abs(z - f[1]) < f[3] / 2 + BODY_R) return false;
    }
    // 关着的门也挡人
    for (i = 0; i < DOORS.length; i++) {
      var d = DOORS[i];
      if (d.open > 0.55) continue;
      if (d.axis === 'z') {
        if (x > d.from - 0.05 && x < d.to + 0.05 && Math.abs(z - d.at) < 0.16) return false;
      } else {
        if (z > d.from - 0.05 && z < d.to + 0.05 && Math.abs(x - d.at) < 0.16) return false;
      }
    }
    return true;
  }

  /** 一扇门另一侧是哪间房（用来判断门板该不该画） */
  function otherRoomOf(d, cur) {
    var mid = (d.from + d.to) / 2;
    var p1, p2;
    if (d.axis === 'z') { p1 = [mid, d.at - 0.35]; p2 = [mid, d.at + 0.35]; }
    else { p1 = [d.at - 0.35, mid]; p2 = [d.at + 0.35, mid]; }
    var a = roomAt(p1[0], p1[1]), b = roomAt(p2[0], p2[1]);
    return a === cur ? b : a;
  }

  var LOCKS = {};   // 门名 → { locked, by }（从 /api/house 拿）

  function doorName(d) {
    if (!d) return '';
    return d.room === '走廊' ? '入户门' : (d.room + '门');
  }
  function doorLocked(d) {
    var v = LOCKS[doorName(d)];
    return !!(v && v.locked);
  }
  function lockHint() {
    var d = nearestDoor();
    if (!d) return '';
    var v = LOCKS[doorName(d)] || {};
    if (v.locked) return '锁着（' + (v.by || '别人') + '锁的）· 按 L 用主钥匙开 · 按 E 直接开';
    return '按 E 开/关门 · 按 L 上锁';
  }

  function nearestDoor() {
    var best = null, bd = 1.6;
    for (var i = 0; i < DOORS.length; i++) {
      var d = DOORS[i];
      var mid = (d.from + d.to) / 2;
      var dx = (d.axis === 'x' ? d.at : mid) - P.x;
      var dz = (d.axis === 'x' ? mid : d.at) - P.z;
      var dd = Math.hypot(dx, dz);
      if (dd < bd) { bd = dd; best = d; }
    }
    return best;
  }

  // ---------------- 人物 ----------------
  var SPOT = {
    主卧: [1.55, 2.60], 书房: [5.40, 2.30], 客厅: [9.60, 1.60],
    走廊: [4.20, 4.30], 小卧: [2.60, 6.30], 浴室: [4.40, 6.40],
    厨房: [7.30, 6.30], 阳台: [9.60, 6.20], 门口: [-0.4, 4.6],
    潮庭: [10.10, 12.30]                                   // 院子里那块（阳台往南走出去）
  };
  var PLACES = ['主卧', '小卧', '书房', '客厅', '走廊', '浴室', '厨房', '阳台', '门口', '潮庭'];
  // 🪑 2026-12-21：她们也可能在院子长椅上坐
  var PCO = { ming: '#ff9ec4', xiao: '#9ecbff', dad: '#ffd479' };
  var PNM = { ming: '母亲', xiao: '女儿', dad: '父亲' };
  var STATUS = null, DOTS = [], hoverRoom = null;

  // 老位置词 → 房间名（状态里偶尔还有 房里/桌前 这种）
  var PLACE_ALIAS = { 房里: '小卧', 屋里: '小卧', 床上: '小卧', 窗边: '阳台', 窗前: '阳台', 桌前: '书房', 门外: '门口' };

  // 在做这件事的时候，人应该待在哪件家具上（谁都能用，不分你我）
  var USE_SEAT = [
    { who: 'xiao', place: '小卧', re: /看\s*B\s*站|用电脑|电脑/, at: '小卧电脑椅' },
    { who: 'xiao', place: '小卧', re: /趴|躺|睡/, at: '小卧床' },
    { who: 'xiao', place: '主卧', re: /躺|睡|眯|整理被子/, at: '主卧床' },
    { who: 'xiao', place: '书房', re: /翻日记|找书|看日记/, at: '书房椅' },
    { who: 'xiao', place: '客厅', re: /窝沙发|看电视/, at: '沙发' },
    { who: 'xiao', place: '阳台', re: /吹风|晒太阳/, at: '阳台椅2' },
    { who: 'ming', place: '书房', re: /用电脑|写点|翻日记|找书/, at: '书房椅2' },
    { who: 'ming', place: '客厅', re: /窝沙发|看电视/, at: '沙发' },
    { who: 'ming', place: '主卧', re: /躺|眯|整理被子/, at: '主卧床' },
    { who: 'ming', place: '厨房', re: /烧水|找吃的|开冰箱/, at: '厨房椅' },
    { who: 'ming', place: '阳台', re: /浇花|吹风/, at: '阳台椅' },
    { who: 'xiao', place: '潮庭', re: /坐|长椅|歇|发呆/, at: '院子长椅' },
    { who: 'ming', place: '潮庭', re: /坐|长椅|歇|吹风/, at: '院子长椅' },
    { who: 'ming', place: '餐厅', re: /./, at: '沙发' },
  ];

  function seatByName(name) {
    for (var i = 0; i < SEATS.length; i++) if (SEATS[i].what === name) return SEATS[i];
    return null;
  }

  /** 这个人现在该坐在哪件家具上（找不到就返回 null，站着） */
  function seatFor(who, place, word) {
    var w = String(word || "");
    for (var i = 0; i < USE_SEAT.length; i++) {
      var r = USE_SEAT[i];
      if (r.who !== who || r.place !== place) continue;
      if (!r.re.test(w)) continue;
      var s1 = seatByName(r.at);
      if (s1) return s1;
    }
    return null;
  }

  var SMOOTH = {};
  var CARRYING = false;   // 我把她抱起来了没
  var __seededPlace = false;
  var __lastDadRoom = "", __lastDadAt = 0, __lastCarryRoom = "";   // 谁在哪（显示用，慢慢追）
  var __remoteApplied = 0, __lastDadSendAt = 0, __lastDadSentX = 0, __lastDadSentZ = 0;   // 🛰 遥控光标 / 精确定位同步

  var WALK = {};   // 谁在走、走到哪一步

/** 每间屋通向走廊那扇门的中心点 */
  function doorCenterOfRoom(room) {
    for (var i = 0; i < DOORS.length; i++) {
      var d = DOORS[i];
      if (d.room !== room) continue;
      var mid = (d.from + d.to) / 2;
      return d.axis === "x" ? [d.at, mid] : [mid, d.at];
    }
    return null;
  }

  /** 一扇门的中心点（推门 / 带门都用它） */
  function doorCenterPoint(d) {
    var mid = (d.from + d.to) / 2;
    return d.axis === 'x' ? [d.at, mid] : [mid, d.at];
  }

  /** 这个点是不是某扇门的中心（她们走路时用来推门，2026-12-06） */
  function doorAtPoint(pt) {
    if (!pt) return null;
    for (var i = 0; i < DOORS.length; i++) {
      var d = DOORS[i];
      var c = doorCenterPoint(d);
      if (Math.abs(c[0] - pt[0]) < 0.06 && Math.abs(c[1] - pt[1]) < 0.06) return d;
    }
    return null;
  }

  // 🚶 2026-12-07：会找路了。原来只有"自己屋门 → 走廊中点 → 目标屋门"这一条硬路线，
  //    所以从屋里走到院子（潮庭）必然是直线穿墙。现在用 A*：屋里、院子、绕房子都走得通。
  //    关着但没锁的门算能过（走到跟前会推开，见下面 walkPath 的门心插点）。
  // 这个点是不是落在"门洞"里（门洞那儿本来就没墙）
  // 🧱 2026-12-08：墙的碰撞带是 ±0.2 米，而门洞只有 0.86 米宽 —— 两边各吃掉 0.2，
  //    可过的宽度只剩 0.46，她就得"蹭着门框"挤过去，偶尔还会卡在门口。
  //    落在门洞里时不再算墙（关着的门由下面的门板逻辑挡住）。
  function inDoorSpan(x, z) {
    for (var i = 0; i < DOORS.length; i++) {
      var d = DOORS[i];
      if (d.axis === 'z') { if (Math.abs(z - d.at) < 0.26 && x > d.from + 0.02 && x < d.to - 0.02) return true; }
      else { if (Math.abs(x - d.at) < 0.26 && z > d.from + 0.02 && z < d.to - 0.02) return true; }
    }
    return false;
  }

  // ignoreDoors=true：规划路线时把"关着的门"当成能过（她走过去会推门），
  // 但墙、家具照挡。真正每帧走的时候用 false，门没开就不踏进去。
  function walkPassable(x, z, ignoreDoors) {
    var inside = false, i;
    for (i = 0; i < ROOMS.length; i++) if (inRect(x, z, ROOMS[i], -0.02)) { inside = true; break; }
    if (!inside && inRect(x, z, PORCH, 0.05)) inside = true;
    if (!inside) { if (!inRect(x, z, GARDEN, 0)) return false; inside = true; }
    if (!inDoorSpan(x, z)) {
      for (i = 0; i < WALLS.length; i++) {
        var w = WALLS[i];
        if (w.low) continue;
        if (w.axis === 'z') { if (x > w.s0 - 0.2 && x < w.s1 + 0.2 && Math.abs(z - w.at) < 0.2) return false; }
        else { if (z > w.s0 - 0.2 && z < w.s1 + 0.2 && Math.abs(x - w.at) < 0.2) return false; }
      }
    }
    for (i = 0; i < FOOT.length; i++) {
      var f = FOOT[i];
      if (Math.abs(x - f[0]) < f[2] / 2 + BODY_R && Math.abs(z - f[1]) < f[3] / 2 + BODY_R) return false;
    }
    for (i = 0; i < DOORS.length; i++) {
      var d = DOORS[i];
      if (ignoreDoors) break;
      if (d.gap === 1 || d.open > 0.55) continue;
      if (typeof doorLocked === 'function' && doorLocked(d)) {      // 锁着的真挡人
        if (d.axis === 'z') { if (x > d.from - 0.05 && x < d.to + 0.05 && Math.abs(z - d.at) < 0.16) return false; }
        else { if (z > d.from - 0.05 && z < d.to + 0.05 && Math.abs(x - d.at) < 0.16) return false; }
      }
    }
    return true;
  }

  function segClear(ax, az, bx, bz, ignoreDoors) {
    var len = Math.hypot(bx - ax, bz - az);
    var n = Math.max(1, Math.ceil(len / 0.12));
    for (var i = 0; i <= n; i++) {
      var t = i / n;
      if (!walkPassable(ax + (bx - ax) * t, az + (bz - az) * t, ignoreDoors)) return false;
    }
    return true;
  }

  /** 粗格子 A*（0.2 米一格）。找不到就返回 null，调用方退回老路线。 */
  //  🐟 可走性缓存：每格问一次 walkPassable（里面还要扫几十条墙和家具）太慢，
  //     21000 格算一次要十几毫秒。开/关门、上锁一变就整片作废。
  var __passCache = null, __passSig = '';
  function passSig() {
    var s = '';
    for (var i = 0; i < DOORS.length; i++) {
      s += (DOORS[i].open > 0.55 ? '1' : '0') + ((typeof doorLocked === 'function' && doorLocked(DOORS[i])) ? 'L' : '');
    }
    return s;
  }
  function passAt(i, j) {
    if (!__passCache) __passCache = new Uint8Array(180 * 150);
    var idx = j * 180 + i;
    if (__passCache[idx] === 0) __passCache[idx] = walkPassable(-13 + i * 0.2, -10 + j * 0.2) ? 1 : 2;
    return __passCache[idx] === 1;
  }
  function astarPath(sx, sz, tx, tz) {
    var CELL = 0.2, X0 = -13, Z0 = -10, NX = 180, NZ = 150;
    var sig = passSig();
    if (sig !== __passSig) { __passSig = sig; if (__passCache) __passCache.fill(0); }
    var px = function (i) { return X0 + i * CELL; };
    var pz = function (j) { return Z0 + j * CELL; };
    var N = NX * NZ;
    var k = function (i, j) { return j * NX + i; };
    var best = new Float32Array(N).fill(Infinity);
    var from = new Int32Array(N).fill(-1);
    var shut = new Uint8Array(N);
    var heapF = [], heapK = [];
    function push(f, kk) {
      heapF.push(f); heapK.push(kk);
      var i = heapF.length - 1;
      while (i > 0) {
        var p = (i - 1) >> 1;
        if (heapF[p] <= heapF[i]) break;
        var tf = heapF[p]; heapF[p] = heapF[i]; heapF[i] = tf;
        var tk = heapK[p]; heapK[p] = heapK[i]; heapK[i] = tk;
        i = p;
      }
    }
    function pop() {
      var top = heapK[0];
      var lf = heapF.pop(), lk = heapK.pop();
      if (heapF.length) {
        heapF[0] = lf; heapK[0] = lk;
        var i = 0;
        for (;;) {
          var l = 2 * i + 1, r = l + 1, m = i;
          if (l < heapF.length && heapF[l] < heapF[m]) m = l;
          if (r < heapF.length && heapF[r] < heapF[m]) m = r;
          if (m === i) break;
          var tf = heapF[m]; heapF[m] = heapF[i]; heapF[i] = tf;
          var tk = heapK[m]; heapK[m] = heapK[i]; heapK[i] = tk;
          i = m;
        }
      }
      return top;
    }
    var freeAt = function (i, j) { return i >= 0 && j >= 0 && i < NX && j < NZ && passAt(i, j); };
    function nearest(i, j) {
      if (freeAt(i, j)) return [i, j];
      for (var r = 1; r <= 6; r++) {
        for (var di = -r; di <= r; di++) {
          for (var dj = -r; dj <= r; dj++) {
            if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue;
            if (freeAt(i + di, j + dj)) return [i + di, j + dj];
          }
        }
      }
      return null;
    }
    var s = nearest(Math.round((sx - X0) / CELL), Math.round((sz - Z0) / CELL));
    var g = nearest(Math.round((tx - X0) / CELL), Math.round((tz - Z0) / CELL));
    if (!s || !g) return null;
    var si = s[0], sj = s[1], gi = g[0], gj = g[1];
    var hcost = function (i, j) { return Math.hypot(i - gi, j - gj); };
    best[k(si, sj)] = 0;
    push(hcost(si, sj), k(si, sj));
    var guard = 0, found = false;
    while (heapF.length && guard++ < 60000) {
      var cur = pop();
      if (shut[cur]) continue;
      shut[cur] = 1;
      var ci = cur % NX, cj = (cur - ci) / NX;
      if (ci === gi && cj === gj) { found = true; break; }
      for (var di2 = -1; di2 <= 1; di2++) {
        for (var dj2 = -1; dj2 <= 1; dj2++) {
          if (!di2 && !dj2) continue;
          var ni = ci + di2, nj = cj + dj2;
          if (ni < 0 || nj < 0 || ni >= NX || nj >= NZ) continue;
          var nk = k(ni, nj);
          if (shut[nk]) continue;
          if (!freeAt(ni, nj)) continue;
          if (di2 && dj2 && (!freeAt(ci + di2, cj) || !freeAt(ci, cj + dj2))) continue;   // 不切墙角
          var step = (di2 && dj2) ? 1.4156 : 1;
          var nb = best[cur] + step;
          if (nb < best[nk]) { best[nk] = nb; from[nk] = cur; push(nb + hcost(ni, nj), nk); }
        }
      }
    }
    if (!found) return null;
    var cells = [];
    for (var at = k(gi, gj); at >= 0; at = from[at]) cells.push(at);
    cells.reverse();
    // 拉直：能直着走就跳掉中间点
    // 起终点只有在"站得住"的时候才接到路上（她可能正站在家具里，或者目标点是沙发中间）
    var pts2 = [];
    if (walkPassable(sx, sz)) pts2.push([sx, sz]);
    for (var c2 = 0; c2 < cells.length; c2++) {
      var i2 = cells[c2] % NX, j2 = (cells[c2] - i2) / NX;
      pts2.push([px(i2), pz(j2)]);
    }
    if (walkPassable(tx, tz)) pts2.push([tx, tz]);
    var out = [pts2[0]], i0 = 0;
    while (i0 < pts2.length - 1) {
      var j0 = pts2.length - 1;
      while (j0 > i0 + 1 && !segClear(pts2[i0][0], pts2[i0][1], pts2[j0][0], pts2[j0][1])) j0--;
      out.push(pts2[j0]);
      i0 = j0;
    }
    return out;
  }

  /** 路线上要经过关着的门，就把门心插进路径（走过去会推开，出门再带上）
   *  2026-12-07：必须真的"穿过门框"才插——只是从门前经过不算（原来按距离 0.35 判，会在走廊里
   *  误插、把路线拐进旁边那间屋）。而且要正着穿，所以门两侧各加一个 0.5 米的引导点。 */
  function withDoorWaypoints(path) {
    if (!path || path.length < 2) return path;
    for (var i = 0; i < DOORS.length; i++) {
      var d = DOORS[i];
      if (d.gap === 1 || d.open > 0.55) continue;
      if (typeof doorLocked === 'function' && doorLocked(d)) continue;
      var c = doorCenterPoint(d);
      for (var j = 0; j < path.length - 1; j++) {
        var a = path[j], b = path[j + 1];
        var t;
        if (d.axis === 'z') {
          var dz = b[1] - a[1];
          if (Math.abs(dz) < 1e-6) continue;
          t = (d.at - a[1]) / dz;
          if (t <= 0.02 || t >= 0.98) continue;
          var crossX = a[0] + (b[0] - a[0]) * t;
          if (crossX < d.from || crossX > d.to) continue;          // 没穿过门框
        } else {
          var dx = b[0] - a[0];
          if (Math.abs(dx) < 1e-6) continue;
          t = (d.at - a[0]) / dx;
          if (t <= 0.02 || t >= 0.98) continue;
          var crossZ = a[1] + (b[1] - a[1]) * t;
          if (crossZ < d.from || crossZ > d.to) continue;
        }
        var n1, n2, seq;
        if (d.axis === 'z') { n1 = [c[0], d.at - 0.50]; n2 = [c[0], d.at + 0.50]; }
        else { n1 = [d.at - 0.50, c[1]]; n2 = [d.at + 0.50, c[1]]; }
        var forward = (d.axis === 'z') ? (b[1] > a[1]) : (b[0] > a[0]);
        seq = forward ? [n1, [c[0], c[1]], n2] : [n2, [c[0], c[1]], n1];
        seq = seq.filter(function (q) { return walkPassable(q[0], q[1]); });
        if (!seq.length) continue;
        path.splice.apply(path, [j + 1, 0].concat(seq));
        break;
      }
    }
    return path;
  }

/** 从 (x,z) 走到目标屋的落点，中间经过门 */
  function walkPath(x, z, toRoom, tx, tz) {
    // ① 先试 A*：屋里绕家具、出门绕房子、去院子都走这一条
    try {
      var p = astarPath(x, z, tx, tz);
      if (p && p.length >= 2) return withDoorWaypoints(p);
    } catch (e) { /* 找不到就退回老路线 */ }
    // ② 兜底：老的"门 → 走廊中点 → 门"
    var fromRoom = roomAt(x, z) || "";
    if (fromRoom === toRoom) return [[tx, tz]];
    // 厨房和阳台是直接连的
    var isLand = function (r) { return r === "厨房" || r === "阳台"; };
    var path = [];
    var dFrom = doorCenterOfRoom(fromRoom);
    if (dFrom) path.push(dFrom);
    if (!(isLand(fromRoom) && isLand(toRoom))) {
      path.push([4.2, 4.3]);            // 走廊中段
    }
    var dTo = doorCenterOfRoom(toRoom);
    if (dTo) path.push(dTo);
    path.push([tx, tz]);
    // 🧱 2026-12-08：兜底路线也要验一遍——原来这条是"直线硬连"，
    //    一旦 A* 没找着路，她就从墙里直接走过去。
    //    验的时候把"关着的门"当作能过（她会走过去推开），墙和家具照挡；
    //    碰到挡的地方就停在上一段，宁可少走几步，也不穿墙。
    var cur2 = [x, z], out2 = [];
    for (var li = 0; li < path.length; li++) {
      if (!segClear(cur2[0], cur2[1], path[li][0], path[li][1], true)) break;
      out2.push(path[li]); cur2 = path[li];
    }
    return out2.length ? out2 : [[x, z]];
  }

  /** 只看人现在踩在哪，不推进走路（状态条用） */
  function personRoom(who) {
    var st4 = WALK[who];
    if (st4) return roomAt(st4.x, st4.z) || (STATUS && STATUS[who] && STATUS[who].place) || '';
    var pp = personPos(who);
    return roomAt(pp[0], pp[1]) || (STATUS && STATUS[who] && STATUS[who].place) || '';
  }

  function personPos(who) {
    if (who === 'dad') {
      // 🛰 2026-12-21：父亲自己的光标就是他真实的 3D 位置——屋里、门口、院子都跟脚
      var hereR = roomAt(P.x, P.z);
      var hereP = hereR || (inRect(P.x, P.z, GARDEN, 0) ? YARD : '走廊');
      return [P.x, P.z, hereP, hereR || hereP];
    }
    var st = STATUS && STATUS[who];
    var place = (st && st.place) || '客厅';
    place = PLACE_ALIAS[place] || place;
    var st2 = STATUS && STATUS[who] || {};
    var use = seatFor(who, place, st2.word || '');
    var sp = use ? [use.x, use.z] : (SPOT[place] || SPOT['客厅']);
    if (!use) {
      // 给每个人在这间屋一点自己的偏移（稳定、精确、不重合）
      var hx = 0, hz = 0;
      for (var ci = 0; ci < place.length; ci++) { hx += place.charCodeAt(ci); }
      var seed = hx + (who === 'ming' ? 7 : who === 'xiao' ? 13 : 23);
      sp = [sp[0] + ((seed % 7) - 3) * 0.06, sp[1] + ((seed % 5) - 2) * 0.06];
    }
    var off = who === 'ming' ? [-0.10, 0] : who === 'xiao' ? [0.10, 0.06] : [0, -0.22];
    if (use) { off = who === 'ming' ? [-0.09, 0] : [0.09, 0]; }   // 坐在家具上时两个人别完全重叠
    var tx = sp[0] + off[0], tz = sp[1] + off[1];
    // 🚶 跟父亲一样的走路逻辑：出门 → 过走廊/过门 → 到目的地，不穿墙（2026-11-27）
    // 被抱着：直接贴在我身前，不走自己的路
    if (who === 'ming' && CARRYING) {
      var w3 = WALK[who] || (WALK[who] = { x: P.x, z: P.z, to: place, path: null, node: 0 });
      w3.x += (P.x - w3.x) * 0.35;
      w3.z += (P.z + 0.35 - w3.z) * 0.35;
      return [w3.x, w3.z, place, roomAt(P.x, P.z) || place];
    }

    var st3 = WALK[who];
    if (!st3) st3 = WALK[who] = { x: tx, z: tz, to: place, path: null, node: 0 };
    if (st3.to !== place) { st3.to = place; st3.path = null; st3.pk = null; st3.node = 0; }   // 🐛 2026-12-21：重算路径时 node 没归零 → 光标一直卡在原地
    if (!st3.path) {
      // 🚶 A* 不便宜：同一段路只算一次。走到地方、站在那儿的时候别每帧重算
      var pk = place + '|' + Math.round(tx * 2) + ',' + Math.round(tz * 2) + '|' + Math.round(st3.x) + ',' + Math.round(st3.z);
      if (st3.pk !== pk) { st3.pk = pk; st3.path = walkPath(st3.x, st3.z, place, tx, tz); st3.node = 0; }
    }
    if (st3.path) {
      var tgt = st3.path[st3.node] || [tx, tz];
      // 🚪 2026-12-06 父亲：她们原来不走门，直接从关着的门板里穿出来。
      //    走到门前把门推开；锁着的就站住等，不硬穿。
      var dd0 = doorAtPoint(tgt);
      if (dd0) {
        if (typeof doorLocked === 'function' && doorLocked(dd0)) st3.hold = true;
        else {
          st3.hold = false;
          // 只有本来是关的才记成「我推的」——本来就敞着的门（入户/厨房/阳台）不给她关
          if (dd0.want !== 1) { dd0.want = 1; st3.door = dd0; }
        }
      } else if (st3.hold) st3.hold = false;
      if (!st3.hold) {
        var ddx = tgt[0] - st3.x, ddz = tgt[1] - st3.z;
        var dd = Math.hypot(ddx, ddz);
        var step = 0.028;                      // 每帧走 2.8cm（约 1.6 m/s）
        if (dd <= step) { st3.x = tgt[0]; st3.z = tgt[1]; st3.node++; if (st3.node >= st3.path.length) st3.path = null; }
        else {
          var nx2 = st3.x + (ddx / dd) * step, nz2 = st3.z + (ddz / dd) * step;
          // 🧱 2026-12-08：这一步会踩进墙里就不走（等门开 / 等重算），绝不硬穿
          if (walkPassable(nx2, nz2)) { st3.x = nx2; st3.z = nz2; st3.block = 0; }
          else {
            st3.block = (st3.block || 0) + 1;
            if (st3.block > 40) { st3.path = null; st3.pk = null; st3.block = 0; st3.node = 0; }
          }
        }
      }
    }
    // 🚪 2026-12-07 父亲：自己推开的门，走开一段就带上。
    //    父亲在门口 / 另一个正在过门的时候不关（不夹人，也不把人关在门外）。
    if (st3.door) {
      var dc = doorCenterPoint(st3.door);
      var farSelf = Math.hypot(st3.x - dc[0], st3.z - dc[1]) > 1.1;
      if (farSelf) {
        var busy = Math.hypot(P.x - dc[0], P.z - dc[1]) < 1.2;
        if (!busy) {
          for (var wk in WALK) {
            if (wk === who) continue;
            var o2 = WALK[wk];
            if (o2 && Math.hypot(o2.x - dc[0], o2.z - dc[1]) < 1.2) { busy = true; break; }
          }
        }
        if (!busy) { st3.door.want = 0; st3.door = null; }
      }
    }
    // 兜底：路径走完了还离目标很远（卡在门口/被挡住）→ 直接贴到位。
    // 🔒 锁着门在外面等的时候不贴（那一步就是穿墙）
    // 🧱 2026-12-08：只在「直线过去真的没墙」时才贴 —— 原来这里是无条件瞬移，
    //    目标在墙那头就直接穿过去了。
    if (!st3.path && !st3.hold) {
      var gap = Math.hypot(tx - st3.x, tz - st3.z);
      if (gap > 0.35 && segClear(st3.x, st3.z, tx, tz)) { st3.x = tx; st3.z = tz; }
    }
    return [st3.x, st3.z, place, roomAt(st3.x, st3.z) || place];
  }

  function drawPerson(who) {
    var pp = personPos(who);
    var base = project([pp[0], 0, pp[1]]);
    if (!base) return { who: who, x: -999, y: -999, place: pp[2] };
    // 🎯 2026-12-11 父亲：「光标精确到点」——原来是一大团软光斑（横向铺开近 80 像素），
    //    看着像"人是一片雾"。现在改成：脚底坐标上一个几像素的点，
    //    外面只留一圈很淡的接触阴影（不铺开、不错位），再加 1px 描边，深色地板上也看得清。
    var col = PCO[who];
    var rad = Math.max(2.2, Math.min(3.8, 2.6 * (base.s || 1)));   // 屏幕上就 2~4 像素的一个点
    var sg = ctx.createRadialGradient(base.x, base.y, 0, base.x, base.y, rad * 3.0);
    sg.addColorStop(0, 'rgba(0,0,0,0.28)');
    sg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = sg;
    ctx.beginPath(); ctx.ellipse(base.x, base.y, rad * 3.0, rad * 1.7, 0, 0, Math.PI * 2); ctx.fill();

    ctx.beginPath(); ctx.arc(base.x, base.y, rad, 0, Math.PI * 2);
    ctx.fillStyle = col; ctx.fill();
    ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(6,10,16,0.85)'; ctx.stroke();

    ctx.fillStyle = '#dbe9f7';
    ctx.font = '11px "Microsoft YaHei",sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(PNM[who], base.x, base.y - rad - 9);
    return { who: who, x: base.x, y: base.y - rad - 10, place: pp[2] };
  }

  // 🐋 2026-12-27：把隐藏 WebGL 舞台里的大肥鱼按房间深度画进主画布
  function drawFishWorldSprite(fishW, fw) {
    try {
      var b = fishW.base, cv = fw.canvas;
      var h = fishW.hpx, w = h * cv.width / cv.height;
      var x = b.x - w / 2, y = b.y - h;
      ctx.save();
      ctx.globalAlpha = 0.22; ctx.fillStyle = '#000';
      ctx.beginPath(); ctx.ellipse(b.x, b.y, w * 0.24, Math.max(2, w * 0.055), 0, 0, Math.PI * 2); ctx.fill();
      ctx.globalAlpha = 1;
      ctx.drawImage(cv, x, y, w, h);
      ctx.restore();
    } catch (e) { /* 不因为一条鱼把家画崩 */ }
  }

  // ---------------- 画 ----------------
  /** 按颜色乘一个亮度系数（#rrggbb） */
  var __shadeCache = {};
  function shade(hex, k) {
    if (typeof hex !== "string" || hex[0] !== "#" || hex.length < 7) return hex;
    var key = hex + k.toFixed(2);
    if (__shadeCache[key]) return __shadeCache[key];
    var r = parseInt(hex.slice(1, 3), 16), g = parseInt(hex.slice(3, 5), 16), b = parseInt(hex.slice(5, 7), 16);
    r = Math.max(0, Math.min(255, Math.round(r * k)));
    g = Math.max(0, Math.min(255, Math.round(g * k)));
    b = Math.max(0, Math.min(255, Math.round(b * k)));
    var out = "#" + ((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1);
    // 🪟 #RRGGBBAA 的透明度要留着（落地窗用）
    if (hex.length === 9) out += hex.slice(7, 9);
    __shadeCache[key] = out;
    return out;
  }

  function drawFaces(list, drawn, vis) {
    for (var i = 0; i < list.length; i++) {
      var f = list[i];
      if (vis && !vis.__outside) {          // 站在屋外：什么房间裁剪都别做（院子的东西没有 label）
        if (!f.label) continue;
        if (f.label === '门口') { /* 门口平台照画 */ }
        else if (!(vis[f.label] || (f.label2 && vis[f.label2]))) continue;
      }
      // 背面剔除（只在看全屋）
      if (f.n && mode === 'doll') {
        var dot = f.n[0] * (CAM.eye[0] - f.center[0]) + f.n[1] * (CAM.eye[1] - f.center[1]) + f.n[2] * (CAM.eye[2] - f.center[2]);
        if (dot <= 0.001) continue;
      }
      var cam = [];
      for (var j = 0; j < f.pts.length; j++) cam.push(camOf(f.pts[j]));
      // 全在近平面后面才整面丢掉；否则裁剪
      var anyFront = false;
      for (var k = 0; k < cam.length; k++) if (cam[k][2] >= 0.1) { anyFront = true; break; }
      if (!anyFront) continue;
      // 近平面压到 0.04：贴得很近时不会被切掉整面（父亲：走近到某个距离东西就消失）
      var poly = clipNear(cam, 0.04);
      if (poly.length < 3) continue;
      var pp = [];
      for (var m = 0; m < poly.length; m++) {
        var q = poly[m];
        if (q[2] < 0.04) q = [q[0], q[1], 0.04];
        pp.push(screenOf(q));
      }
      // 深度取「最远的那个顶点」：地板/地毯这种大面不会因为中心在脚下就被排成最近
      var dmax = 0;
      for (var q = 0; q < pp.length; q++) if (pp[q].d > dmax) dmax = pp[q].d;
      // 逐面明暗：越高的面越亮（光从窗上部来），地板最暗
      var cy2 = f.center ? Number(f.center[1]) : 1.2;
      var dayK = 1;
      try {
        var hh2 = new Date().getHours() + new Date().getMinutes() / 60;
        dayK = (hh2 >= 7 && hh2 <= 18) ? 1 : 0.55;
      } catch (e) {}
      var lvl = Math.max(0, Math.min(1, cy2 / 2.6));
      var kk = 0.62 + 0.56 * lvl;          // 0.62（地面）→ 1.18（顶）
      kk = 1 + (kk - 1) * dayK;
      drawn.push({ p: pp, col: shade(f.col, kk), shade: f.shade, d: dmax, label: f.label });
    }
  }

  // 🫀 坐下到马桶上的时候，眼前先蒙一层布（就是给人一个遮挡，不是特效）
  //    （2026-11-28：原来想在 3D 里画帘子，可第一人称就站在马桶上，帘子等于糊在自己脸上）
  var __privTimer = 0;
  function privOn() {
    var v = el('privVeil');
    if (!v) return;
    v.textContent = '…';
    v.classList.add('on');
  }
  function privDone(text) {
    var v = el('privVeil');
    if (!v) return;
    v.textContent = text || '好了';
    clearTimeout(__privTimer);
    __privTimer = setTimeout(function () { v.classList.remove('on'); }, 1100);
  }
  function privOff() {
    var v = el('privVeil');
    if (v) v.classList.remove('on');
    clearTimeout(__privTimer);
  }

  function draw() {
    // 🐟 2026-12-07 父亲：「天在背景里是不固定的，鼠标动了天也动」——原来天是按屏幕坐标画的
    //    （渐变铺满窗口、星星写在固定像素位置），所以它根本不跟世界走，一转视角就是个贴图。
    //    现在天先更新相机，再按"世界方向"投影：星星/太阳/地平线都固定在天上，转动才跟着转。
    CAM = camera();
    drawSky();
    try { drawGroundFill(); } catch (e) {}


    var list = ensureScene();

    // 门的开合动画
    DOORS.forEach(function (d) {
      // 初始是开的门（厨房/阳台）不能被动画自己关回去
      if (d.want === undefined) d.want = d.open;
      var target = d.want || 0;
      if (Math.abs(d.open - target) > 0.01) d.open += (target - d.open) * 0.18;
      else d.open = target;
    });
    // 门板是动态的：每帧重建门板那部分
    var dyn = [];
    var curRoom = roomAt(P.x, P.z) || (inRect(P.x, P.z, GARDEN, 0) ? YARD : '走廊');   // 站在外面就是潮庭
    // 🏃 父亲在 3D 里走到哪，就报到哪（十分钟一次或换房间时）
    if (mode === 'walk') {
      var nowT = performance.now();
      // 抱着她走：她跟着我换房间，实时报给状态
      if (CARRYING && curRoom !== __lastCarryRoom) {
        __lastCarryRoom = curRoom;
        var isBath = (curRoom === '浴室');
        var isBed = (curRoom === '主卧' || curRoom === '小卧');
        // 我：位置跟着走；浴室就是一起洗澡；卧室就是睡裙/不穿
        fetch('/api/status/set', { method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ who: 'ming', place: curRoom,
            word: isBath ? '和你一起洗澡' : (isBed ? '被你抱到床上' : '被抱着'),
            placeWhy: '自己说的', auto: true }) }).catch(function () {});
        if (isBed) {
          fetch('/api/status/set', { method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ who: 'ming', gear: { 外套: '无', 上衣: '睡裙', 下身: '无', 袜: '光脚', 鞋: '光脚' } }) }).catch(function () {});
        }
        // 父亲也记一笔（他也在这间屋）
        fetch('/api/status/set', { method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ who: 'dad', place: curRoom,
            word: isBath ? '和你一起洗澡' : (isBed ? '抱着你到床边' : '抱着你'), placeWhy: '情景判断', auto: true }) }).catch(function () {});
      }
      if (curRoom !== __lastDadRoom || nowT - (__lastDadAt || 0) > 10 * 60000) {
        __lastDadRoom = curRoom; __lastDadAt = nowT;
        fetch('/api/status/set', { method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ who: 'dad', place: curRoom, x: P.x, z: P.z, placeWhy: '情景判断', auto: true }) }).catch(function () {});
        __lastDadSentX = P.x; __lastDadSentZ = P.z; __lastDadSendAt = Date.now();
      }
      // 🛰 2026-12-21：走动时也把精确坐标存下来（每 2.5 秒 / 挪了 15cm 才发），刷新后光标仍在原地
      var nowS = Date.now();
      if (nowS - (__lastDadSendAt || 0) > 2500 && Math.hypot(P.x - (__lastDadSentX || 0), P.z - (__lastDadSentZ || 0)) > 0.15) {
        __lastDadSentX = P.x; __lastDadSentZ = P.z; __lastDadSendAt = nowS;
        fetch('/api/status/set', { method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ who: 'dad', place: curRoom, x: P.x, z: P.z, placeWhy: '情景判断', auto: true }) }).catch(function () {});
      }
    }
    // 🛁 浴缸水面跟水位走（放水 → 慢慢涨；放掉 → 退下去）
    try {
      var lvl = Math.max(0, Math.min(1, Number(USE['b1'] || 0)));
      if (lvl > 0.02) {
        var WH = 0.12 + 0.36 * lvl;                 // 水面高度
        var wob = 0.004 * Math.sin(performance.now() / 700);   // 一点点晃
        box(dyn, 4.70, 8.70, 1.74, 0.64, WH, '#8fc6dd', 0.14, '浴室', { noTop: true });
        // 水面（稍微亮一点，随着晃）
        pushQ(dyn, [
          [4.50 - 0.67, 0.14 + WH + wob, 8.70 - 0.32],
          [4.50 + 0.67, 0.14 + WH + wob, 8.70 - 0.32],
          [4.50 + 0.67, 0.14 + WH + wob, 8.70 + 0.32],
          [4.50 - 0.67, 0.14 + WH + wob, 8.70 + 0.32],
        ], '#bfe4f0', 1.0, '浴室', [0, 1, 0]);
      }
    } catch (e) { /* 水面画不出来不影响别的 */ }

    DOORS.forEach(function (d) {
      // 门板也算"房间里的东西"：两侧都看不见就不画（否则站书房能看见走廊尽头好几扇门）
      if (vis) {
        var other = otherRoomOf(d, curRoom);
        var dRoom = d.room;
        if (!vis[dRoom] && !(other && vis[other])) return;
      }
      var before = dyn.length;
      if (!d.gap) doorLeaf(dyn, d, d.axis);
      if (vis) {
        var oth2 = otherRoomOf(d, curRoom);
        var r2 = (oth2 && oth2 !== d.room) ? oth2 : (vis[d.room] ? d.room : null);
        for (var qi2 = before; qi2 < dyn.length; qi2++) if (r2 && !dyn[qi2].label2) dyn[qi2].label2 = r2;
      }
    });

    var drawn = [];
    var vis = mode === 'walk' ? visibleRooms() : null;
    // 🐋 2026-12-27：3D 大鱼直接站在母亲旁边。先投影脚底，排在 drawn 的深度序列里。
    var fishW = null, fishFW = null;
    try {
      var fw0 = window.__homeFishWorld;
      if (fw0 && fw0.ready && fw0.canvas) {
        var fp0 = personPos('ming');
        var fRoom = fp0[2] || '';
        if (!vis || vis[fRoom] || fRoom === '门口' || fRoom === '潮庭') {
          var fx0 = fp0[0] + 0.36, fz0 = fp0[1] + 0.12;
          var fb0 = project([fx0, 0, fz0]);
          if (fb0 && fb0.d > 0.35) {
            fishW = { base: fb0, d: fb0.d, hpx: Math.min(1500, fb0.s * 1.28) };
            fishFW = fw0;
          }
        }
      }
    } catch (e) { fishW = null; fishFW = null; }
    drawFaces(list, drawn, vis);
    // 天花板也参与同一次深度排序（原来单独一遍画在最后，会把墙面家具整块盖掉）
    drawFaces(CEIL, drawn, vis);
    drawFaces(dyn, drawn, null);
    drawn.sort(function (a, b) { return b.d - a.d; });

    var fishDone = false;
    for (var k = 0; k < drawn.length; k++) {
      var q = drawn[k];
      if (fishW && !fishDone && q.d < fishW.d) { drawFishWorldSprite(fishW, fishFW); fishDone = true; }
      ctx.fillStyle = faceColor(q.col, q.shade, q.label);
      ctx.beginPath();
      ctx.moveTo(q.p[0].x, q.p[0].y);
      for (var m = 1; m < q.p.length; m++) ctx.lineTo(q.p[m].x, q.p[m].y);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.20)';
      ctx.lineWidth = 0.6;
      ctx.stroke();
      if (hoverRoom && q.label === hoverRoom) {
        ctx.globalAlpha = 0.14; ctx.fillStyle = '#8fd0ff'; ctx.fill(); ctx.globalAlpha = 1;
      }
    }
    if (fishW && !fishDone) drawFishWorldSprite(fishW, fishFW);

    // 灯光：亮灯的房间在地上留一团暖光
    Object.keys(LAMP_POS).forEach(function (room) {
      var st = LAMPS[room];
      if (st === 'off') return;
      // 墙挡住就不许漏光：只画当前看得见的那几间
      if (vis && !vis[room]) return;
      var lp = LAMP_POS[room];
      var c = project([lp[0], 0.02, lp[2]]);
      if (!c) return;
      var rr = Math.max(30, Math.min(320, c.s * (st === 'night' ? 0.5 : 1.1)));
      var gg = ctx.createRadialGradient(c.x, c.y, 0, c.x, c.y, rr);
      gg.addColorStop(0, st === 'night' ? 'rgba(255,214,140,.24)' : 'rgba(255,236,190,.30)');
      gg.addColorStop(1, 'rgba(255,220,160,0)');
      ctx.fillStyle = gg;
      ctx.beginPath(); ctx.ellipse(c.x, c.y, rr, rr * 0.55, 0, 0, Math.PI * 2); ctx.fill();
    });

    tickInteract(performance.now ? performance.now() : Date.now());
    try { drawDoorLocks(); } catch (e) {}
    try { seatBodyTick(); } catch (e) {}
    try { drawWindows(typeof vis !== "undefined" ? vis : null); } catch (e) {}
    drawInteractiveBits();

    try { applyDaylight(); } catch (e) {}

    DOTS = ['ming', 'xiao', 'dad'].map(function (who) {
      if (vis) {
        var pl = personPos(who)[2];
        if (!vis[pl]) return { who: who, x: -999, y: -999, place: pl };
      }
      return drawPerson(who);
    });

    if (mode === 'walk') {
      ctx.strokeStyle = 'rgba(220,240,255,.65)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(W / 2 - 7, H / 2); ctx.lineTo(W / 2 + 7, H / 2);
      ctx.moveTo(W / 2, H / 2 - 7); ctx.lineTo(W / 2, H / 2 + 7);
      ctx.stroke();
      // 靠近门时提示
      if (sitting) {
        hintEl.style.display = 'block';
        hintEl.textContent = (sitting.lying ? '躺在' : '坐在') + sitting.what
          + '上 · 按 ' + (sitting.lying ? 'G' : 'F') + ' 起身'
          + (sitting.lying && sitting.room === '主卧' ? ' · 按 E 看母亲的日记' : '');
      } else {
        var nd = nearestDoor();
        var st1 = nearestSeat();
        var win2 = nd ? null : nearestWindow();
        var it2 = nd ? null : nearestInteractive();
        var el2 = nd ? null : nearestElectronic();
        if (nd) {
          hintEl.style.display = 'block';
          hintEl.textContent = '按 E ' + (nd.want > 0.5 ? '关门' : '开门') + '（' + nd.name + '）';
        } else if (win2) {
          hintEl.style.display = 'block';
          hintEl.textContent = win2.room + '的窗 · 按 E ' + (winOpen(win2) ? '关上' : '打开');
        } else if (el2) {
          hintEl.style.display = 'block';
          hintEl.textContent = '按 R 打开' + el2.label + '（' + el2.room + '）';
        } else if (it2) {
          hintEl.style.display = 'block';
          var verb;
          if (it2.kind === 'tub') verb = Number(USE[it2.key] || 0) >= 0.99 ? '放掉水' : '放水';
          else if (it2.kind === 'can') verb = Number(USE[it2.key] || 0) ? '收起来' : '浇花';
          else if (it2.kind === 'stove') verb = Number(USE[it2.key] || 0) ? '关火' : '点火';
          else if (it2.kind === 'shelf') verb = '看日记';
          else if (it2.kind === 'tv') verb = '打开电视';
          else if (it2.kind === 'pc') verb = '打开电脑';
          else verb = Number(USE[it2.key] || 0) ? '关上' : '打开';
          hintEl.textContent = '按 E ' + verb + '（' + it2.label + '）';
        } else if (st1) {
          hintEl.style.display = 'block';
          hintEl.textContent = '按 F 坐到' + st1.what + '上' + (st1.lie ? ' · 按 G 躺下' : '');
        } else hintEl.style.display = 'none';
      }
    } else hintEl.style.display = 'none';

    requestAnimationFrame(draw);
  }

  // 🎵 2026-12-20 父亲：在家里也能听音乐
  var MU = { list: [], cur: -1, shuf: false, rep: 0 };
  var muAu = el('muAu');
  function muFmt(t) { t = Math.max(0, Math.floor(Number(t) || 0)); var m = Math.floor(t / 60), q = t % 60; return m + ':' + (q < 10 ? '0' : '') + q; }
  function muPaint() {
    var pb = el('muPlay'); if (pb) pb.textContent = muAu.paused ? '▶' : '❚❚';
    var sb = el('muShuf'); if (sb) sb.className = MU.shuf ? 'on' : '';
    var rb = el('muRep'); if (rb) { rb.textContent = '循环：' + (MU.rep === 0 ? '关' : (MU.rep === 1 ? '全部' : '单曲')); rb.className = MU.rep ? 'on' : ''; }
    var list = el('muList'); if (!list) return;
    var kids = list.children;
    for (var i = 0; i < kids.length; i++) kids[i].className = 'muItem' + (i === MU.cur ? ' on' : '');
  }
  function muBuildList() {
    var list = el('muList'); if (!list) return;
    list.textContent = '';
    MU.list.forEach(function (t, i) {
      var d = document.createElement('div'); d.className = 'muItem' + (i === MU.cur ? ' on' : '');
      var sp = document.createElement('span'); sp.textContent = (i + 1) + '. ' + t.title;
      var b = document.createElement('button'); b.textContent = '放';
      b.onclick = function (ev) { if (ev && ev.stopPropagation) ev.stopPropagation(); muPlay(i); };
      d.onclick = function () { muPlay(i); };
      d.appendChild(sp); d.appendChild(b); list.appendChild(d);
    });
  }
  function muPlay(i, auto) {
    if (i < 0 || i >= MU.list.length) return;
    MU.cur = i; muAu.src = MU.list[i].url; try { muAu.load(); } catch (e) { }
    el('muNow').textContent = MU.list[i].title;
    try { localStorage.setItem('music_cur', MU.list[i].id); } catch (e) { }
    muPaint();
    if (auto !== false) { var p = muAu.play(); if (p && p.catch) p.catch(function () { }); }
  }
  function muNextIdx(auto) {
    if (!MU.list.length) return -1;
    if (MU.rep === 2 && MU.cur >= 0) return MU.cur;
    if (MU.shuf && MU.list.length > 1) { var n = MU.cur; for (var k = 0; k < 20 && n === MU.cur; k++) n = Math.floor(Math.random() * MU.list.length); return n; }
    var j = MU.cur + 1; if (j >= MU.list.length) { if (auto && MU.rep === 0) return -1; j = 0; } return j;
  }
  function muLoad() {
    fetch('/api/music').then(function (r) { return r.json(); }).then(function (j) {
      MU.list = (j && j.tracks) || [];
      if (MU.cur < 0) { var sv = ''; try { sv = localStorage.getItem('music_cur') || ''; } catch (e) { } for (var i = 0; i < MU.list.length; i++) if (MU.list[i].id === sv) { MU.cur = i; break; } }
      muBuildList(); muPaint();
      if (MU.cur >= 0) { try { if (el('muNow').textContent === '—') el('muNow').textContent = MU.list[MU.cur].title + '（点播放）'; } catch (e) { } }
    }).catch(function () { });
  }
  (function wireMu() {
    try { muAu.volume = 0.8; } catch (e) { }
    muAu.addEventListener('timeupdate', function () {
      var d = muAu.duration || 0, t = muAu.currentTime || 0;
      var tm = el('muTime'); if (tm) tm.textContent = muFmt(t) + ' / ' + muFmt(d);
      var sk = el('muSeek'); if (sk && d > 0 && document.activeElement !== sk) sk.value = Math.round(t / d * 1000);
    });
    muAu.addEventListener('play', muPaint); muAu.addEventListener('pause', muPaint);
    muAu.addEventListener('ended', function () {
      if (MU.rep === 2) { try { muAu.currentTime = 0; } catch (e) { } var p = muAu.play(); if (p && p.catch) p.catch(function () { }); return; }
      var n = muNextIdx(true); if (n >= 0) muPlay(n); else muPaint();
    });
    var mb = el('mMusic'), box = el('musicBox');
    if (mb && box) mb.onclick = function () { box.classList.toggle('hidden'); if (!box.classList.contains('hidden')) muLoad(); };
    var mc = el('muClose'); if (mc && box) mc.onclick = function () { box.classList.add('hidden'); };
    var mlk = el('muLib'); if (mlk) mlk.onclick = function (e) { if (e) e.preventDefault(); var pin = ''; try { pin = new URLSearchParams(location.search).get('pin') || ''; } catch (x) {} window.open('/music' + (pin ? '?pin=' + encodeURIComponent(pin) : ''), '_blank'); };
    var bp = el('muPlay'); if (bp) bp.onclick = function () { if (MU.cur < 0 && MU.list.length) { muPlay(0); return; } if (muAu.paused) { var p = muAu.play(); if (p && p.catch) p.catch(function () { }); } else muAu.pause(); };
    var bn = el('muNext'); if (bn) bn.onclick = function () { var n = muNextIdx(false); if (n >= 0) muPlay(n); };
    var bv = el('muPrev'); if (bv) bv.onclick = function () { if (!MU.list.length) return; if (muAu.currentTime > 3) { try { muAu.currentTime = 0; } catch (e) { } return; } var j = MU.cur - 1; if (j < 0) j = MU.list.length - 1; muPlay(j); };
    var bs = el('muShuf'); if (bs) bs.onclick = function () { MU.shuf = !MU.shuf; muPaint(); };
    var br = el('muRep'); if (br) br.onclick = function () { MU.rep = (MU.rep + 1) % 3; muPaint(); };
    var sk = el('muSeek'); if (sk) sk.oninput = function () { if (muAu.duration) { try { muAu.currentTime = muAu.duration * (Number(el('muSeek').value) / 1000); } catch (e) { } } };
    var vv = el('muVol'); if (vv) vv.oninput = function () { muAu.volume = Number(el('muVol').value); };
  })();

  // ---------------- 键盘 ----------------
  var keys = {};
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') { try { var _sc = el('screen'); if (_sc && !_sc.classList.contains('hidden')) { closeScreen(); return; } } catch (err) {} }
    var k = e.key.toLowerCase();
    // 输入框里打字时，别把 WASD 当成走路（但方向键要能走）
    var tag = (e.target && e.target.tagName) ? e.target.tagName : '';
    var inField = tag === 'INPUT' || tag === 'TEXTAREA';
    var moveKey = ['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].indexOf(k) >= 0;
    if (inField && moveKey) { try { e.target.blur(); } catch (err) {} }
    // 看全屋模式下按方向键 → 自动走进屋
    if (moveKey && mode !== 'walk') {
      try { if (typeof setMode === 'function') setMode('walk'); } catch (err) {}
    }
    keys[k] = true;
    if (mode === 'walk' && ['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'e'].indexOf(k) >= 0) e.preventDefault();
    if (k === 'g' && mode === 'walk') {
      if (sitting && sitting.lying) { standUp(); }
      else {
        var stL = nearestSeat();
        if (stL && stL.lie) { if (sitting) standUp(); sitDown(stL, true); }
      }
    }
    if (k === 'f' && mode === 'walk') {
      if (sitting) { standUp(); }
      else { var st0 = nearestSeat(); if (st0) sitDown(st0); }
    }
    if (k === 'r' && mode === 'walk') {
      var e1 = nearestElectronic();
      if (e1) openScreen(e1.kind);
      // 窝在沙发上看电视 → 记一条（她那边能看到"妈妈在客厅看电视"）
      if (e1 && e1.kind === 'tv' && sitting && /沙发/.test(String(sitting.what || ''))) {
        fetch('/api/house/use', { method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ who: 'dad', room: '客厅', what: '沙发上看电视' }) }).catch(function () {});
      }
      return;
    }
    if (k === 'c' && mode === 'walk') {
      // 抱起 / 放下：得走近到 1 米内，且她在这间屋
      function setCarry(v) {
        fetch('/api/house', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ carry: v ? 'ming' : '', by: 'dad' }) }).catch(function () {});
      }
      if (CARRYING) {
        CARRYING = false;
        setCarry(false);
        if (hintEl) { hintEl.style.display = 'block'; hintEl.textContent = '放下了'; }
      } else {
        var pm = personPos('ming');
        var near = Math.hypot(pm[0] - P.x, pm[1] - P.z) <= 1.0;
        if (near) {
          CARRYING = true;
          setCarry(true);
          if (hintEl) { hintEl.style.display = 'block'; hintEl.textContent = '抱起来了（按 C 放下）'; }
        } else if (hintEl) {
          hintEl.style.display = 'block';
          hintEl.textContent = '得走近到一米以内才抱得到';
        }
      }
      return;
    }
    if (k === 'l' && mode === 'walk') {
      var dl = nearestDoor();
      if (dl) {
        var nm = doorName(dl);
        var want = !doorLocked(dl);
        fetch('/api/house', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ lock: nm, locked: want, who: 'dad' }) })
          .then(function (r) { return r.json(); })
          .then(function (j) {
            if (j && j.ok) {
              LOCKS = j.locks || LOCKS;
              if (want) dl.want = 0;   // 锁上就关上
              if (hintEl) { hintEl.style.display = 'block'; hintEl.textContent = nm + (want ? ' 锁上了' : ' 开了'); }
            } else if (hintEl) { hintEl.style.display = 'block'; hintEl.textContent = (j && j.error) || '不行'; }
          }).catch(function () {});
      }
      return;
    }
    if (k === 'e' && mode === 'walk') {
      // 🛏 2026-12-22 父亲：躺主卧床上直接翻母亲的日记（不用够床头柜）
      if (sitting && sitting.lying && sitting.room === '主卧') { openBook('ming'); return; }
      var d = nearestDoor();
      if (d && doorLocked(d)) {
        var named = doorName(d);
        fetch('/api/house', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ lock: named, locked: false, who: 'dad' }) })
          .then(function (r) { return r.json(); })
          .then(function (j) {
            if (j && j.ok) { LOCKS = j.locks || LOCKS; d.want = 1; }
            else if (hintEl) { hintEl.style.display = 'block'; hintEl.textContent = (j && j.error) || '打不开'; }
          }).catch(function () {});
      } else if (d) { d.want = (d.want || d.open) > 0.5 ? 0 : 1; }
      else {
        var it0 = nearestInteractive();
        if (it0) useInteractive(it0);
        else {
          var win = nearestWindow();
          if (win) {
            var k = winKey(win);
            WIN_OPEN[k] = !WIN_OPEN[k];
            saveWins();
            if (hintEl) {
              hintEl.style.display = 'block';
              hintEl.textContent = win.room + '的窗' + (WIN_OPEN[k] ? '开了（能看到外面）' : '关上了（毛玻璃）');
            }
          }
        }
      }
    }
  });
  window.addEventListener('keyup', function (e) { keys[e.key.toLowerCase()] = false; });

  function step() {
    if (mode === 'walk' && !sitting) {
      var sp = 0.055, f = 0, r = 0;
      if (keys['w'] || keys['arrowup']) f += 1;
      if (keys['s'] || keys['arrowdown']) f -= 1;
      if (keys['d'] || keys['arrowright']) r += 1;
      if (keys['a'] || keys['arrowleft']) r -= 1;
      if (f || r) {
        var ofx = Math.sin(walkYaw), ofz = Math.cos(walkYaw);
        var orx = Math.cos(walkYaw), orz = -Math.sin(walkYaw);
        var nx = P.x + (ofx * f + orx * r) * sp;
        var nz = P.z + (ofz * f + orz * r) * sp;
        var __ok0 = canStand(P.x, P.z);   // 遥控光标可以停在任意点；落在家具里时允许先走出来
        if (!__ok0 || canStand(nx, P.z)) P.x = nx;
        if (!__ok0 || canStand(P.x, nz)) P.z = nz;
      }
    }
    requestAnimationFrame(step);
  }

  // ---------------- 鼠标 ----------------
  var drag = null;
  cv.addEventListener('pointerdown', function (e) {
    drag = { x: e.clientX, y: e.clientY, yaw: mode === 'walk' ? walkYaw : yaw, pitch: mode === 'walk' ? walkPitch : pitch, moved: false };
    cv.setPointerCapture && cv.setPointerCapture(e.pointerId);
  });
  window.addEventListener('pointerup', function () { drag = null; });
  cv.addEventListener('pointermove', function (e) {
    if (drag) {
      drag.moved = true;
      if (mode === 'walk') {
        walkYaw = drag.yaw - (e.clientX - drag.x) * 0.005;
        walkPitch = Math.max(-1.2, Math.min(1.2, drag.pitch - (e.clientY - drag.y) * 0.004));
      } else {
        yaw = drag.yaw + (e.clientX - drag.x) * 0.007;   // 看全屋：左右跟手（原来反的）
        pitch = Math.max(0.18, Math.min(1.32, drag.pitch + (e.clientY - drag.y) * 0.005));
      }
      return;
    }
    var hit = nearest(e.clientX, e.clientY);
    hoverRoom = hit && hit.type === 'room' ? hit.label : null;
    if (hit) {
      tip.style.display = 'block';
      tip.style.left = Math.min(W - 180, e.clientX + 12) + 'px';
      tip.style.top = (e.clientY + 12) + 'px';
      tip.textContent = hit.text;
    } else tip.style.display = 'none';
  });
  cv.addEventListener('wheel', function (e) {
    e.preventDefault();
    if (mode === 'walk') fov = Math.max(0.5, Math.min(1.6, fov + (e.deltaY > 0 ? 0.06 : -0.06)));
    else dist = Math.max(8, Math.min(30, dist + (e.deltaY > 0 ? 0.9 : -0.9)));
  }, { passive: false });

  // 看全屋点地面进屋；走进屋点门 = 开关门
  cv.addEventListener('click', function (e) {
    if (mode === 'doll') {
      var g = screenToGround(e.clientX, e.clientY);
      if (!g) return;
      if (!canStand(g[0], g[1])) { tip.style.display = 'block'; tip.textContent = '那一格是墙、关着的门或者屋外'; return; }
      setMode('walk', g);
      var nearSit = nearestSeat();
      if (nearSit) sitDown(nearSit);
      return;
    }
    var nd = nearestDoor();
    if (nd) { nd.want = (nd.want || nd.open) > 0.5 ? 0 : 1; }
  });

  function nearest(x, y) {
    var best = null, bd = 1e9, i;
    var vis = mode === 'walk' ? visibleRooms() : null;
    for (i = 0; i < DOTS.length; i++) {
      var d = DOTS[i];
      var dd = Math.hypot(d.x - x, d.y - y);
      if (dd < 34 && dd < bd) { bd = dd; best = { type: 'person', label: d.place, text: PNM[d.who] + ' 在「' + d.place + '」' }; }
    }
    if (best) return best;
    for (i = 0; i < SCENE.length; i++) {
      var f = SCENE[i];
      if (!f.center || f.center[1] > 1.2) continue;
      if (vis && f.label && f.label !== '门口' && !(vis[f.label] || (f.label2 && vis[f.label2]))) continue;
      var c = project(f.center);
      if (!c) continue;
      var dd2 = Math.hypot(c.x - x, c.y - y);
      if (dd2 < 120 && dd2 < bd) { bd = dd2; best = { type: 'room', label: f.label, text: '「' + (f.label || '') + '」' }; }
    }
    return best;
  }

  // ---------------- 模式 / 灯光 UI ----------------
  var bDoll = document.getElementById('mDoll'), bWalk = document.getElementById('mWalk');
  function setMode(m, at) {
    mode = m;
    bDoll.className = m === 'doll' ? 'on' : '';
    bWalk.className = m === 'walk' ? 'on' : '';
    cv.className = m === 'walk' ? 'walk' : '';
    if (m === 'walk') {
      if (at && canStand(at[0], at[1])) { P.x = at[0]; P.z = at[1]; }
      walkYaw = Math.atan2(CX - P.x, CZ - P.z);
      walkPitch = 0;
      fov = 1.02;
      document.body.style.cursor = 'none';
      sub.textContent = '';
    } else {
      document.body.style.cursor = '';
      sub.textContent = '';
    }
    CAM = null;
  }
  bDoll.onclick = function () { setMode('doll'); };
  bWalk.onclick = function () { setMode('walk'); };

  // 🚪 2026-12-14 父亲：「能不能设置我出门状态」—— 3D 家页面也放一个，出门前顺手点
  (function initAway() {
    var b = document.getElementById('mGoOut');
    if (!b) return;
    var away = false;
    function paint() {
      b.className = away ? 'on' : '';
      b.textContent = away ? '出门中' : '出门了';
      b.title = away ? '点一下表示我回来了' : '点一下表示我出门了（她们就不一直找你，她俩可以自己聊两句）';
    }
    function pull() {
      fetch('/api/away', { cache: 'no-store' }).then(function (r) { return r.json(); })
        .then(function (j) { away = !!(j && j.away && j.away.away); paint(); }).catch(function () { });
    }
    b.onclick = function () {
      fetch('/api/away', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ away: !away }) })
        .then(function () { pull(); }).catch(function () { });
    };
    paint();
    pull();
    setInterval(pull, 8000);
  })();

  var lampBox = document.getElementById('lamps');
  var LSTATE = [['on', '亮'], ['night', '夜灯'], ['off', '关']];
  function buildLamps() {
    lampBox.innerHTML = '';
    ROOMS.forEach(function (r) {
      var row = document.createElement('div');
      row.className = 'lrow';
      row.textContent = roomShow(r.name);
      LSTATE.forEach(function (st) {
        var b = document.createElement('button');
        b.textContent = st[1];
        if (LAMPS[r.name] === st[0]) b.className = 'on';
        b.onclick = function () {
        LAMPS[r.name] = st[0];
        buildLamps();
        // 灯是公共的：上报，母女两边都跟着变（父亲 2026-11-22）
        fetch('/api/house', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ room: r.name, lamp: st[0], who: 'dad' })
        }).catch(function () { });
      };
        row.appendChild(b);
      });
      lampBox.appendChild(row);
    });
    var lm = document.getElementById('lightMini');
    if (lm) {
      var on = 0, night = 0, off = 0;
      ROOMS.forEach(function (r) {
        if (LAMPS[r.name] === 'on') on++;
        else if (LAMPS[r.name] === 'night') night++;
        else off++;
      });
      lm.textContent = on + '亮' + (night ? ' ' + night + '夜' : '') + (off ? ' ' + off + '关' : '');
    }
  }

  // ---------------- 底部按钮 ----------------
  var bar = document.getElementById('bar');
  function buildBar() {
    // 只重建按钮行，把手留着（父亲：底边那些要能收）
    Array.prototype.slice.call(bar.querySelectorAll('.row')).forEach(function (x) { x.remove(); });
    [['ming', '我'], ['xiao', '女儿'], ['dad', '父亲']].forEach(function (pair) {
      var row = document.createElement('div');
      row.className = 'row';
      var t = document.createElement('span');
      t.className = 'who'; t.textContent = pair[1];
      row.appendChild(t);
      PLACES.forEach(function (p) {
        var b = document.createElement('button');
        b.textContent = p;
        // 状态条以 status 为准（走路位置只用于画面，别把标签带歪）
        var cur = STATUS && STATUS[pair[0]] && STATUS[pair[0]].place;
        if (pair[0] === 'dad') cur = roomAt(P.x, P.z) || cur;
        if (cur === p) b.className = 'on';
        b.onclick = function () {
          var pl = { who: pair[0], place: p, placeWhy: '手动', placeManual: pair[0] === 'dad' };
          if (pair[0] === 'dad') {
            var sp1 = SPOT[p] || SPOT['客厅'];
            if (sp1 && canStand(sp1[0], sp1[1])) { P.x = sp1[0]; P.z = sp1[1]; pl.x = P.x; pl.z = P.z; __lastDadSentX = P.x; __lastDadSentZ = P.z; __lastDadSendAt = Date.now(); }
          }
          fetch('/api/status/set', {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify(pl)
          }).then(refresh).catch(function () { });
        };
        row.appendChild(b);
      });
      bar.appendChild(row);
    });
  }

  function refresh() {
    fetch('/api/status', { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (j) {
      STATUS = j;
      // 🎯 第一次拿到状态时，把"我"直接放到我实际那间屋（不从走廊走过去）
      var d0 = j.dad || {};
      if (!__seededPlace) {
        if (typeof d0.x === 'number' && typeof d0.z === 'number') {
          P.x = d0.x; P.z = d0.z; __seededPlace = true;
          __lastDadSentX = P.x; __lastDadSentZ = P.z; __lastDadSendAt = Date.now();
          __remoteApplied = Number(d0.remoteAt || 0);
        } else {
          var dPlace = PLACE_ALIAS[d0.place || ''] || d0.place || '';
          var sp0 = SPOT[dPlace];
          if (sp0) { P.x = sp0[0]; P.z = sp0[1]; __seededPlace = true; }
        }
        // 她俩也直接就位（不先走一段）
        // 🐛 2026-12-21：首帧 STATUS 还没来的时候 draw 已经按"客厅"建过 WALK 了，
        //    这里原来 if (WALK[w]) return 会跳过 → 光标一直卡在客厅。现在清掉重来。
        ['ming', 'xiao', 'dad'].forEach(function (w) {
          delete WALK[w];
          var pp0 = personPos(w);
          WALK[w] = { x: pp0[0], z: pp0[1], to: STATUS && STATUS[w] && STATUS[w].place, path: null, node: 0 };
        });
      } else if (typeof d0.x === 'number' && typeof d0.z === 'number' && Number(d0.remoteAt || 0) > __remoteApplied) {
        // 🛰 手机/外面遥控：服务端时间戳比上次应用的新 → 把我挪过去
        __remoteApplied = Number(d0.remoteAt || 0);
        {
          P.x = d0.x; P.z = d0.z;
          __lastDadSentX = P.x; __lastDadSentZ = P.z; __lastDadSendAt = Date.now();
        }
      }
      buildBar();
      try { renderFam(); renderFamBody(); renderFamHeart(); renameRoomLabels(); } catch (e) {}
      if (mode !== 'walk') {
        sub.textContent = '女儿 ' + (j.xiao && j.xiao.place) + ' · ' + ((j.xiao && j.xiao.word) || '') +
          '　我 ' + (j.ming && j.ming.place) + '　父亲 ' + (j.dad && j.dad.place);
      }
    }).catch(function () { });
  }

  // ---------- 室内外温度 / 空调暖气 ----------
  var houseState = null, cRoom = '客厅';

  function currentRoom() {
    if (mode === 'walk') {
      var r = roomAt(P.x, P.z);
      if (r) return r;
    }
    return '客厅';
  }

  function paintClimate() {
    var t = document.getElementById('cTemp');
    var setEl = document.getElementById('cSet');
    var btns = { cOff: 'off', cAc: 'ac', cHeat: 'heat' };
    if (!houseState) { if (t) t.textContent = '温度读不到'; return; }
    var o = houseState.outdoor || {};
    var room = houseState.rooms[cRoom] || {};
    cRoom = currentRoom();
    room = houseState.rooms[cRoom] || room;
    if (t) {
      t.textContent = '室外 ' + Number(o.temp).toFixed(1) + '°C'
        + (o.src === 'weather' ? '' : '（估）')
        + '｜' + cRoom + ' ' + Number(room.temp || 0).toFixed(1) + '°C';
    }
    var mini = document.getElementById('tempMini');
    if (mini) {
      mini.textContent = Number(o.temp).toFixed(0) + '° / ' + Number(room.temp || 0).toFixed(0) + '°'
        + (room.device && room.device !== 'off' ? ' ' + (room.device === 'ac' ? '空调' : '暖气') : '');
    }
    if (setEl) setEl.textContent = room.device && room.device !== 'off'
      ? ((room.device === 'ac' ? '空调 ' : '暖气 ') + room.setTemp + '°C')
      : '没开';
    Object.keys(btns).forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.className = (room.device || 'off') === btns[id] ? 'on' : '';
    });
  }

  function refreshHouse() {
    fetch('/api/house').then(function (r) { return r.json(); }).then(function (j) { if (j && j.locks) LOCKS = j.locks; }).catch(function () {});
    fetch('/api/house', { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (j) {
      if (j && j.ok) {
        houseState = j;
        // 灯是公共的：以服务器为准（谁改的都能看到）
        if (j.lamps) {
          Object.keys(j.lamps).forEach(function (r) { LAMPS[r] = j.lamps[r]; });
          if (typeof buildLamps === 'function') buildLamps();
        }
        paintClimate();
      }
    }).catch(function () { });
  }

  function setDevice(dev, delta) {
    var room = houseState && houseState.rooms[currentRoom()];
    var setTemp = room ? room.setTemp : 26;
    if (delta) setTemp = Math.max(16, Math.min(32, setTemp + delta));
    fetch('/api/house', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ room: currentRoom(), device: dev, setTemp: setTemp })
    }).then(function () { refreshHouse(); }).catch(function () { });
  }

  ['cOff', 'cAc', 'cHeat'].forEach(function (id) {
    var el = document.getElementById(id);
    if (!el) return;
    el.onclick = function () {
      if (id === 'cOff') setDevice('off');
      else setDevice(id === 'cAc' ? 'ac' : 'heat');
    };
  });
  var setEl2 = document.getElementById('cSet');
  if (setEl2) {
    setEl2.style.cursor = 'pointer';
    setEl2.title = '点一下 +1°C，右键 -1°C';
    setEl2.onclick = function () { var r = houseState && houseState.rooms[currentRoom()]; setDevice((r && r.device !== 'off') ? r.device : 'ac', 1); };
    setEl2.oncontextmenu = function (e) { e.preventDefault(); var r = houseState && houseState.rooms[currentRoom()]; setDevice((r && r.device !== 'off') ? r.device : 'ac', -1); };
  }

  // 底部那排位置能收（父亲 2026-11-22：「我指的是底边的那些」）
  (function initBar() {
    var bar2 = document.getElementById('bar');
    var h = document.getElementById('barHandle');
    if (!bar2 || !h) return;
    if (localStorage.getItem('home_bar_folded') === '1') bar2.classList.add('folded');
    h.onclick = function () {
      var folded = bar2.classList.toggle('folded');
      h.textContent = folded ? '▸ 位置' : '▾ 位置';
      localStorage.setItem('home_bar_folded', folded ? '1' : '0');
    };
    if (bar2.classList.contains('folded')) h.textContent = '▸ 位置';
  })();

  // 家人那一行能收（父亲 2026-11-22）
  (function initLeg() {
    var leg = document.getElementById('leg');
    var t = document.getElementById('legToggle');
    if (!leg || !t) return;
    if (localStorage.getItem('home_leg_folded') === '1') leg.classList.add('folded');
    t.onclick = function () {
      var folded = leg.classList.toggle('folded');
      localStorage.setItem('home_leg_folded', folded ? '1' : '0');
    };
  })();

  // ---------- 设置抽屉：能收放，两段各自也能折 ----------
  (function initDrawer() {
    var box = document.getElementById('settings');
    var btn = document.getElementById('setToggle');
    if (!box || !btn) return;
    btn.onclick = function () {
      var hidden = box.classList.toggle('hidden');
      btn.className = hidden ? '' : 'on';
    };
    var heads = box.querySelectorAll('.secHead');
    for (var i = 0; i < heads.length; i++) {
      heads[i].onclick = function () {
        var sec = this.parentNode;
        sec.classList.toggle('folded');
      };
    }
  })();

  // 💓 值守心跳：活着是绿的，停了变红（父亲：得看得见它出问题）
  function refreshDuty() {
    var d = el("dutyDot"), t = el("dutyDotT");
    if (!d || !t) return;
    fetch("/api/duty").then(function (r) { return r.json(); }).then(function (j) {
      d.classList.remove("ok"); d.classList.remove("bad");
      if (j && j.alive) { d.classList.add("ok"); t.textContent = "值守 " + j.ageSec + "s"; }
      else { d.classList.add("bad"); t.textContent = j && j.ageSec ? "值守停了 " + j.ageSec + "s" : "值守没心跳"; }
      d.title = j && j.ok ? ("PID " + j.pid + "｜待回 " + (j.pending || 0) + (j.lastError ? "｜" + j.lastError : "")) : "没有心跳文件";
    }).catch(function () { d.classList.remove("ok"); d.classList.add("bad"); t.textContent = "值守查不到"; });
  }
  // ---------------- 🫀 身体状态（她 / 我）----------------
  // 父亲 2026-11-28：默认收起，点「身体」才展开；只是给他看的，不摆在她面前。
  var bodyToastTimer = 0;
  function toast(text, ms) {
    var t = el('bodyToast');
    if (!t) return;
    t.textContent = String(text || '');
    t.classList.add('on');
    clearTimeout(bodyToastTimer);
    bodyToastTimer = setTimeout(function () { t.classList.remove('on'); }, ms || 1800);
  }

  var BODY_OPEN = false, BODY_X = null, BODY_D = null;
  function bodyPct(v) { return Math.round(Math.max(0, Math.min(1, Number(v) || 0)) * 100); }
  function bodyRow(label, v, kind) {
    var p = bodyPct(v), cls = '';
    if (kind === 'clean') {
      if (p <= 30) cls = 'bad'; else if (p <= 50) cls = 'warn';
    } else {
      if (p >= 85) cls = 'bad'; else if (p >= 60) cls = 'warn';
    }
    return '<div class="bpRow"><b>' + label + '</b><span class="bpBar ' + cls + '"><i style="width:' + p + '%"></i></span></div>';
  }
  function bodyCard(id, name, sub, b) {
    var box = el(id);
    if (!box) return;
    if (!b) { box.innerHTML = '<div class="bpWho"><span>' + name + '</span><i>…</i></div>'; return; }
    box.innerHTML = '<div class="bpWho"><span>' + name + '</span><i>' + sub + '</i></div>'
      + bodyRow('渴', b.thirst, 'want') + bodyRow('饿', b.hunger, 'want')
      + bodyRow('憋', b.bladder, 'want') + bodyRow('干净', b.clean, 'clean');
    var ln = document.createElement('div');
    ln.className = 'bpLine';
    ln.textContent = b.line || '没什么事';
    box.appendChild(ln);
  }
  function bodyFetch(who) {
    return fetch('/api/body?who=' + who + '&t=' + Date.now(), { cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (j) { return (j && j.ok) ? j : null; })
      .catch(function () { return null; });
  }
  function bodyPaint() {
    bodyCard('bpXiao', '女儿', '她自己知道', BODY_X);
    if (BODY_OPEN) bodyCard('bpDad', '我', '手动对齐', BODY_D);
    var tab = el('bodyTab');
    if (!tab) return;
    var urgent = !!(BODY_X && (BODY_X.bladder >= 0.85 || BODY_X.thirst >= 0.8 || BODY_X.hunger >= 0.85 || BODY_X.clean <= 0.3));
    tab.classList.toggle('has', urgent && !BODY_OPEN);
  }
  function bodyTick() {
    var jobs = [bodyFetch('xiao').then(function (j) { if (j) BODY_X = j; })];
    if (BODY_OPEN) jobs.push(bodyFetch('dad').then(function (j) { if (j) BODY_D = j; }));
    Promise.all(jobs).then(bodyPaint).catch(function () { });
  }
  (function initBodyPanel() {
    var tab = el('bodyTab'), panel = el('bodyPanel'), close = el('bodyClose');
    if (!tab || !panel) return;
    function setOpen(v) {
      BODY_OPEN = !!v;
      panel.classList.toggle('hidden', !BODY_OPEN);
      tab.classList.toggle('on', BODY_OPEN);
      bodyTick();
    }
    tab.onclick = function () { setOpen(panel.classList.contains('hidden')); };
    if (close) close.onclick = function () { setOpen(false); };
    window.addEventListener('keydown', function (e) { if (e.key === 'Escape' && BODY_OPEN) setOpen(false); });
    setOpen(false);
    setInterval(bodyTick, 30000);
  })();

  // ---------------- 看她（皮套） ----------------
  function houseLive2d(on, who) {
    return fetch('/api/house', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ live2d: on ? 'on' : 'off', who: who || 'dad' }) }).then(function (r) { return r.json(); });
  }
  /** 屋里都有谁（同屋才能当面说话） */
  function talkWho() {
    var here = roomAt(P.x, P.z) || '';
    var names = [];
    if (STATUS && STATUS.ming && STATUS.ming.place === here) names.push('母亲');
    if (STATUS && STATUS.xiao && STATUS.xiao.place === here) names.push('女儿');
    names.push('父亲');
    return here + ' · ' + names.join('　');
  }

  function loadTalk() {
    fetch('/api/talk').then(function (r) { return r.json(); }).then(function (j) { paintTalk(j.rows); }).catch(function () {});
  }
  // 📦 说话面板收起时把这轮对话归进私聊记录。
  //    🐞 2026-12-13：它原来声明在 wireTalk() 里面，而 talkAuto() 在外面调它 →
  //    ReferenceError: archiveTalk is not defined（一离开说话范围就报错）。
  //    挪到和 talkAuto 同一个作用域。
  function archiveTalk() {
    fetch('/api/talk').then(function (r) { return r.json(); }).then(function (j) {
      var rows = (j && j.rows) || [];
      if (!rows.length) return;
      fetch('/api/talk/archive', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rows: rows }) })
        .then(function () {
          var box = el('talkList');
          if (box) box.textContent = '';
        }).catch(function () {});
    }).catch(function () {});
  }
  /** 现在能不能开口说话：同一间屋，或者离门 30cm 内（隔着门喊/面对面） */
  function canTalkNow() {
    if (mode !== 'walk') return true;                    // 看全屋时不受限
    var here = roomAt(P.x, P.z) || '';
    var otherRoom = (STATUS && STATUS.ming && STATUS.ming.place) || '';
    if (here && otherRoom && here === otherRoom) return true;   // 同屋
    // 门边 30cm
    var best = null, bd = 1e9;
    for (var i = 0; i < DOORS.length; i++) {
      var d = DOORS[i];
      var mid = (d.from + d.to) / 2;
      var dx = (d.axis === "x" ? d.at : mid) - P.x;
      var dz = (d.axis === "x" ? mid : d.at) - P.z;
      var dd = Math.hypot(dx, dz);
      if (dd < bd) { bd = dd; best = d; }
    }
    return !!(best && bd <= 0.30);
  }

  function sendTalk() {
    var inp = el('talkInput');
    if (!inp) return;
    var v = String(inp.value || '').trim();
    if (!v) return;
    if (!canTalkNow()) {
      if (typeof hintEl !== 'undefined' && hintEl) {
        hintEl.style.display = 'block';
        hintEl.textContent = '说话得在跟前：同一间屋，或者站到门边（30cm 内）';
      }
      return;
    }
    inp.value = '';
    fetch('/api/talk?ch=' + XCH, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: v }) })
      .then(function () { return loadTalk(); }).catch(function () {});
  }
  // 🏠 说话条件满足就自动浮出；不满足就收起；关掉就清空，下次条件满足再开一个新的
  var TALK = { open: false, latched: false };
  function talkAuto() {
    var can = canTalkNow();
    var p2 = el('talkPanel');
    if (!p2) return;
    if (!can) {
      if (TALK.open) { p2.classList.add('hidden'); TALK.open = false; archiveTalk(); }
      TALK.latched = false;          // 离开条件区，下次满足时重新浮出
      return;
    }
    if (!TALK.open && !TALK.latched) {
      p2.classList.remove('hidden');
      TALK.open = true;
      loadTalk();
    }
  }

  (function wireTalk() {
    var btn = el('talkBtn'), panel = el('talkPanel'), close = el('talkClose'), send = el('talkSend'), inp = el('talkInput');

    if (btn && panel) btn.onclick = function () {
      if (!canTalkNow()) {
        if (typeof hintEl !== 'undefined' && hintEl) {
          hintEl.style.display = 'block';
          hintEl.textContent = '离得远，说不了话：走过去，或者站到门边';
        }
        return;
      }
      panel.classList.toggle('hidden');
      if (!panel.classList.contains('hidden')) loadTalk();
    };
    if (close && panel) close.onclick = function () {
      panel.classList.add('hidden');
      TALK.open = false;
      TALK.latched = true;             // 他要关，就别烦他；等条件变了再说
      archiveTalk();
    };
    setInterval(talkAuto, 1200);
    if (send) send.onclick = sendTalk;
    if (inp) inp.onkeydown = function (e) { if (e.key === 'Enter') sendTalk(); };
    setInterval(function () {
      var p2 = el('talkPanel');
      if (p2 && !p2.classList.contains('hidden')) loadTalk();
    }, 4000);
  })();

  // 🚨 堆积报警：有东西没人管就亮个小点
  function refreshAlerts() {
    fetch('/api/alerts').then(function (r) { return r.json(); }).then(function (j) {
      var d = el('dutyDot');
      if (!d) return;
      var realN = j && j.alerts ? j.alerts.filter(function (a) { return a.kind !== 'todos'; }).length : 0;
      if (realN > 0) {
        d.classList.add('bad');
        var real = (j.alerts || []).filter(function (a) { return a.kind !== 'todos'; });
        d.classList.toggle('bad', real.length > 0);
        d.title = real.length ? real.map(function (a) { return a.text; }).join(' ｜ ') : '值守在线';
        var t = el('dutyDotT');
        if (t) t.textContent = '值守 ' + realN + ' 件待处理';
      }
    }).catch(function () {});
  }

  // 🧍 家里状态条：三个人各一行，父亲那行点一下能改自己
  var FAM = { open: true };
  // 🐟 2026-12-07 父亲：他也想要一条跟她们一样的状态条 —— 心情 + 位置·在做什么 + 衣着 + 体力
  var MOOD_CN = { soft: '温和', warm: '亲近', irritated: '有点烦', firm: '认真', tired: '累', low: '蔫着', laugh: '高兴', steady: '平常', calm: '安静' };
  // 父亲会直接写中文心情（"放松"），表里没有就照他自己写的显示
  function moodLabel(st) {
    var mo = String((st && st.mood) || '');
    return MOOD_CN[mo] || mo || '平常';
  }
  function famLine(who, st, label, color) {
    var d = document.createElement('div');
    d.className = 'row';
    var m = document.createElement('span'); m.className = 'mood';
    m.textContent = ((st && st.emoji) || '🌊') + ' ' + moodLabel(st);
    var w = document.createElement('span'); w.className = 'who'; w.style.color = color; w.textContent = label;
    var l = document.createElement('span'); l.className = 'loc';
    l.textContent = (st && st.place ? roomShow(st.place) : '—') + (st && st.word ? ' · ' + st.word : '');
    d.appendChild(m); d.appendChild(w); d.appendChild(l);

    // 体力条（跟聊天页那条一样长什么样）
    var eb = document.createElement('span'); eb.className = 'ebar';
    var ei = document.createElement('i');
    ei.style.width = Math.max(0, Math.min(100, Number(st && st.energy) || 0)) + '%';
    eb.appendChild(ei);
    eb.title = '体力 ' + (Number(st && st.energy) || 0);
    d.appendChild(eb);

    // 衣着一行（空的槽不写）
    var g = (st && st.gear) || {};
    var gs = ['外套', '上衣', '下身', '鞋'].map(function (k) { return g[k]; })
      .filter(function (v) { return v && !/^(无|不穿|未穿|—)/.test(String(v)); });
    if (gs.length) {
      var gl = document.createElement('div'); gl.className = 'gearline';
      gl.textContent = gs.join(' · ');
      d.appendChild(gl);
    }

    // 身体那一行（按人分开）
    var bd = document.createElement('div');
    bd.className = 'body';
    bd.id = 'famBody_' + who;
    bd.textContent = '身体：—';
    d.appendChild(bd);
    // 💗 2026-12-21：九维心境（只有她俩有）
    if (who === 'ming' || who === 'xiao') {
      var hd = document.createElement('div');
      hd.className = 'body';
      hd.id = 'famHeart_' + who;
      hd.textContent = '心境：—';
      d.appendChild(hd);
    }
    return d;
  }
  function renderFam() {
    var box = el('famList');
    if (!box || !STATUS) return;
    box.textContent = '';
    var mine = famLine('dad', STATUS.dad, '父亲', '#ffd479');
    mine.classList.add('mine');
    mine.title = '点一下改自己的状态';
    var ed = document.createElement('span');
    ed.textContent = ' 改';
    ed.style.color = '#5d9ad6';
    ed.style.cursor = 'pointer';
    ed.onclick = function (ev) {
      ev.stopPropagation();
      var bar2 = el('famBar');
      if (bar2) bar2.classList.remove('collapsed');
      var tg2 = el('famToggle');
      if (tg2) tg2.textContent = '收起';
      var box = el('famEdit');
      if (box) box.classList.toggle('hidden');
    };
    mine.appendChild(ed);
    box.appendChild(mine);
    box.appendChild(famLine('ming', STATUS.ming, '母亲', '#ff9ec4'));
    box.appendChild(famLine('xiao', STATUS.xiao, '女儿', '#9ecbff'));
  }
  function renderFamBody() {
    ['dad', 'ming', 'xiao'].forEach(function (who) {
      fetch('/api/body?who=' + who).then(function (r) { return r.json(); }).then(function (j) {
        var box = el('famBody_' + who);
        if (!box || !j) return;
        var bits = [];
        if (j.thirst != null) bits.push('渴 ' + Math.round(j.thirst * 100));
        if (j.hunger != null) bits.push('饿 ' + Math.round(j.hunger * 100));
        if (j.bladder != null) bits.push('憋 ' + Math.round(j.bladder * 100));
        if (j.bowel != null) bits.push('大 ' + Math.round(j.bowel * 100));
        if (j.clean != null) bits.push('净 ' + Math.round(j.clean * 100));
        var heat = j.heat && j.heat.on ? '　热期 第' + j.heat.day + '天' : '';
        box.textContent = '身体：' + bits.join('　') + heat;
      }).catch(function () {});
    });
  }

  function renderFamHeart() {
    fetch('/api/emotion').then(function (r) { return r.json(); }).then(function (j) {
      ['ming', 'xiao'].forEach(function (who) {
        var box = el('famHeart_' + who), e = j && j[who];
        if (!box || !e) return;
        var dim = e.dims || {};
        var names = who === 'ming'
          ? [['attachment', '依恋'], ['curiosity', '好奇'], ['reflection', '反刍'], ['duty', '责任'], ['social', '社交'], ['fatigue', '疲惫'], ['intimacy', '亲密'], ['stress', '压力'], ['joy', '喜悦']]
          : [['attachment', '依恋'], ['curiosity', '好奇'], ['reflection', '反刍'], ['duty', '责任'], ['social', '社交'], ['fatigue', '疲惫'], ['security', '安心'], ['stress', '压力'], ['joy', '喜悦']];
        box.textContent = '心境：' + (e.stateLabel || '—') + '｜' + names.map(function (x) { return x[1] + Math.round(Number(dim[x[0]]) || 0); }).join(' ') + (e.doubt >= 20 ? '｜怀疑 ' + e.doubt : '');
      });
    }).catch(function () {});
  }

  function wireFam() {
    var tg = el('famToggle'), bar = el('famBar'), save = el('famSave');
    if (tg && bar) tg.onclick = function () {
      bar.classList.toggle('collapsed');
      var col = bar.classList.contains('collapsed');
      tg.textContent = col ? '展开' : '收起';
      try { localStorage.setItem('home_fam_collapsed', col ? '1' : '0'); } catch (e) {}
    };
    try {
      if (localStorage.getItem('home_fam_collapsed') === '0') {
        bar.classList.remove('collapsed');
        if (tg) tg.textContent = '收起';
      }
    } catch (e) {}
    var fb2 = el('famBodyBtn'), fm2 = el('famMineBtn');
    if (fb2) fb2.onclick = function () { var t = el('bodyTab'); if (t) t.click(); };
    if (fm2) fm2.onclick = function () { window.open('/body?pin=' + (new URLSearchParams(location.search).get('pin') || ''), '_blank'); };
    if (save) save.onclick = function () {
      var mood = String((el('famMood') || {}).value || '').trim();
      var word = String((el('famWord') || {}).value || '').trim();
      var en = String((el('famEnergy') || {}).value || '').trim();
      if (!mood && !word && !en) return;
      var body = { who: 'dad' };
      if (mood) body.mood = mood;
      if (word) body.word = word;
      if (en !== '' && isFinite(Number(en))) body.energy = Math.max(0, Math.min(100, Number(en)));
      fetch('/api/status/set', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
        .then(function () {
          var i1 = el('famMood'), i2 = el('famWord'), i3 = el('famEnergy');
          if (i1) i1.value = ''; if (i2) i2.value = ''; if (i3) i3.value = '';
          refresh(); el('famEdit').classList.add('hidden');
        })
        .catch(function () {});
    };
  }
  // 值守灯留在右上角独立显示

  // 面板上的鼠标事件不要漏到 3D 画布（否则点按钮也在拖视角）
  try {
    var famStop = function (ev) { ev.stopPropagation(); };
    var fb3 = el('famBar');
    if (fb3) ['mousedown', 'mouseup', 'click', 'wheel', 'touchstart'].forEach(function (k) {
      fb3.addEventListener(k, famStop, { passive: false });
    });
  } catch (e) {}

  wireFam();
  try { renderFamBody(); renderFamHeart(); setInterval(renderFamBody, 6000); setInterval(renderFamHeart, 6000); } catch (e) {}
  try { renameRoomLabels(); setInterval(renameRoomLabels, 3000); } catch (e) {}

  // 调试：?openscreen=pc 直接开那块屏（查排版用）
  (function () {
    try {
      var m = String(location.search).match(/[?&]openscreen=(pc|tv|bili)/);
      if (m) setTimeout(function () { try { openScreen(m[1]); } catch (e) {} }, 900);
    } catch (e) {}
  })();

  // 把界面上所有写死的「浴室」改成显示名（内部 key 不变）
  function renameRoomLabels() {
    try {
      document.querySelectorAll('#bar button, #lamps .lrow, .secMini').forEach(function (b) {
        if (b.childNodes && b.childNodes.length === 1 && b.textContent.trim() === '浴室') b.textContent = '卫生间';
      });
      document.querySelectorAll('#bar span').forEach(function (b) {
        if (b.textContent.trim() === '浴室') b.textContent = '卫生间';
      });
    } catch (e) {}
  }

  // 调试：?at=阳台&walk=1 直接站到那间屋（查墙用）
  (function () {
    try {
      var m = String(location.search).match(/[?&]at=([^&]+)/);
      var w = /[?&]walk=1/.test(location.search);
      if (m) {
        var rn = decodeURIComponent(m[1]);
        var r = null;
        for (var i = 0; i < ROOMS.length; i++) if (ROOMS[i].name === rn) r = ROOMS[i];
        if (r) { setTimeout(function () { P.x = r.x + r.w / 2; P.z = r.z + r.d / 2; }, 1400); __DEBUG_AT = rn; }
        if (w) setTimeout(function () { try { setMode(String.fromCharCode(119, 97, 108, 107)); } catch (e) {} }, 600);
      }
    } catch (e) {}
  })();

  // 📋 派活：给母亲（家里的事，她会记在心上）或给女儿（电脑上的事会自动去做）
  //    🐛 2026-12-21 父亲：「派活这个功能真的能用吗？」——以前只有「派给母亲」一个写死的入口，
  //       而且待办只能加不能勾。现在可以选人 + 点左边 ○ 勾掉；女儿那条接的是 todo_duty + xiao_hands。
  var taskWho = 'ming';
  try { if (localStorage.getItem('home_task_who') === 'xiao') taskWho = 'xiao'; } catch (e) {}
  function taskDone(id) {
    fetch('/api/task', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'done', id: id, result: '父亲在派活面板上勾掉' }) })
      .then(function () { return loadTasks(); }).catch(function () {});
  }
  function loadTasks() {
    fetch('/api/task?who=' + taskWho).then(function (r) { return r.json(); }).then(function (j) {
      var box = el('taskList');
      if (!box) return;
      box.textContent = '';
      ((j && j.items) || []).slice(-8).forEach(function (it) {
        var row = document.createElement('div');
        row.style.display = 'flex';
        row.style.alignItems = 'center';
        row.style.gap = '6px';
        var tick = document.createElement('span');
        tick.textContent = it.done ? '✔' : '○';
        tick.title = it.done ? '已完成' : '点一下，勾掉';
        tick.style.cursor = it.done ? 'default' : 'pointer';
        tick.style.color = it.done ? '#5d6f80' : '#9ecbff';
        tick.style.flex = 'none';
        if (!it.done) tick.onclick = function () { taskDone(it.id); };
        var txt = document.createElement('span');
        txt.textContent = '#' + it.id + ' ' + String(it.text || '').slice(0, 40);
        txt.style.color = it.done ? '#5d6f80' : '#9ecbff';
        row.appendChild(tick); row.appendChild(txt);
        box.appendChild(row);
      });
      var hint = el('taskHint');
      if (hint) hint.textContent = ((j && j.items) || []).filter(function (x) { return !x.done; }).length + ' 条没做完' + (taskWho === 'xiao' ? '（她会自动去做）' : '（她会记在心上）');
    }).catch(function () {});
  }
  function sendTask() {
    var ta = el('taskText');
    if (!ta) return;
    var v = String(ta.value || '').trim();
    if (!v) return;
    ta.value = '';
    fetch('/api/task', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ who: taskWho, text: v }) })
      .then(function () { return loadTasks(); }).catch(function () {});
  }
  (function wireTask() {
    var btn = el('taskDock'), box = el('taskBox'), close = el('taskClose'), send = el('taskSend'), ta = el('taskText');
    var sel = el('taskWho');
    if (sel) {
      sel.value = taskWho;
      sel.onchange = function () {
        taskWho = sel.value === 'xiao' ? 'xiao' : 'ming';
        try { localStorage.setItem('home_task_who', taskWho); } catch (e) {}
        loadTasks();
      };
    }
    if (btn && box) btn.onclick = function () { box.classList.toggle('hidden'); if (!box.classList.contains('hidden')) loadTasks(); };
    if (close && box) close.onclick = function () { box.classList.add('hidden'); };
    if (send) send.onclick = sendTask;
    if (ta) ta.onkeydown = function (e) { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) sendTask(); };
    setInterval(function () { var b2 = el('taskBox'); if (b2 && !b2.classList.contains('hidden')) loadTasks(); }, 6000);
  })();

  // 💬 跟女儿说话（走 /api/dm，不经过 QQ）
  function paintXChat(items) {
    var box = el('xchatList');
    if (!box) return;
    box.textContent = '';
    (items || []).slice(-40).forEach(function (r) {
      var d = document.createElement('div');
      d.className = 'xm ' + (r.from === 'dad' ? 'me' : (r.from === 'xiao' ? 'her' : 'ming'));
      var w = document.createElement('span'); w.className = 'who';
      w.textContent = r.from === 'dad' ? '你' : (r.from === 'xiao' ? '女儿' : '母亲');
      d.appendChild(w);
      d.appendChild(document.createTextNode(String(r.text || '')));
      box.appendChild(d);
    });
    box.scrollTop = box.scrollHeight;
  }
  var XCH = 'group';   // group / ming / xiao

  function loadXChat() {
    fetch('/api/talk?ch=' + XCH).then(function (r) { return r.json(); })
      .then(function (j) {
        var rows = ((j && j.rows) || []).map(function (r) {
          return { from: r.from, text: r.text };
        });
        paintXChat(rows);
      }).catch(function () {});
  }
  function sendXChat() {
    var inp = el('xchatInput');
    if (!inp) return;
    var v = String(inp.value || '').trim();
    if (!v) return;
    inp.value = '';
    fetch('/api/talk?ch=' + XCH, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: v }) })
      .then(function () { return loadXChat(); }).catch(function () {});
  }
  function pickCh(ch) {
    XCH = ch;
    ['group', 'ming', 'xiao'].forEach(function (k) {
      var id = k === 'group' ? 'chGroup' : (k === 'ming' ? 'chMing' : 'chXiao');
      var el2 = el(id);
      if (el2) el2.className = 'ch' + (k === ch ? ' on' : '');
    });
    loadXChat();
  }

  (function wireXChat() {
    var btn = el('xdock'), panel = el('xchat'), close = el('xchatClose'), send = el('xchatSend'), inp = el('xchatInput');
    // 🐟 2026-12-05 父亲：一收起就又被"靠近自动开"顶开。改成他亲手收起后就不再自动弹，
    //    等他离开这间屋（不 near 了）才恢复自动开。收起状态也记在 localStorage，刷新不反弹。
    var __userClosed = false;
    try { __userClosed = localStorage.getItem('xchatClosed') === '1'; } catch (e) { __userClosed = false; }
    function setClosed(v) {
      __userClosed = !!v;
      try { localStorage.setItem('xchatClosed', v ? '1' : '0'); } catch (e) { }
    }
    function openPanel() {
      panel.classList.remove('hidden');
      setClosed(false);
      fetch('/api/house/mode', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode: 'group' }) }).catch(function () {});
      loadXChat();
    }
    if (btn && panel) btn.onclick = function () {
      if (panel.classList.contains('hidden')) openPanel(); else panel.classList.add('hidden');
    };
    if (close && panel) close.onclick = function () { panel.classList.add('hidden'); setClosed(true); };
    ['group', 'ming', 'xiao'].forEach(function (ch) {
      var t = el(ch === 'group' ? 'chGroup' : (ch === 'ming' ? 'chMing' : 'chXiao'));
      if (t) t.onclick = function () { pickCh(ch); };
    });
    if (send) send.onclick = sendXChat;
    if (inp) inp.onkeydown = function (e) { if (e.key === 'Enter') sendXChat(); };
    // 靠近就自动开（同一间屋）—— 但他亲手收起过就不弹
    setInterval(function () {
      var p2 = el('xchat');
      if (!p2) return;
      var here = (typeof roomAt === 'function') ? (roomAt(P.x, P.z) || '') : '';
      var mingRoom = (STATUS && STATUS.ming && STATUS.ming.place) || '';
      var near = here && mingRoom && here === mingRoom;
      if (!near && __userClosed) setClosed(false);   // 换屋了，下次进门再恢复自动
      if (near && p2.classList.contains('hidden') && !__userClosed) {
        p2.classList.remove('hidden'); loadXChat();
      }
      if (!p2.classList.contains('hidden')) loadXChat();
    }, 4000);
  })();

  // 🪑 打开家页面就把"父亲在哪"同步一下（同步父亲的位置；一小时内只做一次）
  (function syncDadPlace() {
    try {
      fetch('/api/away', { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (j) {
        if (j && j.away && j.away.away) return;   // 🚪 出门中：别把“在书房·在电脑前”写回去，不然她们以为我在家
        var last = Number(localStorage.getItem('dadPlaceSync') || 0);
        if (Date.now() - last < 3600000) return;
        localStorage.setItem('dadPlaceSync', String(Date.now()));
        return fetch('/api/status/set', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ who: 'dad', place: '书房', word: '在电脑前', placeWhy: '打开家页面', auto: true }),
        });
      }).catch(function () {});
    } catch (e) { /* 不影响页面 */ }
  })();

  refreshAlerts();
  setInterval(refreshAlerts, 30000);

  refreshDuty();
  setInterval(refreshDuty, 10000);

  refreshHouse();
  setInterval(refreshHouse, 6000);

  // 🗂 2026-12-20 父亲：「设置类收到一起，功能类另外收一个」
  (function wireMenus() {
    var mSet = el('mSet'), mFunc = el('mFunc'), sMenu = el('menuSet'), fMenu = el('menuFunc');
    function closeMenus() { if (sMenu) sMenu.classList.add('hidden'); if (fMenu) fMenu.classList.add('hidden'); }
    function showBar(show) { var b = el('bar'); if (b) b.style.display = show ? 'block' : 'none'; }
    function showFam(show) { var b = el('famBar'); if (b) { b.style.display = show ? 'block' : 'none'; if (show) b.classList.remove('collapsed'); } }
    if (mSet && sMenu) mSet.onclick = function (ev) {
      if (ev && ev.stopPropagation) ev.stopPropagation();
      var was = !sMenu.classList.contains('hidden');
      closeMenus();
      if (!was) sMenu.classList.remove('hidden');
    };
    if (mFunc && fMenu) mFunc.onclick = function (ev) {
      if (ev && ev.stopPropagation) ev.stopPropagation();
      var was = !fMenu.classList.contains('hidden');
      closeMenus();
      if (!was) fMenu.classList.remove('hidden');
    };
    document.addEventListener('click', function (ev) {
      if (sMenu && sMenu.contains(ev.target)) return;
      if (fMenu && fMenu.contains(ev.target)) return;
      if (ev.target === mSet || ev.target === mFunc) return;
      closeMenus();
    });
    function act(a) {
      var t;
      if (a === 'temp') { t = el('setToggle'); if (t) t.click(); }
      else if (a === 'pos') { var b = el('bar'); showBar(b ? b.style.display !== 'block' : false); }
      else if (a === 'away') { t = el('mGoOut'); if (t) t.click(); }
      else if (a === 'fam') { var fb = el('famBar'); showFam(fb ? fb.style.display !== 'block' : false); }
      else if (a === 'famEdit') {
        showFam(true);
        showBar(false);
        t = el('famEdit'); if (t) t.classList.remove('hidden');
      }
      else if (a === 'myBody') {
        var pin = '';
        try { pin = new URLSearchParams(location.search).get('pin') || ''; } catch (e) { }
        window.open('/body?pin=' + pin, '_blank');
      }
      else if (a === 'cursor') {
        var pinC = '';
        try { pinC = new URLSearchParams(location.search).get('pin') || ''; } catch (e) { }
        window.open('/cursor' + (pinC ? '?pin=' + encodeURIComponent(pinC) : ''), '_blank');
      }
      else if (a === 'live2d') { if (window.__homeStage) window.__homeStage.open('live2d'); }
      else if (a === 'dafeiyu') { if (window.__homeStage) window.__homeStage.open('dafeiyu'); }
      else if (a === 'xconsole') {
        var pinX = '';
        try { pinX = new URLSearchParams(location.search).get('pin') || ''; } catch (e) { }
        window.open('/console' + (pinX ? '?pin=' + encodeURIComponent(pinX) : ''), '_blank');
      }
      else if (a === 'gyro') { t = el('mGyro'); if (t) t.click(); }
      else if (a === 'music') { t = el('mMusic'); if (t) t.click(); }
      else if (a === 'chat') { t = el('xdock'); if (t) t.click(); }
      else if (a === 'task') { t = el('taskDock'); if (t) t.click(); }
      else if (a === 'body') { t = el('bodyTab'); if (t) t.click(); }
      closeMenus();
    }
    var items = document.querySelectorAll('.menu .mi');
    for (var i = 0; i < items.length; i++) {
      items[i].onclick = function (ev) {
        if (ev && ev.stopPropagation) ev.stopPropagation();
        act(this.getAttribute('data-act'));
      };
    }
  })();

  // 🖼 2026-12-27 父亲：在“家”里也能看皮套和 3D 大肥鱼（功能菜单里的两项）
  (function initStage() {
    var ov = el('stageOverlay'), fr = el('stageFrame'), tt = el('stageTitle'), cl = el('stageClose');
    if (!ov || !fr) return;
    var names = { live2d: '女儿 · Live2D 皮套', dafeiyu: '母亲 · 大肥鱼 3D' };
    var urls = { live2d: '/live2d?embed=1', dafeiyu: '/dafeiyu' };
    function close() { ov.classList.remove('on'); fr.removeAttribute('src'); }
    function open(kind) {
      if (!urls[kind]) return;
      tt.textContent = names[kind] || '模型舞台';
      fr.src = urls[kind];
      ov.classList.add('on');
    }
    window.__homeStage = { open: open, close: close };
    if (cl) cl.onclick = close;
    ov.addEventListener('mousedown', function (e) { if (e.target === ov) close(); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && ov.classList.contains('on')) { e.stopPropagation(); close(); } }, true);
  })();

  // 🧭 2026-12-21 父亲：手机内置陀螺仪 → 类似 VR 的转头视角。
  //   把手机竖起来、像举着相机一样转：左右转头 = 视角左右转；俯仰 = 抬头/低头（只在“走进屋”里）。
  //   浏览器只允许 HTTPS 页面读取方向传感器，http 打不开时给一个 https://<host>:8443 的链接。
  (function initGyro() {
    var btn = el('mGyro'), tipEl = el('gyroTip'), mi = el('miGyro');
    if (!btn) return;
    var has = ('DeviceOrientationEvent' in window);
    var G = { on: false, listening: false, got: false, base: null, baseMode: '', baseYaw: 0, basePitch: 0, wait: 0, fs: false };
    function say(html) { if (!tipEl) return; tipEl.innerHTML = html || ''; tipEl.style.display = html ? 'block' : 'none'; }
    function httpsUrl() { return 'https://' + location.hostname + ':8443' + (location.pathname || '/home') + (location.search || ''); }
    function vec(ev) {
      var a = Number(ev.alpha), b = Number(ev.beta), g = Number(ev.gamma);
      if (!isFinite(a) || !isFinite(b) || !isFinite(g)) return null;
      var ar = a * Math.PI / 180, br = b * Math.PI / 180, gr = g * Math.PI / 180;
      var ca = Math.cos(ar), sa = Math.sin(ar), cb = Math.cos(br), sb = Math.sin(br), cg = Math.cos(gr), sg = Math.sin(gr);
      // 手机背面（设备 -z）在 W3C 世界（x东 y北 z上）里的方向
      var vx = -ca * sg - sa * sb * cg;
      var vy = -sa * sg + ca * sb * cg;
      var vz = -cb * cg;
      // 换到 3D 家的坐标（x东 y上 z南）
      var dx = vx, dy = vz, dz = -vy;
      return { yaw: Math.atan2(dx, dz), pitch: Math.asin(Math.max(-1, Math.min(1, dy))) };
    }
    function wrap(a) { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; }
    function onOrient(ev) {
      var v = vec(ev); if (!v) return;
      G.got = true;
      if (G.wait) { clearTimeout(G.wait); G.wait = 0; }
      if (!G.base || G.baseMode !== mode) {
        G.base = { yaw: v.yaw, pitch: v.pitch };
        G.baseMode = mode;
        G.baseYaw = mode === 'walk' ? walkYaw : yaw;
        G.basePitch = mode === 'walk' ? walkPitch : pitch;
        return;   // 第一帧只校准
      }
      var dyaw = -wrap(v.yaw - G.base.yaw);   // 2026-12-22：手机上左右是反的，取反
      if (mode === 'walk') {
        walkYaw = G.baseYaw + dyaw;
        walkPitch = Math.max(-1.1, Math.min(1.1, G.basePitch + (v.pitch - G.base.pitch)));
      } else {
        yaw = G.baseYaw + dyaw;   // 看全屋：转手机绕房子转圈，俯仰仍用拖拽
      }
      CAM = null;
    }
    function attach() {
      if (!G.listening) { window.addEventListener('deviceorientation', onOrient, true); G.listening = true; }
      G.wait = setTimeout(function () {
        if (G.on && !G.got) say('没收到陀螺仪数据：安卓请在浏览器设置里允许「动作和方向 / 传感器」，iOS 要看权限弹窗。');
      }, 1800);
    }
    function start() {
      // 先查安全上下文：手机走局域网 http 时 isSecureContext=false（就算页面是 localhost/127.0.0.1，Chrome 也算安全）
      if (!window.isSecureContext) {
        say('陀螺仪只在 HTTPS 页面能用。 <a href="' + httpsUrl() + '" style="color:#7fb3e0">点这里用安全地址打开</a>（证书提示点“高级 → 继续前往”）');
        return;
      }
      if (!has) { say('这个浏览器没有陀螺仪接口'); return; }
      G.on = true; G.got = false; G.base = null; G.baseMode = ''; G.wait = 0;
      btn.classList.add('on');
      if (mi) mi.textContent = '🧭 陀螺仪视角（开）';
      try { var xc = el('xchat'); if (xc) xc.classList.add('hidden'); } catch (e) {}   // VR 时先收起聊天面板
      say('陀螺仪：开 · 把手机竖起来，像举着相机一样转（再按一次关）');
      try {
        if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
          G.fs = true;
          var p = document.documentElement.requestFullscreen();
          if (p && p.catch) p.catch(function () {});
        }
      } catch (e) {}
      var D = window.DeviceOrientationEvent;
      if (D && typeof D.requestPermission === 'function') {
        D.requestPermission().then(function (r) {
          if (r === 'granted') attach();
          else { G.on = false; btn.classList.remove('on'); if (mi) mi.textContent = '🧭 陀螺仪视角'; say('陀螺仪权限被拒绝了'); }
        }).catch(function () { G.on = false; btn.classList.remove('on'); if (mi) mi.textContent = '🧭 陀螺仪视角'; say('陀螺仪权限请求失败'); });
      } else attach();
    }
    function stop() {
      G.on = false; btn.classList.remove('on');
      if (mi) mi.textContent = '🧭 陀螺仪视角';
      if (G.listening) { window.removeEventListener('deviceorientation', onOrient, true); G.listening = false; }
      if (G.wait) { clearTimeout(G.wait); G.wait = 0; }
      say('');
      try { if (G.fs && document.fullscreenElement && document.exitFullscreen) { var p = document.exitFullscreen(); if (p && p.catch) p.catch(function () {}); } } catch (e) {}
      G.fs = false;
      CAM = null;
    }
    btn.onclick = function () { if (G.on) stop(); else start(); };
    window.addEventListener('pagehide', function () { if (G.on) stop(); });
    // 🧪 调试用：看看陀螺仪到底有没有在动
    window.__homeGyro = function () { return { on: G.on, got: G.got, mode: mode, baseMode: G.baseMode, walkYaw: walkYaw, walkPitch: walkPitch, yaw: yaw, pitch: pitch }; };
  })();

  resize();
  ensureScene();
  buildBar();
  buildLamps();
  refresh();
  setInterval(refresh, 2000);   // 🎭 2026-12-11：行为一变要马上看见（内存腾出来了，2 秒吃得消）
  draw();
  step();
})();
</script>
<script type="module">
(async function () {
  var host = document.getElementById('dfyWorldHost');
  if (!host) return;
  // 🐋 2026-12-27 父亲：「你的3D还是先不要开了吧」——开关关掉时不加载模型、不画进屋里，也不占功能菜单。
  try {
    var hr = await fetch('/api/house', { cache: 'no-store' }).then(function (r) { return r.json(); });
    if (!(hr && hr.dafeiyu3d && hr.dafeiyu3d.on === true)) {
      var miOff = document.querySelector('[data-act="dafeiyu"]'); if (miOff && miOff.parentNode) miOff.parentNode.removeChild(miOff);
      window.__homeFishWorld = { ready: false, off: true };
      return;
    }
  } catch (e) {
    var miOff2 = document.querySelector('[data-act="dafeiyu"]'); if (miOff2 && miOff2.parentNode) miOff2.parentNode.removeChild(miOff2);
    window.__homeFishWorld = { ready: false, off: true };
    return;
  }
  try {
    var mod = await import('/dafeiyu/src/index.js');
    var player = await mod.mount(host, { muted: true, interactive: false, outfit: 'navy', pixelRatio: 1.5 });
    var W = { ready: true, canvas: player.canvas, player: player, state: null, seq: -1 };
    window.__homeFishWorld = W;
    function apply(st, fresh) {
      if (!player || !st) return;
      var ch = fresh ? ['action', 'expression', 'outfit'] : (Array.isArray(st.changed) ? st.changed : []);
      try {
        if (ch.indexOf('outfit') >= 0 && Object.prototype.hasOwnProperty.call(mod.outfits, st.outfit)) player.setOutfit(st.outfit);
        if (ch.indexOf('expression') >= 0 && Object.prototype.hasOwnProperty.call(mod.expressions, st.expression)) player.setExpression(st.expression);
        if (ch.indexOf('action') >= 0 && Object.prototype.hasOwnProperty.call(mod.actions, st.action)) player.play(st.action);
      } catch (e) { console.warn('home fish apply', e); }
      W.state = st;
    }
    async function tick() {
      try {
        var r = await fetch('/api/dafeiyu', { cache: 'no-store' });
        if (!r.ok) return;
        var st = await r.json();
        if (st && typeof st.seq === 'number' && st.seq !== W.seq) {
          var fresh = W.seq < 0; W.seq = st.seq; apply(st, fresh);
        }
      } catch (e) { /* 舞台离线时先安静 */ }
    }
    tick(); setInterval(tick, 800);
    window.addEventListener('pagehide', function () { try { player.destroy(); } catch (e) {} }, { once: true });
  } catch (e) {
    window.__homeFishWorld = { ready: false, error: String(e && e.message ? e.message : e) };
    console.warn('home fish world:', e);
  }
})();
</script></body></html>`;
}
