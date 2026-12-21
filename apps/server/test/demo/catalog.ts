import {
  ACTIVE_CARD_SYSTEM,
  MAX_CARDS_PER_PACK,
  SEED_VERSION,
  SeedBundleSchema,
  type CardAppearance,
  type PackAppearance,
  type SeedBundle,
  type TouhouArchive,
} from '@hifuu/shared';
import type { portraits } from './art.js';

export const DEMO_GROUP = 'tsukiwatari-local-exhibition';
type Artist = keyof typeof portraits | 'blank';
type Member = [string, string, string, string];

const cast: Record<Artist, Member> = {
  cat: ['守夜', '替月亮值班的猫', '能把一句晚安延长到清晨', '一直在线。有人说它只是在充电。'],
  rabbit: [
    '白昼梦',
    '闹钟的第十三次来电',
    '在睡着以后代替所有人出席',
    '每晚准时在梦里签到，醒来发现群里多了两页会议纪要。',
  ],
  fish: ['洄游', '在已读与未读间游动的鱼', '在水面以下阅读整场对话', '潜水日数的统计从第一次上岸才开始。'],
  crane: ['折页', '负责投递昨日的纸鹤', '把所有省略号折成一封信', '找不到收件人的信件会在新月那天自己飞回来。'],
  lamp: ['灯下', '比人更早说晚安的灯', '为被撤回的消息保留一盏灯', '灯罩内侧记满了未发送的草稿。'],
  pig: ['群友', '误入合照的临时嘉宾', '在任何话题里都能找到吃的', '问它为什么在这里，它的回答是一张自己的照片。'],
  blank: ['无相', '未设置头像的某某', '把沉默压缩到一个字节', '有人在置顶消息下发现了一个空白签名。'],
};

type Piece = {
  author: Artist;
  commentaries: Required<NonNullable<TouhouArchive['commentaries']>>;
  filename?: string;
  name?: string;
  line: string;
  secret: string;
  rarity: 'E' | 'N' | 'H' | 'L';
  print?: CardAppearance;
  music?: boolean;
  media?: 'station' | 'ribbon';
  voices?: [Artist, string][];
  serial?: number;
  time?: string;
};

const works: Piece[] = [
  {
    author: 'cat',
    commentaries: {
      hifuu: '「你看，北斗已经转过半圈了。」\n「那句晚安还在输入中呢。」',
      akyuu: '每至子时，必先道别。其后发言之多，足够另立一卷。',
      omikujiFortune: '末吉',
      omikuji: '道过晚安，便把手机翻过去。床头那一点光也会困。',
      zun: '尾声写了六次，结果最短的那一段变成了前奏。',
    },
    line: '我先睡了，剩下的明天聊。',
    secret: '它说完这句话，亲手把明天聊到了今天。',
    rarity: 'E',
    print: { composition: 'th07', stock: 'washi', panorama: { id: 'ferry', half: 'left' } },
  },
  {
    author: 'pig',
    commentaries: {
      hifuu: '「这封信只有个钩子。」\n「下面那个点刚游走了。」',
      akyuu: '旧本作一问，重刻本作二问。校订者至今未答。',
      omikujiFortune: '中吉',
      omikuji: '有疑就问一次。第二次交给回声。',
      zun: '用一个上滑音发问，底鼓迟了半拍才来点头。',
    },
    name: '？',
    line: '？',
    secret: '唯一一条被所有人逐字引用的发言。后来，它被群主修订为两个问号。',
    rarity: 'H',
    print: { composition: 'th06nc', stock: 'gloss', panorama: { id: 'ferry', half: 'right' } },
  },
  {
    author: 'crane',
    commentaries: {
      hifuu: '「邮筒在铁轨的哪一侧？」\n「寄信时在这边，拆信时就在对面。」',
      akyuu: '凡拆过此信的人，都记得亲手封好过它。',
      omikujiFortune: '吉',
      omikuji: '宜寄明信片。落款处留半行，给昨日的自己。',
      zun: '故意让回音早于琴键响，听起来像隔壁房间先学会了这首曲子。',
    },
    name: '寄往昨日',
    line: '昨天寄出的信，明天还没有收到。',
    secret: '邮戳的日期等于最后一个人读到它的那天。',
    rarity: 'N',
    print: { composition: 'th05', stock: 'cotton' },
  },
  {
    author: 'rabbit',
    commentaries: {
      hifuu: '「车票上的日期早了一天。」\n「难怪刚才检票员对我们说好久不见。」',
      akyuu: '误点者亦可乘车，惟须在失物处认领昨天的行李。',
      omikujiFortune: '凶',
      omikuji: '切勿追车。站台尽头卖的热汤能暖到下一班。',
      zun: '报站铃只敲两下，往后每个音都藏着轮轨的接缝。',
    },
    name: '零时急行',
    line: '下一站，凌晨两点。',
    secret: '误车的乘客会收到一张昨天的站票。',
    rarity: 'L',
    print: { composition: 'th14', stock: 'cotton' },
    time: '2026-12-10T16:00:00Z',
  },
  {
    author: 'fish',
    commentaries: {
      hifuu: '「我录到海底的节目了。」\n「开大一点，我听见有人在气泡里拍手。」',
      akyuu: '电台每夜开播三分三十三秒。听众多有鳃，来信一律洇湿。',
      omikujiFortune: '大吉',
      omikuji: '宜安静听完一首曲子。最后一个泡里有回信。',
      zun: '低音潜到听觉以下以后，杯子里的水倒是跟着动起来了。',
    },
    name: '潜水电台',
    line: '今晚的节目是三分三十三秒的气泡。',
    secret: '录音师坚持把静音的那一轨命名为掌声。',
    rarity: 'N',
    music: true,
    print: { composition: 'th17', stock: 'black-core' },
  },
  {
    author: 'lamp',
    commentaries: {
      hifuu: '「多出来的那一颗星归谁擦？」\n「快划掉我们的名字，天文台已经来借梯子了。」',
      akyuu: '值日表凡七栏。有人另添一栏，次夜便多了一颗星。',
      omikujiFortune: '小吉',
      omikuji: '先擦窗子。明晚轮到你负责窗外的部分。',
      zun: '数到七就折回去的旋律，偏偏打击乐还在数八。',
    },
    name: '星屑值日表',
    line: '北斗七星，今天谁来擦？',
    secret: '第八颗星是擦到一半忘记关掉的灯。',
    rarity: 'H',
    print: { composition: 'th15', stock: 'black-core' },
  },
  {
    author: 'pig',
    commentaries: {
      hifuu: '「这张合照里昨天有它吗？」\n「昨天那里放的是野餐篮。」',
      akyuu: '凡言及会食，往往最先现身。点名时若缺席，试将名册换作菜单。',
      omikujiFortune: '大吉',
      omikuji: '多带一双筷子。迟到的人会拎着甜点来。',
      zun: '录到一声拆饭团包装的脆响，拿来做了整首曲子的军鼓。',
    },
    line: '要不先吃饭？',
    secret: '第一张群头像里还藏着一枚饭团。',
    rarity: 'E',
    print: { composition: 'th19', stock: 'washi' },
  },
  {
    author: 'rabbit',
    commentaries: {
      hifuu: '「签到簿上怎么有我的笔迹？」\n「大概你昨晚梦见自己没迟到。」',
      akyuu: '梦中代签颇为灵验，惟醒来时亦须代领值日之事。',
      omikujiFortune: '末吉',
      omikuji: '午睡前写好名字，醒来记得看背面。',
      zun: '闹钟响到第十三下时，摇篮曲才真正开始。',
    },
    line: '替我签到。',
    secret: '梦里的考勤机只接受一根胡萝卜。',
    rarity: 'N',
    print: { composition: 'th16', stock: 'cotton' },
  },
  {
    author: 'fish',
    commentaries: {
      hifuu: '「这只气泡里有字。」\n「别戳，等它自己浮到对话框里。」',
      akyuu: '鱼群逆流而上时，数日前的问题才会收到答复。',
      omikujiFortune: '吉',
      omikuji: '久未回信亦可作答。沿着水纹找得到原来的话题。',
      zun: '把同一段旋律倒过来弹，游回起点时刚好换气。',
    },
    line: '咕噜。',
    secret: '每一个气泡里，都存着一句没有及时回复的在吗。',
    rarity: 'H',
    print: { composition: 'th20', stock: 'washi' },
  },
  {
    author: 'crane',
    commentaries: {
      hifuu: '「信封上全是曾用名。」\n「怪不得每改一次名字，它就要多折一道。」',
      akyuu: '纸鹤认得收件人的手，却常常不认得那人今日的名字。',
      omikujiFortune: '小吉',
      omikuji: '宜翻旧通讯录。有人还记得你最初的称呼。',
      zun: '纸张对折的声音很短，展开的时候却像一阵风。',
    },
    line: '收件人已改名。',
    secret: '这次的退信地址是纸鹤自己的翅膀。',
    rarity: 'N',
    print: { composition: 'th09', stock: 'cotton' },
  },
  {
    author: 'lamp',
    commentaries: {
      hifuu: '「说好最后一个人走就熄灯。」\n「那盏灯自己也算一个人吗？」',
      akyuu: '灯下无影者亦可登记在册。黎明时它会撤回昨夜的熄灯通知。',
      omikujiFortune: '中吉',
      omikuji: '留一盏小灯。有人正顺着它的光找回一句话。',
      zun: '把日光灯的嗡鸣调准了音高，天亮的时候再慢慢撤掉。',
    },
    line: '本次熄灯因天亮取消。',
    secret: '同一盏灯，在聊天记录的两端亮了两次。',
    rarity: 'E',
    print: { composition: 'th11', stock: 'black-core' },
  },
  {
    author: 'cat',
    commentaries: {
      hifuu: '「你的表停在散会那一秒了。」\n「别动，趁他们还没说下一句，快跑。」',
      akyuu: '五次宣告散会，五次全员在场。录事者遂将散会列为议程之首。',
      omikujiFortune: '大凶',
      omikuji: '听到“最后一件事”便合上本子。切莫追问是哪一件。',
      zun: '每到终止式，贝斯就若无其事地弹回第一小节。',
    },
    name: '永夜散会',
    line: '散会以后请各位留下开一个短会。',
    secret: '散会通知最末一行有一个无限循环的句号。',
    rarity: 'L',
    print: { composition: 'th08', stock: 'gloss' },
    voices: [
      ['lamp', '会议记录已经整理好了。'],
      ['rabbit', '那就明天见？'],
      ['cat', '我先睡了。'],
      ['lamp', '收到。'],
      ['rabbit', '晚安。'],
      ['cat', '对了，还有一件事。'],
      ['rabbit', '……'],
      ['cat', '散会以后请各位留下开一个短会。'],
    ],
  },
  {
    author: 'lamp',
    commentaries: {
      hifuu: '「你那头是不是还开着麦克风？」\n「嘘，等水底下把这小节唱完。」',
      akyuu: '一方以灯丝作弦，一方以水泡为鼓。旁听者往往忘了自己也没静音。',
      omikujiFortune: '吉',
      omikuji: '合奏宜开麦。偶然落下的一声咳嗽，也有人替你接拍。',
      zun: '耳机左右各住着一个乐手，直到混音才让他们第一次见面。',
    },
    name: '微光二重奏',
    line: '听得到吗？',
    secret: '第一个音符由未静音的麦克风写成。',
    rarity: 'H',
    music: true,
    print: { composition: 'th06', stock: 'gloss' },
    voices: [
      ['lamp', '听得到吗？'],
      ['fish', '咕噜。'],
      ['lamp', '好，即兴合奏开始。'],
    ],
  },
  {
    author: 'crane',
    commentaries: {
      hifuu: '「屋檐下怎么有个进度条？」\n「别按暂停，雨还悬在我伞上呢。」',
      akyuu: '檐下积雨可供传阅，下载者当自备容器。',
      omikujiFortune: '小吉',
      omikuji: '宜与人共伞。空出来的手正好接一滴雨。',
      zun: '每一段回廊都短一拍，跑过最后一段时恰好放晴。',
    },
    name: '雨落回廊',
    line: '请问这场雨是群文件吗？',
    secret: '上传进度永远比湿度多一点。',
    rarity: 'L',
    print: { composition: 'th10', stock: 'cotton' },
  },
  {
    author: 'cat',
    commentaries: {
      hifuu: '「先不要读，七秒后再看。」\n「七秒前你也这么说过。」',
      akyuu: '未发先至的短笺，凡涂改之处皆留白。建议以铅笔起草。',
      omikujiFortune: '凶',
      omikuji: '按下发送前数到七。若已收到回答，今天就收工吧。',
      zun: '让下一段的和弦提前漏进来，像磁带卷得太紧留下的声音。',
    },
    name: '明日复写',
    line: '这条消息将在七秒前发出。',
    secret: '编辑记录中只有一片空白。',
    rarity: 'E',
    print: { composition: 'th12', stock: 'washi' },
  },
  {
    author: 'rabbit',
    commentaries: {
      hifuu: '「这条走廊我昨晚来过。」\n「这次走左边，右边会响闹钟。」',
      akyuu: '回笼觉能接续前梦，惟门牌与方位常有颠倒。',
      omikujiFortune: '中吉',
      omikuji: '醒时记下门牌号。再入梦，便能找到寄存的伞。',
      zun: '副歌第二次出现时拿掉了主旋律，睡着的人会自己补齐。',
    },
    name: '梦境折返',
    line: '我忘记在梦里按下保存了。',
    secret: '睡回笼觉可以从自动存档处继续。',
    rarity: 'N',
    print: { composition: 'th04', stock: 'gloss' },
  },
];

const boundaries: Piece[] = [
  {
    author: 'blank',
    commentaries: {
      hifuu: '「这里空了一格。」\n「把纸侧过来，能看见有人用指尖按过。」',
      akyuu: '未载姓名，亦无画像。名册合拢时，空页比别页略厚。',
      omikujiFortune: '末吉',
      omikuji: '宜留白。今天的空位，明天刚好坐得下两个人。',
      zun: '休止符也占时间，所以这小节得认真数完。',
    },
    line: '　',
    secret: '空白处保留给下一个人。',
    rarity: 'E',
  },
  {
    author: 'crane',
    commentaries: {
      hifuu: '「画面最右边的那扇门开着。」\n「我走到最左边，在门里看见了你。」',
      akyuu: '此站台两端相通。若欲计数车厢，须先在某一扇窗上画个圈。',
      omikujiFortune: '吉',
      omikuji: '宜靠窗坐。绕行一周，会看见自己留下的记号。',
      zun: '把车轮声从左推到右，接缝藏在一声汽笛里。',
    },
    name: '地平线',
    media: 'station',
    line: '一张很长很长的站台全景。',
    secret: '请从最右侧的车厢倒数。',
    rarity: 'N',
    print: { composition: 'th01', focus: [0.68, 0.5], finish: 'silver' },
  },
  {
    author: 'cat',
    commentaries: {
      hifuu: '「抓紧这根线，月亮在另一头。」\n「稍等，有谁也在往那边收线。」',
      akyuu: '赤线过月三匝，水中仅映其一。垂钓者宜辨明所钓之物。',
      omikujiFortune: '大吉',
      omikuji: '沿着细线走，别打结。另一端的人已经动身。',
      zun: '只让一根弦保持长音，其他乐器绕它转了一圈。',
    },
    name: '一线月光',
    media: 'ribbon',
    line: '请沿线向上寻找丢失的月亮。',
    secret: '第三根红线刚好绕过月轮。',
    rarity: 'H',
    print: { composition: 'th18', focus: [0.5, 0.58], finish: 'prism' },
  },
  {
    author: 'pig',
    commentaries: {
      hifuu: '「登月名单上只写了一个字。」\n「可登机口走过了一家人和一面旗。」',
      akyuu: '月舟按字计费。若携眷同行，可手牵手登船。',
      omikujiFortune: '中吉',
      omikuji: '宜结伴远行。数人头时别忘了怀里最小的那一个。',
      zun: '好几个音挤在同一拍上，听着竟然像一个人的脚步。',
    },
    name: '🌘',
    line: '👩🏽‍🚀 🌌 👨‍👩‍👧‍👦 🏳️‍🌈 🇨🇳 e\u0301',
    secret: '一整个家庭也可能只占一个字的位置。',
    rarity: 'N',
    print: { composition: 'th03', stock: 'gloss', finish: 'silver' },
  },
  {
    author: 'fish',
    commentaries: {
      hifuu: '「鱼和猫之间为什么有个尖括号？」\n「别翻译，那是它们合用的小船。」',
      akyuu: '抄本中每一对括号均须原样保留。曾有人擅自删去一对，鱼随即失踪。',
      omikujiFortune: '小吉',
      omikuji: '照原样抄下暗语。多添一笔，纸船便会漏水。',
      zun: '这一段谱面看上去像算术题，弹起来倒是普通的华尔兹。',
    },
    name: '0 < 1 & “?!”',
    line: '<tag id="42">🐟 & 🐈</tag> 100% #001 {name} 「」',
    secret: '这里的括号都只是括号。',
    rarity: 'E',
    music: true,
    print: { composition: 'th02', stock: 'gloss', finish: 'varnish' },
  },
  {
    author: 'lamp',
    commentaries: {
      hifuu: '「为什么关了一扇窗，湖上就暗了一块？」\n「原来今晚的月亮是大家拼起来的。」',
      akyuu: '众人各领月影一枚。最后离席者需将遗落的碎片逐一送回湖面。',
      omikujiFortune: '吉',
      omikuji: '宜先向还亮着的那扇窗道晚安。对面也在等你。',
      zun: '每隔八小节撤掉一种乐器，最后听见了窗外的虫鸣。',
    },
    name: '最后一位下线的人请记得熄灭所有倒映在聊天窗口里的月亮',
    line: [
      '在吗？',
      '在。',
      '可是已经很晚了。',
      '还有一件小事。你看看窗外。',
      '湖上那轮月亮怎么缺了一块？',
      '刚才有个人关了聊天窗口。',
      '那我也试试。',
      '……',
      '别关！我这边只剩一弯了。',
      '等一下，刚刚下线的人又回来了。',
      '他忘了说晚安。',
      '现在呢？',
      '满月。',
      '那我把窗户留着。明早见。',
    ].join('\n'),
    secret: '天亮以后，聊天记录的末尾多了一张照片。水面上泛着十四块小小的白光，只有最靠岸的那一块还亮着光标。',
    rarity: 'L',
    print: { composition: 'th13', stock: 'cotton', finish: 'deboss' },
    serial: 123456,
  },
  {
    author: 'blank',
    commentaries: {
      hifuu: '「她朝哪个方向挥手？」\n「两边吧。我们隔着昨天，正好面对面。」',
      akyuu: '问候沿日期变更线往返。收录时依说话者的清晨为准。',
      omikujiFortune: '大吉',
      omikuji: '用刚学会的语言问早。即使念错，笑声也是通用的。',
      zun: '把左右声道的问候放在不同时区，第一声和最后一声押了韵。',
    },
    name: '𠮷・مَرْحَبًا・かな・겨울',
    line: 'שָׁלוֹם ∞ mañana Δοκιμή',
    secret: '跨过日期变更线，问候仍是一句话。',
    rarity: 'H',
    time: '1970-01-01T00:00:00Z',
    print: { composition: 'th07', finish: 'gold' },
  },
  {
    author: 'rabbit',
    commentaries: {
      hifuu: '「播放器明明停了，耳机里怎么还有歌？」\n「把进度条拉到月亮背面试试。」',
      akyuu: '此曲只在失去讯号时播出。凡试图录制者，所得皆为列车穿过隧道的声音。',
      omikujiFortune: '末吉',
      omikuji: '入隧道前戴好耳机。出隧道时，记住最先哼出的那一句。',
      zun: '把整段隧道留给听众，回到地面时才知道大家各自听见了什么。',
    },
    name: '隧道里的第零首歌',
    line: '列车进了隧道，耳机里的歌刚好放完。下一首的前奏从车轮底下响了起来。',
    filename: 'Track00_TheSongBetweenTheLastTwoStationsOfTheNightTrainToTheFarSideOfTheMoon_LiveAtMidnight.flac',
    secret: '最后一帧画面停在一个没有空格的文件名上。',
    rarity: 'E',
    print: { composition: 'th08', stock: 'gloss' },
    serial: 999999,
  },
];

function makeCard(piece: Piece, index: number): SeedBundle['cards'][number] {
  const { author, print, line, secret, rarity, voices } = piece;
  const [member, title, ability, bio] = cast[author];
  const name = piece.name ?? member;
  const kind = piece.name ? 'spell' : 'character';
  const number = index + 1;
  const dialogue = voices?.map(([who, text], i) => ({
    sender: cast[who][0],
    text,
    time: `00:${String(i).padStart(2, '0')}`,
    isHighlight: i === voices.length - 1,
    avatarPath: who === 'blank' ? undefined : `tsuki-${who}.svg`,
  }));
  const time = piece.time ?? `2026-11-${String(number).padStart(2, '0')}T23:59:58+08:00`;
  return {
    id: `tsuki_${number}`,
    serial: piece.serial ?? number,
    name,
    memberUin: author,
    kind,
    rarity,
    tags: [index < works.length ? '夜行' : '边界', title],
    score: index === 0 ? 0 : index === 21 ? 9999 : number * 17,
    subtitle: kind === 'character' ? title : member,
    summary: line,
    mediaPath: piece.media ? `tsuki-${piece.media}.svg` : null,
    coOwnerUins: [...new Set((voices ?? []).map(([who]) => who))].filter((who) => who !== author),
    appearance: print,
    ...(number === 2 && { unlockHint: '全群都引用过它，最初却只有一个标点。' }),
    ...([3, 4, 15].includes(number) && { eventId: 'yesterday' }),
    archive: {
      ...(kind === 'character'
        ? {
            zunTitle: title,
            species: '群聊往来者',
            dangerLevel: '低',
            humanFriendship: '高',
            location: '未读消息的另一端',
            ability,
            profileBio: bio,
          }
        : {
            ...(!dialogue && !piece.media && { speakerAliasAtTime: member }),
            spellName: name,
            spellPrefix: dialogue ? '合符' : '夜符',
            isLastWord: rarity === 'L',
            chantCount: number * number,
          }),
      quoteText: line.trim() ? line : undefined,
      occurredAt: time,
      records: [
        { label: '档案出处', value: '渡月 · 虚构夜谈' },
        ...(piece.filename ? [{ label: '失而复得的音轨', value: piece.filename }] : []),
      ],
      ...(number === 1 && { relatedCardIds: ['tsuki_12'] }),
      ...(number === 12 && { relatedCardIds: ['tsuki_1', 'tsuki_11'] }),
      incidentChronicle: secret,
      dialogue,
      commentaries: piece.commentaries,
      ...(piece.music ? { themeBgm: { title: '水底的夜行列车', subtitle: 'Last Train Underwater' } } : {}),
      ...(print?.panorama ? { easterEgg: { title: '夜渡', note: '这两张版画的边缘恰好接上了一根红线。' } } : {}),
    },
  };
}

const starterQuantities = new Map([
  ['base', 12],
  ['normal_scenes', 3],
  ['special_bond', 1],
  ['special_keyword', 1],
]);

function pack(
  id: string,
  name: string,
  description: string,
  shelf: SeedBundle['packs'][number]['shelf'],
  cardsPerPack: number,
  appearance: PackAppearance,
  filter: SeedBundle['packs'][number]['filter'] = {},
) {
  return {
    id,
    name,
    description,
    shelf,
    cardsPerPack,
    appearance,
    isFreeBase: shelf === 'base',
    starterQuantity: starterQuantities.get(id) ?? 0,
    filter: { tags: ['夜行'], ...filter },
    weights:
      shelf === 'gold'
        ? { L: 1 }
        : shelf === 'purple'
          ? { H: 88, L: 12 }
          : shelf === 'blue'
            ? { N: 74, H: 23, L: 3 }
            : { E: 46, N: 36, H: 15, L: 3 },
  };
}

export function demoBundle(): SeedBundle {
  return SeedBundleSchema.parse({
    schemaVersion: SEED_VERSION,
    systemId: ACTIVE_CARD_SYSTEM.id,
    groupCode: DEMO_GROUP,
    generatedAt: '2026-12-21T14:30:00+08:00',
    members: Object.entries(cast).map(([uin, [displayName]]) => ({
      uin,
      displayName,
      role: 'member',
      isBot: uin === 'lamp',
      avatarPath: uin === 'blank' ? null : `tsuki-${uin}.svg`,
    })),
    cards: [...works, ...boundaries].map(makeCard),
    packs: [
      pack('base', '渡月', '穿过湖上的鸟居，收集群聊里的深夜片段。', 'base', 5, {
        illustration: 'gate',
        palette: 'dawn',
        wrap: 'foil',
      }),
      pack(
        'normal_scenes',
        '雨宴',
        '撑开一把伞，接住落下的符卡。',
        'normal',
        2,
        { illustration: 'umbrella', palette: 'carmine', wrap: 'paper' },
        { kinds: ['spell'] },
      ),
      pack(
        'normal_rollcall',
        '点名簿',
        '谁说完「我先睡了」，又亲手把明天聊到了今天？',
        'normal',
        3,
        { illustration: 'gate', palette: 'jade', wrap: 'paper' },
        { kinds: ['character'] },
      ),
      pack(
        'normal_watch',
        '无人值守',
        '群里只剩机器人在线。它为什么取消了今晚的熄灯？',
        'normal',
        2,
        { illustration: 'eclipse', palette: 'midnight', wrap: 'glassine' },
        { onlyBots: true },
      ),
      pack('blue_rail', '夜行', '开往明天的末班车，途经所有未读消息。', 'blue', 3, {
        illustration: 'platform',
        palette: 'midnight',
        wrap: 'glassine',
      }),
      pack('purple_orbit', '星见', '沿着天球的刻度，找到夜空的缝隙。', 'purple', 3, {
        illustration: 'eclipse',
        palette: 'wisteria',
        wrap: 'foil',
      }),
      pack('gold_legend', '永夜', '长夜将尽，最后一张留给月亮。', 'gold', 1, {
        illustration: 'eclipse',
        palette: 'amber',
        wrap: 'foil',
      }),
      pack(
        'special_bond',
        '赤线',
        '谁和谁聊得最勤？沿着回信找过去。',
        'special',
        2,
        { illustration: 'gate', palette: 'carmine', wrap: 'paper' },
        { bondWeighted: true },
      ),
      pack(
        'special_keyword',
        '许愿笺',
        '写下一个词，寄往档案馆。',
        'special',
        3,
        { illustration: 'umbrella', palette: 'jade', wrap: 'glassine' },
        { keywordSearch: true },
      ),
      pack(
        'special_edge',
        '通往昨日尽头与明日开端的临时加班列车',
        '一个字和一整屏消息挤在同一节车厢。谁的发言占了两排座？',
        'special',
        MAX_CARDS_PER_PACK,
        { illustration: 'platform', palette: 'carmine', wrap: 'paper' },
        { tags: ['边界'] },
      ),
    ],
    bonds: [
      { uinA: 'cat', uinB: 'lamp', weight: 12 },
      { uinA: 'rabbit', uinB: 'fish', weight: 3 },
    ],
    achievements: [
      {
        id: 'first',
        title: '乘船须知',
        description: '拆开第一包渡月的收藏。',
        rule: { type: 'pulls_gte', count: 1 },
        rewardPackId: 'blue_rail',
      },
      {
        id: 'hundred',
        title: '百物语',
        description: '抽到一百张卡。',
        rule: { type: 'pulls_gte', count: 100 },
        rewardPackId: 'gold_legend',
      },
    ],
  });
}
