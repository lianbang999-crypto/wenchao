// 繁体校正自检：node tools/check-trad.js
// 一、已知用例逐条核对（多数是真在站上错过的句子，守住别再错回去）；
// 二、全部篇目跑一遍，确认转换前后逐字等长（划线、朗读、分段转换都靠这一点）；
// 三、加参数可看某字在全站的转法：node tools/check-trad.js 云 30
const fs = require('fs'), path = require('path'), vm = require('vm');
const SITE = path.join(__dirname, '..', 'site');
const box = { console };
box.window = box; box.self = box; box.globalThis = box;
box.document = {}; box.WeakMap = WeakMap; box.Map = Map;
vm.createContext(box);
for (const f of ['opencc.js', 'trad.js', 't2s.js']) vm.runInContext(fs.readFileSync(path.join(SITE, 'js', f), 'utf8'), box);
const cc = box.OpenCC.Converter({ from: 'cn', to: 'tw' });
const conv = (s) => box.WenchaoTrad.fixTrad(s, cc(s));

const CASES = `
经云|經云
古德云|古德云
彻悟禅师云|徹悟禪師云
师云：庭前柏树子|師云：庭前柏樹子
云雾缭绕|雲霧繚繞
云栖法汇|雲棲法匯
慈云忏主|慈雲懺主
虚云老和尚|虛雲老和尚
聂云台居士|聶雲臺居士
余谓此论甚善|余謂此論甚善
余常谓欲得|余常謂欲得
其余诸事|其餘諸事
积善之家必有余庆|積善之家必有餘慶
余峙莲居士|余峙蓮居士
只此一法|只此一法
这就是只要肯念|這就是只要肯念
一只鸡|一隻雞
发愿往生|發願往生
当须发菩提心|當須發菩提心
剃发出家|剃髮出家
千钧一发|千鈞一髮
舍此则无术矣|捨此則無術矣
舍利|舍利
王舍城|王舍城
取舍|取捨
取和舍都不对|取和捨都不對
单复修持|單複修持
布施|布施
赞净土超胜|讚淨土超勝
胡同|衚衕
流布中外|流布中外
阎罗老子斗争|閻羅老子鬥爭
一斗米|一斗米
辛丑年|辛丑年
乾隆年间|乾隆年間
干净|乾淨
才干|才幹
若干|若干
闲邪存诚|閑邪存誠
谛闲法师|諦閑法師
闲谈|閒談
万历年间|萬曆年間
历史|歷史
农历|農曆
范古农居士|范古農居士
范围|範圍
钟楼|鐘樓
钟爱|鍾愛
五谷丰登|五穀豐登
山谷|山谷
制度|制度
缝制|縫製
赞佛偈|讚佛偈
并为助念|並為助念
并州|并州
不准剃度|不准剃度
回向往生|迴向往生
复冒善甫居士书|復冒善甫居士書
复露园居士书|復露園居士書
复邓伯诚居士书|復鄧伯誠居士書
参赞化育|參贊化育
取舍|取捨
舍报安详|捨報安詳
舍宅为寺|捨宅為寺
维系人心|維繫人心
此系于僧界为然|此係於僧界為然
干戈|干戈
晒干|曬乾
占据|佔據
天台宗|天台宗
于五台山创刻|於五臺山創刻
辟谷|辟穀
云谷禅师|雲谷禪師
几案|几案
只身|隻身
灵岩山寺|靈巖山寺
叹未曾有|歎未曾有
感叹|感嘆
真迹|真蹟
本迹|本跡
【制法】为末|【製法】為末
轮回|輪迴
一心向往|一心嚮往
侥幸|僥倖
于归|于歸
于此|於此
皇后|皇后
几天后|幾天後
咸得往生|咸得往生
咸淡|鹹淡
拘尸那城|拘尸那城
尸体|屍體
征兆|徵兆
征伐|征伐
抑郁|抑鬱
郁智朗居士|郁智朗居士
复郁智朗居士书|復郁智朗居士書
复次|復次
答复|答覆
重复|重複
尽自己本分|盡自己本分
尽早|儘早
关系|關係
系缚|繫縛
直系军阀|直系軍閥
占察经|占察經
景致|景致
念佛|念佛
周济|周濟
周年|週年
恶心发呕|噁心發嘔
外面包裹幻身|外面包裹幻身
南岳慧思禅师|南嶽慧思禪師
五岳四渎|五嶽四瀆
罪如岳耸渊深|罪如嶽聳淵深
岳飞的坟|岳飛的墳
复岳仙峤居士书|復岳仙嶠居士書
他岳父也皈依|他岳父也皈依
不远数千里来|不遠數千里來
几千里外写信|幾千里外寫信
这句话里面|這句話裡面
夏后之世|夏后之世
开水冲之|開水沖之
仰干三宝慈悲|仰干三寶慈悲
丰干饶舌|豐干饒舌
君子终日干干|君子終日乾乾
药店干木瓜|藥店乾木瓜
历代祖师|歷代祖師
大历年间|大曆年間
台宗止观|台宗止觀
天台智者|天台智者
五台山|五臺山
受命撰辟邪集|受命撰闢邪集
韩欧辟佛|韓歐闢佛
清废帝复辟|清廢帝復辟
辟支佛|辟支佛
生旦净丑|生旦淨丑
佛七坛中|佛七壇中
全仿佛经之口气|全仿佛經之口氣
依稀仿佛|依稀彷彿
负戟从征|負戟從征
入里托钵|入里托缽
面粉|麵粉`.trim().split('\n').map((l) => l.split('|'));

const bad = CASES.map(([s, want]) => [s, want, conv(s)]).filter(([, w, g]) => w !== g);
bad.forEach(([s, w, g]) => console.log(`   ✗ ${s} → ${g}（应为 ${w}）`));
console.log(`繁体用例 ${CASES.length} 条 → 不符 ${bad.length} 条`);

const { simp, variants } = box.WenchaoT2S;
const SEARCH = [['往生淨土', '往生净土'], ['印光大師', '印光大师'], ['臨終三大要', '临终三大要'], ['乾隆', '乾隆'], ['執著', '执著']];
const badS = SEARCH.filter(([t, s]) => simp(t) !== s);
if (!variants('乾淨').includes('干净')) badS.push(['乾淨', '干净']);
badS.forEach(([t, s]) => console.log(`   ✗ 搜索 ${t} → ${simp(t)}（应为 ${s}）`));
console.log(`繁体搜索用例 ${SEARCH.length + 1} 条 → 不符 ${badS.length} 条`);

const dir = path.join(SITE, 'data', 'articles');
const [, , ch, n] = process.argv;
let strs = 0, off = 0;
const seen = {};
const walk = (o) => {
  if (typeof o === 'string') {
    strs++;
    const t = conv(o);
    if (t.length !== o.length) off++;
    if (ch) for (let i = o.indexOf(ch); i >= 0; i = o.indexOf(ch, i + 1)) {
      const e = seen[t[i]] = seen[t[i]] || { n: 0, ex: [] };
      e.n++;
      if (e.ex.length < (+n || 20)) e.ex.push(o.slice(Math.max(0, i - 6), i) + '【' + t[i] + '】' + o.slice(i + 1, i + 7).replace(/\n/g, '/'));
    }
  } else if (o && typeof o === 'object') Object.values(o).forEach(walk);
};
fs.readdirSync(dir).forEach((f) => walk(JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))));
console.log(`全站 ${strs} 段文字 → 转换后不等长 ${off} 段`);
Object.keys(seen).forEach((k) => console.log(`\n${ch} → ${k}：${seen[k].n} 处\n` + seen[k].ex.map((x) => '   ' + x).join('\n')));
process.exit(bad.length || badS.length || off ? 1 : 0);
