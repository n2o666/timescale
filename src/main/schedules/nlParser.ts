/**
 * 中文日程自然语言解析器：纯函数、离线规则、零依赖。
 * 日期：今天/明天/后天/大后天/周X/下周X/礼拜X/N号/N日/M月N日（日/号可省）/M.D（10.24；斜杠 10/24 易与比例、
 *       分数混淆，故意不识别）/YYYY-M-D（YYYY.M.D 同，显式年份不跨年顺延）/月底（日期缺省=今天，仅时刻已过时顺延明天）。
 * 相对时长：N分钟后/N小时后（数字可带一位小数如 10.5小时后，也支持 半小时/一个半小时/两小时）。
 * 相对周：下周/下下周/三周后，只有所在周时记为周待定，带星期几时按该周的具体日期解析。
 * 时间：时段词(早上/早晨/上午/中午/下午/傍晚/晚上/夜里/凌晨) + X点[半/一刻/三刻/整/N分]/X时/X:NN；
 *       快捷组合 明早/今早/今晚/明晚 在没有明确钟点时取默认（早9/晚19）。
 * 时间段：「起点 到/至/~ 终点」（上午十点到十二点 / 晚上8点到10点半 / 9:00-11:00），
 *       终点省时段词时继承起点（晚上8点到10点半=22:30）；终点小于起点按次日凌晨折算（晚上11点到1点=次日01:00）。
 * 全天日程：只有日期没有钟点（这周三/30号/10.24…）→ time 落到当天 00:00、allDay=true，不做定时提醒。
 * 输出 time 为本地时间 'YYYY-MM-DDTHH:mm'（不带秒）；识别到时间段时 endTime 同格式且晚于 time。
 */
import type { ParsedScheduleDraft } from '@shared/types'
import { weekAnchor } from '../../shared/scheduleWeeks'

const pad = (n: number): string => String(n).padStart(2, '0')

function fmtLocal(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** 两个时刻相差的日历天数（按各自本地日期的零点算） */
function dayDiff(a: Date, b: Date): number {
  const da = new Date(a.getFullYear(), a.getMonth(), a.getDate()).getTime()
  const db = new Date(b.getFullYear(), b.getMonth(), b.getDate()).getTime()
  return Math.round((da - db) / 86400000)
}

function daysInMonth(y: number, m: number): number {
  return new Date(y, m, 0).getDate()
}

const CN_HOUR: Record<string, number> = {
  一: 1,
  两: 2,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
  十: 10,
  十一: 11,
  十二: 12
}

/** 周一=1 … 周日/周天=7 */
const WEEKDAY_CN: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 7, 天: 7 }

/** 快捷组合。明早/今早允许带「上」（明早上9点），今晚/明晚不允许——「明晚上8点」要让位给时段词分支 */
const RE_SHORTCUT = /(明早上?|今早上?|明晚(?!上)|今晚(?!上))/

/** 相对时长：45分钟后/3小时后/半小时后/一个半小时后/10.5小时后。「X个半」只配小时；数字允许一位小数 */
const RE_REL = /(?:(一|两|二|三|四|五|六|七|八|九|十)\s*个\s*半|(\d{1,3}(?:[.。]\d)?|半|一|两|二|三|四|五|六|七|八|九|十))\s*(?:个)?\s*(小时|分钟)\s*(?:之|以)?后/

const RE_WEEK_AFTER = /(?<![第\d.．零〇一二两三四五六七八九十百千万])(\d{1,3}|[一二两三四五六七八九]?十[一二三四五六七八九]?|[一二两三四五六七八九])\s*个?\s*(?:周|星期|礼拜)\s*(?:之|以)?后(?:[\s，,的]*(?:周|星期|礼拜)\s*([一二三四五六日天]))?/

function weekCount(raw: string): number {
  if (/^\d/.test(raw)) return Number(raw)
  if (!raw.includes('十')) return CN_HOUR[raw]
  const [tens, units] = raw.split('十')
  return (CN_HOUR[tens] ?? 1) * 10 + (CN_HOUR[units] ?? 0)
}

/** YYYY-M-D / YYYY.M.D：显式年份，不做跨年顺延。斜杠不作为日期分隔符（10/24 易误判为比例/分数） */
const RE_YMD = /(?<!\d)(\d{4})\s*[.-]\s*(\d{1,2})\s*[.-]\s*(\d{1,2})(?!\d)/

/** M.D 点分日期（10.24，日/号后缀可省）；紧跟 小时/分钟 时不当前日期（3.5小时后 是时长不是 3月5日） */
const RE_MONTH_DAY_NUM = /(?<!\d)(\d{1,2})\s*\.\s*(\d{1,2})(?:[日号])?(?!\d)(?!\s*(?:个)?\s*(?:小时|分钟))/

/**
 * 日期表达按优先级排列：大后天 先于 后天，下周X 先于 周X，相对时长 先于 M.D（否则「3.5小时后」被拆成日期），
 * 完整年份 先于 M月N日（否则 2026.10.24 从中间断成 26.10），M月N日 先于 N号（否则「10月1日」会被拆成「1日」）
 */
const DATE_PATTERNS: { re: RegExp; kind: string }[] = [
  { re: /大后天/, kind: 'delta3' },
  { re: /后天/, kind: 'delta2' },
  { re: /明天|明日/, kind: 'delta1' },
  { re: /今天|今日/, kind: 'delta0' },
  { re: /(下下|下)(?:个)?(?:周|礼拜|星期)(?:\s*的?\s*(?:周|礼拜|星期))?\s*([一二三四五六日天])/, kind: 'nextWeek' },
  { re: RE_WEEK_AFTER, kind: 'weekAfter' },
  { re: /(?<![\d〇零一二两三四五六七八九十百])(?:这|本|每)?(?:周|礼拜|星期)([一二三四五六日天])/, kind: 'week' },
  { re: RE_REL, kind: 'rel' },
  { re: RE_YMD, kind: 'ymd' },
  { re: /(\d{1,2})月(\d{1,2})(?:[日号])?/, kind: 'monthDay' },
  { re: RE_MONTH_DAY_NUM, kind: 'monthDayNum' },
  { re: /(\d{1,2})[日号]/, kind: 'dayOnly' },
  { re: /月底/, kind: 'monthEnd' }
]

/** 时段词（裸「晚」放最后兜底：晚八点/晚9点；晚上 等长词优先匹配） */
const RE_PERIOD = /(早上|早晨|清晨|上午|中午|下午|午后|傍晚|晚上|夜里|夜晚|凌晨|晚)/

/**
 * 钟点：阿拉伯/汉字小时 + 点/时 + 可选分钟（半/一刻/三刻/整/N分/N）。
 * 分钟数字的「分」可省，兼容「3点45」；「3点开会」因 点 后无数字不会误吞。
 */
const RE_OCLOCK = /(\d{1,2}|十二|十一|十|九|八|七|六|五|四|三|两|二|一)\s*[点时](?:\s*(半|一刻|三刻|整|(\d{1,2})\s*分?))?/

/** 24 小时制冒号写法；分钟必须两位，避免把「9:5」之类当时间 */
const RE_COLON = /(\d{1,2})\s*[:：]\s*(\d{2})/

/**
 * 时间段：起点钟点 分隔符 [时段词] 终点钟点。分隔词 到/至 也常出现在标题里
 * （到站/到货/到家），所以两端钟点都解析成功才按区间消费，否则整体不匹配、
 * 回退单时刻解析（正则先 match 校验、通过后才挖文本）。
 * RE_PERIOD.source 自带一层捕获组，这里直接追加 ? 使其可选，组号不再嵌套加层。
 * 捕获组序号（两侧钟点各是 点/时 或 冒号 两种写法之一）：
 * 1=起点时段词 2/3/4=起点点时(时/分词/分数) 5/6=起点冒号(时/分)
 * 7=终点时段词 8/9/10=终点点时 11/12=终点冒号
 */
const RE_RANGE = new RegExp(
  `${RE_PERIOD.source}?\\s*(?:${RE_OCLOCK.source}|${RE_COLON.source})` +
    `\\s*(?:到|至|～|~|—|–|-)\\s*` +
    `${RE_PERIOD.source}?\\s*(?:${RE_OCLOCK.source}|${RE_COLON.source})`
)

/** 从区间匹配结果的一侧捕获组里取钟点（点时写法在前、冒号写法在后，按组是否命中区分） */
function clockFromGroups(
  m: RegExpMatchArray,
  hour: number,
  minWord: number,
  minDigit: number,
  colonHour: number,
  colonMin: number
): { hour: number; minute: number } | null {
  if (m[hour] !== undefined) return { hour: parseHour(m[hour]), minute: parseMinute(m[minWord], m[minDigit]) }
  if (m[colonHour] !== undefined) return { hour: Number(m[colonHour]), minute: Number(m[colonMin]) }
  return null
}

const REL_WORDS = ['今天', '明天', '后天', '大后天']

function relWord(d: Date, now: Date): string {
  const k = dayDiff(d, now)
  if (k >= 0 && k <= 3) return REL_WORDS[k]
  return '周' + '日一二三四五六'[d.getDay()]
}

/** 时段对小时数的修正：下午/傍晚/晚上/夜里 1-11 点 +12；晚上/夜里 12 点按午夜理解（次日 0 点） */
function applyPeriod(hour: number, minute: number, period: string | null): { hour: number; minute: number; dayBump: number } | null {
  if (hour > 23 || minute > 59) return null
  if (!period) return { hour, minute, dayBump: 0 }
  const evening = period === '下午' || period === '午后' || period === '傍晚' || period === '晚上' || period === '夜里' || period === '夜晚' || period === '晚'
  if (evening) {
    if (hour === 12) {
      // 下午12点=正午；晚上12点=午夜（顺延到次日 0 点）
      return period === '下午' || period === '午后' ? { hour: 12, minute, dayBump: 0 } : { hour: 0, minute, dayBump: 1 }
    }
    if (hour >= 1 && hour <= 11) return { hour: hour + 12, minute, dayBump: 0 }
    return { hour, minute, dayBump: 0 }
  }
  // 中午1点/中午2点按 13/14 点理解，中午12点保持正午
  if (period === '中午' && hour >= 1 && hour <= 2) return { hour: hour + 12, minute, dayBump: 0 }
  return { hour, minute, dayBump: 0 }
}

function parseHour(raw: string): number {
  if (/^\d+$/.test(raw)) return Number(raw)
  const v = CN_HOUR[raw]
  return typeof v === 'number' ? v : NaN
}

function parseMinute(word: string | undefined, digits: string | undefined): number {
  if (word === '半') return 30
  if (word === '一刻') return 15
  if (word === '三刻') return 45
  if (digits) return Number(digits)
  return 0 // 「整」或省略
}

/** 相对时长的毫秒数：「X个半」按 X+0.5 小时；半=0.5；汉字借 CN_HOUR（一~十）；非法/非正返回 null */
function relMsOf(m: RegExpMatchArray): number | null {
  if (m[1]) {
    const base = CN_HOUR[m[1]]
    return typeof base === 'number' ? (base + 0.5) * 3_600_000 : null
  }
  const raw = m[2]
  const n = raw === '半' ? 0.5 : /^\d/.test(raw) ? Number(raw) : CN_HOUR[raw]
  if (typeof n !== 'number' || !Number.isFinite(n) || n <= 0) return null
  return (m[3] === '小时' ? n : n / 60) * 3_600_000
}

/** /g 全局替换：首尾成串的标点空格一次清干净 */
const PUNCT = /[，,。.、；;：:！!？?～~·\-—_/\\]+/g

/** 去掉时间词后剩余文本的首尾标点空格与虚词（我/要/一下/帮我/提醒…），得到事件名 */
function cleanTitle(raw: string): string {
  let t = raw.replace(PUNCT, ' ').trim().replace(/\s+/g, ' ')
  const LEAD = ['帮我', '帮忙', '麻烦', '请', '记得', '提醒', '的', '我', '要']
  const TRAIL = ['一下', '哦', '呀', '吧', '哈', '啊', '呢', '了']
  for (let i = 0; i < 6; i++) {
    let hit = false
    for (const w of LEAD) {
      if (t.startsWith(w)) {
        t = t.slice(w.length).trim()
        hit = true
        break
      }
    }
    for (const w of TRAIL) {
      if (t.endsWith(w)) {
        t = t.slice(0, t.length - w.length).trim()
        hit = true
        break
      }
    }
    if (!hit) break
  }
  return t.replace(PUNCT, ' ').trim()
}

export function parseSchedule(text: string, now: Date = new Date()): ParsedScheduleDraft {
  let rest = String(text ?? '')
  /** 命中即把该片段从 rest 中挖掉，挖剩下的就是标题原料 */
  const take = (re: RegExp): RegExpExecArray | null => {
    const m = re.exec(rest)
    if (m) rest = rest.slice(0, m.index) + ' ' + rest.slice(m.index + m[0].length)
    return m
  }

  let dayDelta: number | null = null
  let weekDelta: number | null = null
  let absDate: { y: number; m: number; d: number } | null = null
  let relMs: number | null = null
  let impliedPeriod: 'morning' | 'evening' | null = null

  // 1. 快捷组合（必须最先：明早 含在「明早上」里，且不能让 周X/时段词 先吃掉字符）
  const mShort = take(RE_SHORTCUT)
  if (mShort) {
    const w = mShort[1]
    if (w.startsWith('明早')) {
      dayDelta = 1
      impliedPeriod = 'morning'
    } else if (w.startsWith('今早')) {
      dayDelta = 0
      impliedPeriod = 'morning'
    } else if (w.startsWith('今晚')) {
      dayDelta = 0
      impliedPeriod = 'evening'
    } else {
      dayDelta = 1
      impliedPeriod = 'evening'
    }
  }

  // 2. 日期表达：按优先级取第一个「校验通过」的。数字校验失败（如 13月40日）不消费文本，
  //    继续尝试后面的写法，避免把无效日期从标题里吞掉
  const nowDay = now.getDay() === 0 ? 7 : now.getDay()
  /** M月N日 / M.D 共用：非法（超月界/月界）返回 false；今年已过的日期顺延到明年 */
  const setMonthDay = (mm: number, dd: number): boolean => {
    let y = now.getFullYear()
    if (mm < 1 || mm > 12 || dd < 1 || dd > daysInMonth(y, mm)) return false
    if (mm < now.getMonth() + 1 || (mm === now.getMonth() + 1 && dd < now.getDate())) y += 1
    absDate = { y, m: mm, d: dd }
    return true
  }
  for (const p of DATE_PATTERNS) {
    const m = rest.match(p.re)
    if (!m || m.index === undefined) continue
    let matched = false
    switch (p.kind) {
      case 'delta3':
        dayDelta = 3
        matched = true
        break
      case 'delta2':
        dayDelta = 2
        matched = true
        break
      case 'delta1':
        dayDelta = 1
        matched = true
        break
      case 'delta0':
        dayDelta = 0
        matched = true
        break
      case 'nextWeek':
        dayDelta = (m[1] === '下下' ? 14 : 7) - nowDay + WEEKDAY_CN[m[2]]
        matched = true
        break
      case 'weekAfter': {
        const weeks = weekCount(m[1])
        if (weeks < 1) break
        if (m[2]) dayDelta = weeks * 7 - nowDay + WEEKDAY_CN[m[2]]
        else weekDelta = weeks
        matched = true
        break
      }
      case 'week':
        // 周X = 今天或之后的最近一个周X（当天即今天）
        dayDelta = (WEEKDAY_CN[m[1]] - nowDay + 7) % 7
        matched = true
        break
      case 'rel': {
        const ms = relMsOf(m)
        if (ms !== null) {
          relMs = ms
          matched = true
        }
        break
      }
      case 'ymd': {
        const y = Number(m[1])
        const mm = Number(m[2])
        const dd = Number(m[3])
        if (y >= 2000 && y <= 2099 && mm >= 1 && mm <= 12 && dd >= 1 && dd <= daysInMonth(y, mm)) {
          absDate = { y, m: mm, d: dd }
          matched = true
        }
        break
      }
      case 'monthDay':
      case 'monthDayNum':
        matched = setMonthDay(Number(m[1]), Number(m[2]))
        break
      case 'dayOnly': {
        const dd = Number(m[1])
        let mo = now.getMonth() + 1
        let y = now.getFullYear()
        if (dd < now.getDate()) {
          mo += 1
          if (mo > 12) {
            mo = 1
            y += 1
          }
        }
        if (dd >= 1 && dd <= daysInMonth(y, mo)) {
          absDate = { y, m: mo, d: dd }
          matched = true
        }
        break
      }
      case 'monthEnd':
        absDate = { y: now.getFullYear(), m: now.getMonth() + 1, d: daysInMonth(now.getFullYear(), now.getMonth() + 1) }
        matched = true
        break
    }
    if (!matched) continue
    rest = rest.slice(0, m.index) + ' ' + rest.slice(m.index + m[0].length)
    break // 只取一处日期表达
  }

  // 只给出某一周时保留为待定事项，不猜测具体日期或钟点。
  if (dayDelta === null && absDate === null && relMs === null) {
    if (weekDelta === null) {
      const week = take(/(下下|下|这|本)(?:个)?(?:周|星期|礼拜)(?!\s*[一二三四五六日天末])/)
      if (week) weekDelta = week[1] === '下下' ? 2 : week[1] === '下' ? 1 : 0
    }
    if (weekDelta !== null) {
      const anchor = weekAnchor(fmtLocal(new Date(now.getFullYear(), now.getMonth(), now.getDate() + weekDelta * 7)))!
      const end = new Date(anchor)
      end.setDate(end.getDate() + 6)
      const title = cleanTitle(rest)
      return { ok: title.length > 0, title, time: anchor, timePrecision: 'week', confidence: 'high',
        timeText: `${anchor.slice(0, 10)} 至 ${fmtLocal(end).slice(0, 10)} · 周内待定` }
    }
  }

  // 3+4. 时段词与钟点（相对时长已直接定位到时刻，不再解析钟点）。
  //      先试时间段「起点 到/至/~ 终点」，两端都解析成功才算区间，否则回退单时刻。
  let clock: { hour: number; minute: number; dayBump: number } | null = null
  let endClock: { hour: number; minute: number; dayBump: number } | null = null
  if (relMs === null) {
    const mRange = rest.match(RE_RANGE)
    let rangeOk = false
    if (mRange && mRange.index !== undefined) {
      const periodA = mRange[1] ?? (impliedPeriod === 'morning' ? '早上' : impliedPeriod === 'evening' ? '晚上' : null)
      const rawStart = clockFromGroups(mRange, 2, 3, 4, 5, 6)
      const rawEnd = clockFromGroups(mRange, 8, 9, 10, 11, 12)
      const start = rawStart ? applyPeriod(rawStart.hour, rawStart.minute, periodA) : null
      // 起止钟点写法完全相同（3点到3点）：视为笔误而非时间段，整体回退单时刻
      const sameRaw =
        rawStart && rawEnd && rawEnd.hour === rawStart.hour && rawEnd.minute === rawStart.minute
      if (start && rawEnd && !sameRaw && rawEnd.hour <= 23 && rawEnd.minute <= 59) {
        // 终点时刻的绝对钟点（跨零点按 +24h 折算），用于与起点比较先后
        const absOf = (c: { hour: number; minute: number; dayBump: number }): number =>
          c.hour + c.minute / 60 + c.dayBump * 24
        const startAbs = absOf(start)
        // 终点时段词缺省时：先继承起点时段（晚上8点到10点半 → 22:30）；
        // 继承后仍不晚于起点、且终点时刻严格早于起点 → 按跨零点折算次日（晚上11点到1点 → 次日01:00）
        const inherited = applyPeriod(rawEnd.hour, rawEnd.minute, periodA)
        let end: { hour: number; minute: number; dayBump: number } | null = null
        if (mRange[7]) {
          const c = applyPeriod(rawEnd.hour, rawEnd.minute, mRange[7])
          // 显式时段词的终点不晚于起点：按次日理解（晚上11点到凌晨1点 → 次日01:00）
          end = c && absOf(c) <= startAbs ? { ...c, dayBump: c.dayBump + 1 } : c
        } else if (inherited && absOf(inherited) > startAbs) {
          end = inherited
        } else if (rawEnd.hour + rawEnd.minute / 60 < start.hour + start.minute / 60) {
          end = { hour: rawEnd.hour, minute: rawEnd.minute, dayBump: 1 }
        }
        // 终点必须晚于起点，否则不是合法区间（如 10点到10点）
        if (end && absOf(end) > startAbs) {
          clock = start
          endClock = end
          rest = rest.slice(0, mRange.index) + ' ' + rest.slice(mRange.index + mRange[0].length)
          rangeOk = true
        }
      }
    }
    if (!rangeOk) {
      const mPeriod = take(RE_PERIOD)
      const period = mPeriod ? mPeriod[1] : impliedPeriod === 'morning' ? '早上' : impliedPeriod === 'evening' ? '晚上' : null
      const mOcc = take(RE_OCLOCK)
      if (mOcc) {
        clock = applyPeriod(parseHour(mOcc[1]), parseMinute(mOcc[2], mOcc[3]), period)
      } else {
        const mColon = take(RE_COLON)
        if (mColon) {
          clock = applyPeriod(Number(mColon[1]), Number(mColon[2]), period)
        } else if (impliedPeriod === 'morning') {
          clock = { hour: 9, minute: 0, dayBump: 0 } // 明早/今早 默认早9点
        } else if (impliedPeriod === 'evening') {
          clock = { hour: 19, minute: 0, dayBump: 0 } // 今晚/明晚 默认晚7点
        }
      }
    }
  }

  // 5. 合成目标时刻
  const hasDate = absDate !== null || dayDelta !== null
  const target = absDate
    ? new Date(absDate.y, absDate.m - 1, absDate.d)
    : new Date(now.getFullYear(), now.getMonth(), now.getDate() + (dayDelta ?? 0))
  let dt: Date | null = null
  if (relMs !== null) {
    dt = new Date(now.getTime() + relMs)
  } else if (clock) {
    dt = new Date(target.getFullYear(), target.getMonth(), target.getDate() + clock.dayBump, clock.hour, clock.minute)
    // 日期完全缺省（兜底为今天）且时刻已过 → 顺延到明天，避免造出过去的日程；用户显式给的日期不挪
    if (!hasDate && dt.getTime() < now.getTime()) {
      dt = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate() + 1, clock.hour, clock.minute)
    }
  }
  // 时间段终点：锚定在起点落位的那天（起点因已过顺延时终点跟着挪），再叠加终点自身跨零点的 +1 天
  let endDt: Date | null = null
  if (dt && endClock) {
    endDt = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate() + endClock.dayBump, endClock.hour, endClock.minute)
    if (endDt.getTime() <= dt.getTime()) endDt = null
  }

  const title = cleanTitle(rest)
  const ok = title.length > 0
  const dateText = (d: Date): string => `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
  const timeText = (d: Date): string => `${pad(d.getHours())}:${pad(d.getMinutes())}`

  if (dt) {
    // 区间回显：同日 10:00-12:00；跨零点标注 次日
    const endText =
      endDt && (endDt.getMonth() !== dt.getMonth() || endDt.getDate() !== dt.getDate())
        ? `次日${timeText(endDt)}`
        : endDt
          ? timeText(endDt)
          : null
    return {
      ok,
      title,
      time: fmtLocal(dt),
      ...(endDt ? { endTime: fmtLocal(endDt) } : {}),
      confidence: 'high',
      timeText: `${relWord(dt, now)} ${dateText(dt)} ${timeText(dt)}${endText ? `-${endText}` : ''}`
    }
  }
  // 只有日期没有钟点：全天日程（不再逼用户补具体时间），标题为空才回落「时间待定」
  if (ok && hasDate) {
    return {
      ok,
      title,
      time: fmtLocal(target),
      allDay: true,
      confidence: 'high',
      timeText: `${relWord(target, now)} ${dateText(target)} 全天`
    }
  }
  return {
    ok,
    title,
    confidence: 'low',
    timeText: hasDate ? `${relWord(target, now)} ${dateText(target)}（时间待定）` : '未能识别时间，请在下方补充'
  }
}
