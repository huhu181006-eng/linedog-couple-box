// 线条小狗恋爱日记 v2.0 · 预设扭蛋池、独立插画兑换券与 50 件恋爱小事

export const LEGACY_DOG_MAP = {
  hug: "assets/dogs/hug-hold.gif",
  happy: "assets/dogs/wag-tail.gif",
  ask: "assets/dogs/tilt-head.gif",
  dance: "assets/dogs/disco.gif",
  excited: "assets/dogs/celebrate.gif",
  love: "assets/dogs/love-you.gif",
  heart: "assets/dogs/blow-heart.gif",
  wave: "assets/dogs/howdy.gif",
  sad1: "assets/dogs/daze.gif",
  sad2: "assets/dogs/phone.gif",
  sad3: "assets/dogs/tug-you.gif",
  sad5: "assets/dogs/look-window.gif",
  sad6: "assets/dogs/lying-flat.gif",
};

export function resolveDogSrc(imgOrPath) {
  const s = String(imgOrPath || "").trim();
  if (!s) return "assets/dogs/snuggle.gif";
  if (s.startsWith("assets/")) return s;
  if (LEGACY_DOG_MAP[s]) return LEGACY_DOG_MAP[s];
  return `assets/dogs/${s.replace(/\.gif$/i, "")}.gif`;
}

// 16 张互不重复的记忆本手账贴纸
export const MEMORY_STICKER_SLUGS = [
  "snuggle",
  "walk-together",
  "piggyback",
  "hold-rose",
  "blow-heart",
  "eat-noodle",
  "eat-cake",
  "drive",
  "firework",
  "cheers",
  "play-piano",
  "spin-spin",
  "lucky",
  "angel",
  "tilt-head",
  "tug-you",
];

// 10 张互不重复的扭蛋开奖庆祝动图
export const GACHA_CELEBRATE_SLUGS = [
  "celebrate",
  "disco",
  "cheers",
  "clap",
  "somersault",
  "spin-spin",
  "take-off",
  "lucky",
  "yay",
  "appear",
];

export const COUPON_DOG_CHOICES = [
  { slug: "pat-head", label: "摸头按摩" },
  { slug: "drink-coffee", label: "奶茶咖啡" },
  { slug: "will-be-ok", label: "抱抱和好" },
  { slug: "eat-noodle", label: "吃顿大餐" },
  { slug: "play-game", label: "陪玩选片" },
  { slug: "proud", label: "听我的券" },
  { slug: "gift-flower", label: "送束鲜花" },
  { slug: "mop-floor", label: "包揽家务" },
  { slug: "piggyback", label: "接送背你" },
  { slug: "gift-you", label: "神秘礼物" },
];

export const DEFAULT_GACHA_POOLS = {
  food: {
    name: "🍜 今天吃什么",
    items: [
      "沸腾红油火锅 🍲",
      "滋滋炭火烤肉 🥩",
      "三文鱼日料寿司 🍣",
      "浓郁骨汤麻辣烫 🍢",
      "快乐肥宅汉堡炸鸡 🍔",
      "热乎乎云南过桥米线 🍜",
      "酸辣开胃螺蛳粉 🌶️",
      "韩式芝士部队锅 🧀",
      "广式点心茶餐厅 🥟",
      "一起逛菜市场自己下厨 🍳",
      "泰式冬阴功咖喱饭 🍛",
      "披萨配冰可乐之夜 🍕",
    ],
  },
  date: {
    name: "🎡 周末去哪玩",
    items: [
      "去拍一组搞笑人生四格 📸",
      "牵手逛超市买满一车零食 🛒",
      "找家治愈猫咖柴犬店撸毛孩子 🐾",
      "看一场深夜电影配爆米花 🍿",
      "傍晚骑单车去追日落晚风 🚲",
      "窝在沙发盖一条毯子打双人游戏 🎮",
      "去宜家假装布置未来的小家 🛋️",
      "公园草坪野餐晒太阳发呆 🧺",
      "去电玩城抓娃娃比赛投篮 🕹️",
      "一起拼一套乐高或做手工陶艺 🎨",
    ],
  },
  chore: {
    name: "🧹 家务谁来干",
    items: [
      "小白负责，做完奖励亲亲一口 🤍",
      "小金毛全包，表现好加鸡腿 💛",
      "石头剪刀布三局两胜决定 ✌️",
      "两个人一起边听歌边十分钟搞定 🎵",
      "今天全员放假！点外卖/明天再说 🎉",
      "谁先笑出来谁去干 🤭",
    ],
  },
  dare: {
    name: "💌 恋爱小冒险",
    items: [
      "深情对视 15 秒，谁先笑谁请喝奶茶 👀",
      "认真夸出对方最近超可爱的 3 个瞬间 🌟",
      "给对方来一套 3 分钟专业肩颈按摩 💆",
      "发一条语音大声说三遍「超级喜欢你」🎤",
      "翻出相册里第一张合照一起回忆当时 📱",
      "无条件答应对方一个不过分的小要求 👑",
      "抱在一起贴贴充能整整 30 秒 🤗",
      "模仿线条小狗摇尾巴哄对方开心 🐶",
    ],
  },
};

// 6 张默认兑换券分别配备 6 张完全不同的线条小狗动图！
export const DEFAULT_COUPONS = [
  {
    id: "cp-massage",
    dogSlug: "pat-head",
    icon: "💆",
    title: "肩颈按摩 20 分钟券",
    desc: "累了随时出示此券，本小狗立刻提供五星级捏肩捶背服务，绝不敷衍！",
    from: "A",
    isScratch: false,
    scratched: true,
    used: false,
    usedAt: null,
    usedBy: null,
    createdAt: 1733900001000,
    updatedAt: 1733900001000,
  },
  {
    id: "cp-milktea",
    dogSlug: "drink-coffee",
    icon: "🧋",
    title: "全糖去冰奶茶召唤券",
    desc: "无论何时何地，凭此券可立刻召唤一杯你指定口味的快乐奶茶～",
    from: "B",
    isScratch: false,
    scratched: true,
    used: false,
    usedAt: null,
    usedBy: null,
    createdAt: 1733900002000,
    updatedAt: 1733900002000,
  },
  {
    id: "cp-hugpeace",
    dogSlug: "will-be-ok",
    icon: "🛡️",
    title: "免生闷气 · 先抱抱和好券",
    desc: "隐藏王牌券！吵架拌嘴时亮出此券，双方暂停讲道理，先抱紧 1 分钟再好好说 💕",
    from: "A",
    isScratch: true,
    scratched: false,
    used: false,
    usedAt: null,
    usedBy: null,
    createdAt: 1733900003000,
    updatedAt: 1733900003000,
  },
  {
    id: "cp-feast",
    dogSlug: "eat-noodle",
    icon: "🍽️",
    title: "钦点大餐买单券",
    desc: "今晚吃什么你说了算，本小狗乖乖买单外加剥虾夹菜一条龙服务！",
    from: "B",
    isScratch: true,
    scratched: false,
    used: false,
    usedAt: null,
    usedBy: null,
    createdAt: 1733900004000,
    updatedAt: 1733900004000,
  },
  {
    id: "cp-movie",
    dogSlug: "play-game",
    icon: "🎬",
    title: "周末电影绝对选片券",
    desc: "不管多冷门或多甜腻的片子，对方都要全程认真陪看外加准备零食！",
    from: "A",
    isScratch: false,
    scratched: true,
    used: false,
    usedAt: null,
    usedBy: null,
    createdAt: 1733900005000,
    updatedAt: 1733900005000,
  },
  {
    id: "cp-boss",
    dogSlug: "proud",
    icon: "👑",
    title: "今日听我的 · 小狗乖乖券",
    desc: "稀有隐藏款！限期一天内，你的话就是圣旨，小狗全程乖巧说“好嘞” 🐾",
    from: "B",
    isScratch: true,
    scratched: false,
    used: false,
    usedAt: null,
    usedBy: null,
    createdAt: 1733900006000,
    updatedAt: 1733900006000,
  },
];

export const CHECKLIST_CATEGORIES = [
  { id: "all", label: "全部" },
  { id: "daily", label: "🍽️ 烟火日常" },
  { id: "date", label: "🌇 浪漫约会" },
  { id: "trip", label: "✈️ 一起出发" },
  { id: "home", label: "🏠 温馨小窝" },
  { id: "custom", label: "✨ 专属愿望" },
];

export const DEFAULT_CHECKLIST = [
  { id: "t01", cat: "daily", text: "牵手逛一次菜市场，买菜回来做一顿晚饭" },
  { id: "t02", cat: "daily", text: "穿同一色系或情侣装出门压马路" },
  { id: "t03", cat: "daily", text: "在寒风天里分吃一个热乎乎的烤红薯" },
  { id: "t04", cat: "daily", text: "互相给对方吹一次头发" },
  { id: "t05", cat: "daily", text: "逛超市推着购物车买满满一车爱吃的零食" },
  { id: "t06", cat: "daily", text: "分享同一副耳机听同一首歌散步" },
  { id: "t07", cat: "daily", text: "给对方剥一整盘虾或螃蟹" },
  { id: "t08", cat: "daily", text: "下雨天共撑一把小伞慢慢走回家" },
  { id: "t09", cat: "daily", text: "在深夜偷偷点一次炸鸡烧烤夜宵" },
  { id: "t10", cat: "daily", text: "用线条小狗表情包斗图超过 20 个回合" },
  { id: "t11", cat: "daily", text: "生病或不舒服时守在身边照顾对方" },
  { id: "t12", cat: "daily", text: "给对方挑选一份意想不到的日常小礼物" },
  { id: "t13", cat: "daily", text: "喝同一杯奶茶的左右两口" },
  { id: "t14", cat: "date", text: "一起拍一组搞怪又可爱的人生四格照片" },
  { id: "t15", cat: "date", text: "看一场午夜场电影，散场后牵手走空荡的街" },
  { id: "t16", cat: "date", text: "一起去游乐园坐摩天轮或旋转木马" },
  { id: "t17", cat: "date", text: "在烟花绽放或跨年倒数时拥抱彼此" },
  { id: "t18", cat: "date", text: "手写一封真情实感的情书念给对方听" },
  { id: "t19", cat: "date", text: "一起去电玩城抓一次娃娃" },
  { id: "t20", cat: "date", text: "找个好天气去公园草坪野餐晒太阳" },
  { id: "t21", cat: "date", text: "去手工店一起做戒指、陶艺或涂石膏娃娃" },
  { id: "t22", cat: "date", text: "一起看一场期待已久的演唱会或音乐节" },
  { id: "t23", cat: "date", text: "在纪念日吃一顿有仪式感的烛光晚餐" },
  { id: "t24", cat: "date", text: "一起去宠物咖啡馆撸小狗小猫" },
  { id: "t25", cat: "date", text: "骑着共享单车迎着晚风追一次橘子味日落" },
  { id: "t26", cat: "date", text: "在初雪天或海边写下两个人的名字" },
  { id: "t27", cat: "trip", text: "来一场说走就走的双人短途旅行" },
  { id: "t28", cat: "trip", text: "一起早起看一次海边或山顶的日出" },
  { id: "t29", cat: "trip", text: "坐高铁或飞机靠窗挨着肩膀睡着" },
  { id: "t30", cat: "trip", text: "在陌生的城市不看导航随便走走找小店吃" },
  { id: "t31", cat: "trip", text: "一起去海边踩浪花、捡贝壳" },
  { id: "t32", cat: "trip", text: "逛一次热闹的夜市小吃街从街头吃到街尾" },
  { id: "t33", cat: "trip", text: "在旅行地寄一张写满悄悄话的明信片回家" },
  { id: "t34", cat: "trip", text: "一起去爬一次山，互相打气登顶" },
  { id: "t35", cat: "trip", text: "住一次看得到风景的民宿或露营看星星" },
  { id: "t36", cat: "trip", text: "重回你们第一次约会或刚认识的地方打卡" },
  { id: "t37", cat: "trip", text: "拍一段属于两个人的旅行 Vlog 短视频" },
  { id: "t38", cat: "trip", text: "一起逛一次博物馆、水族馆或动物园" },
  { id: "t39", cat: "home", text: "周末窝在沙发盖同一条毯子追完一部剧" },
  { id: "t40", cat: "home", text: "合作通关一款双人联机小游戏（如双人成行）" },
  { id: "t41", cat: "home", text: "一起去宜家畅想和挑选未来小家的家具" },
  { id: "t42", cat: "home", text: "合作拼完一幅大拼图或一套积木" },
  { id: "t43", cat: "home", text: "用手机换上配套的情侣壁纸或线条小狗头像" },
  { id: "t44", cat: "home", text: "把两个人的合照打印出来贴成一面小小的照片墙" },
  { id: "t45", cat: "home", text: "关掉灯聊一次天南地北的深夜真心话" },
  { id: "t46", cat: "home", text: "一起烤一次曲奇饼干或做一份甜品" },
  { id: "t47", cat: "home", text: "给对方敷一次面膜并拍下搞笑丑照" },
  { id: "t48", cat: "home", text: "吵架后当天拥抱和好，绝不隔夜冷战" },
  { id: "t49", cat: "home", text: "一起存一笔小小的「恋爱旅行心愿基金」" },
  { id: "t50", cat: "home", text: "在未来的某一天，真正养一只属于我们的小狗 🐶" },
];

export function getLoveRank(doneCount, totalCount) {
  const ratio = totalCount > 0 ? doneCount / totalCount : 0;
  if (doneCount === 0) return { icon: "🐾", title: "初遇摇尾小奶狗", nextHint: "勾选第 1 件小事开启手账吧！" };
  if (ratio < 0.2) return { icon: "🦴", title: "贴贴热恋小狗", nextHint: "继续打卡解锁更多甜蜜印记～" };
  if (ratio < 0.5) return { icon: "🎀", title: "满分默契汪汪队", nextHint: "已经一起攒下好多回忆啦！" };
  if (ratio < 0.85) return { icon: "🌟", title: "双向奔赴灵魂小狗", nextHint: "离通关整本恋爱手账越来越近！" };
  return { icon: "👑", title: "宇宙第一甜小狗眷侣", nextHint: "未来的每一页都要继续一起写！" };
}
