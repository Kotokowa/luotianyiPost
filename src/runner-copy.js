const records = [
  ['新纪录，掌声响起来！', '小洛把耳机摘下来，想听得更清楚一点。'],
  ['刷新纪录啦！', '台下第一排，三朵小云挥着荧光棒。'],
  ['个人最佳，叮！', '计分牌的最后一位数字还在偷偷跳舞。'],
  ['破纪录，吃大餐！', '“老板，今天的醋要用奖杯装。”']
];

const finishes = [
  ['小洛的赛后采访', buns => buns ? `“吃了 ${buns} 个小笼包，还饿吗？”“有一点。”` : '“跑的时候在想什么？”“晚饭。”'],
  ['跑到尾奏啦', '最后一个音符，刚好落在鞋尖上。'],
  ['终点站，青草坡', '草地软乎乎的，躺成一个大字刚刚好。'],
  ['耳机里藏了什么？', '小洛说是伴奏，我怎么听见了肚子咕咕叫？'],
  ['收工，拍张合照！', '三、二、一……咦，谁的云朵挡住镜头啦？']
];

const notes = [
  '最高分只存在这个浏览器里，清除网站数据会丢失。',
  '这张榜单住在本机，换个浏览器就要从零起跑啦。',
  '浏览器记得你的最高分，清除网站数据后就会忘记。'
];

export function createResultWriter(random = Math.random) {
  let recordIndex = Math.floor(random() * records.length);
  let finishIndex = Math.floor(random() * finishes.length);
  let noteIndex = Math.floor(random() * notes.length);
  return ({ record, buns, saved }) => {
    const [title, line] = record ? records[recordIndex++ % records.length] : finishes[finishIndex++ % finishes.length];
    const text = typeof line === 'function' ? line(buns) : line;
    const note = saved ? notes[noteIndex++ % notes.length] : '浏览器无法保存最高分，关掉网页前记得留一份。';
    return { title, text, note };
  };
}
