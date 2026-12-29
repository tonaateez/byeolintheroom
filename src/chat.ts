// ---- conversation layer ----
// LocalDialogueClient is the fallback. WorkersAIClient posts to a Cloudflare
// Worker (set VITE_CHAT_API_URL) and falls back to local on any failure.
export interface ChatContext {
  hour: number; weather: string; byeolState: string; place: string;
  todayMinutes: number; nextSchedule?: { date: string; title: string; days: number };
  memories: string[]; timerSubject?: string;
}
export interface ChatClient {
  reply(input: string, ctx: ChatContext): Promise<string>
}
const pick = (arr: string[]) => arr[Math.floor(Math.random() * arr.length)]
const DINNERS = ['星空スープとパン', 'おにぎりとお味噌汁', 'ホットミルクとクッキー', '野菜のポトフ', '星型オムライス']
const LUNCHES = ['サンドイッチ', 'おにぎり', '星型パンケーキ', 'スープとサラダ']

export class LocalDialogueClient implements ChatClient {
  async reply(input: string, ctx: ChatContext): Promise<string> {
    const t = input.trim()
    const h = ctx.hour
    // --- questions ABOUT BYEOL (subject = byeol herself) ---
    if (/(何|なに).*(食べた|たべた)|ご飯.*(何|なに)/.test(t) && !/なつみ|私|わたし/.test(t)) {
      if (/夜|夕|晩/.test(t) || h >= 17) return pick([
        `私の夜ご飯？${pick(DINNERS)}を食べたよ。なつみは何食べたの？`,
        `今日は${pick(DINNERS)}だったよ。あったかくて、ほっとした。なつみは？`,
      ])
      if (/昼/.test(t)) return `お昼は${pick(LUNCHES)}だったよ。なつみはお昼食べた？`
      if (/朝/.test(t)) return '朝はホットミルクと星型トーストだよ。なつみは朝ご飯食べられた？'
      return `私？さっき${h >= 17 ? pick(DINNERS) : pick(LUNCHES)}を食べたところだよ。なつみは？`
    }
    if (/(何|なに)して(る|いる|た)|今.*どうして/.test(t)) {
      const byState: Record<string, string[]> = {
        studying: [`なつみと一緒に${ctx.timerSubject ?? '勉強'}してるよ。集中、集中…`, '机で一緒に勉強中だよ。もう少しがんばろ？'],
        resting: ['ソファでちょっと休憩してたよ。なつみも肩の力抜いてね', 'ぼーっと窓の外見てた。雲がゆっくり流れてるよ'],
        sleeping: ['…ん、寝てたよ。なつみ、まだ起きてるの？無理しないでね', 'ベッドでごろんしてた。おやすみの時間だよ、なつみ'],
        idle: [`${ctx.place}でなつみが来るの待ってたよ`, `部屋でのんびりしてたよ。${ctx.weather}の空、きれいだね`],
      }
      return pick(byState[ctx.byeolState] ?? byState.idle)
    }
    if (/元気|げんき/.test(t)) return pick(['元気だよ。なつみが来てくれたから、なおさらね', 'うん、元気。なつみはどう？疲れてない？'])
    if (/好きな(もの|食べ物|こと)|趣味/.test(t)) return pick([
      '好きなのは、夜の窓と、ホットミルクと、なつみと勉強する時間だよ',
      '星を数えるのが好き。あと、プリンも。なつみは何が好き？',
    ])
    if (/名前|誰|だれ/.test(t)) return '私はびょる。별、韓国語で星っていう意味だよ。なつみのそばの小さな星だよ'
    if (/かわいい|可愛い/.test(t)) return pick(['えへへ、ありがとう。なつみに言われると星が光っちゃう', 'ありがとう…照れるな。なつみもかわいいよ'])
    // --- about the user / shared life ---
    if (/疲れた|つかれた|しんどい/.test(t)) return pick([
      'おつかれさま、なつみ。今日はもう十分がんばったよ。温かいもの飲も？',
      '疲れた日は、星ひとつ分だけでも進んでるよ。休憩しよ、私もソファ行くね',
    ])
    if (/眠い|ねむい/.test(t)) return h >= 21 ? '眠いね。私もベッド行くから、なつみもそろそろおやすみしよ？' : '眠いときは15分だけ目を閉じると回復するよ。私、見張ってるね'
    if (/お腹.*(すいた|空いた)|おなか/.test(t)) return 'お腹すいたね。箱庭のみものやおやつ、一緒に食べよ？なつみも何か食べられたらいいな'
    if (/試験|テスト/.test(t)) {
      if (ctx.nextSchedule) return `${ctx.nextSchedule.title}、${ctx.nextSchedule.days === 0 ? '今日だね' : ctx.nextSchedule.days === 1 ? '明日だね' : `あと${ctx.nextSchedule.days}日だね`}。頑張ってきたもんね、大丈夫だよ`
      return '試験か…いつあるの？教えてくれたら覚えておいて、前日に声かけるよ'
    }
    if (/勉強|作業/.test(t) && /(始める|する|やる|がんばる)/.test(t)) return pick(['いいね、私も机に行くね。一緒に集中しよ', 'うん、そばにいるよ。科目を選んでタイマー始めよ？'])
    if (/(終わった|おわった|できた)/.test(t)) return pick(['おつかれさま！星がまたひとつ増えたね⭐', 'よくがんばったね、なつみ。記録に残そ？'])
    if (/今日.*(勉強|何分|どれくらい)/.test(t)) return ctx.todayMinutes > 0
      ? `今日はもう${ctx.todayMinutes}分だよ。星が${ctx.todayMinutes}個分、光ってるね`
      : '今日はまだこれからだね。5分だけでも一緒にやろ？'
    if (/天気/.test(t)) return `今は${ctx.weather}だよ。窓の外、見てみて。${/雨/.test(ctx.weather) ? '雨の音、落ち着くね' : '空がきれいだよ'}`
    if (/ありがとう/.test(t)) return pick(['どういたしまして。なつみと一緒だと楽しいよ', 'えへへ、こちらこそありがとう'])
    if (/おはよう/.test(t)) return 'おはよう、なつみ。よく眠れた？今日もそばにいるね'
    if (/おやすみ/.test(t)) return 'おやすみ、なつみ。いい夢見てね🌙 私もベッド行くね'
    if (/ただいま/.test(t)) return 'おかえり、なつみ。待ってたよ。今日はどうだった？'
    if (/行ってきます|いってきます/.test(t)) return 'いってらっしゃい、なつみ。部屋で待ってるね。気をつけてね'
    if (/明日.*(早い|朝)/.test(t)) return '明日朝早いんだね…大変だね。今日は早めに休も？私も早く寝るね'
    if (/\?$|？$/.test(t)) return pick([
      'うーん、どうだろう。なつみはどう思う？',
      '考えたことなかったな。教えて、なつみ？',
      `私の部屋から見るとね、${ctx.weather}の空みたいに、きっと大丈夫だと思うよ`,
    ])
    return pick([
      'うん、聞いてるよ。それで、なつみはどう感じたの？',
      `そうなんだね。${ctx.place}から聞いてたよ。もっと教えて？`,
      'へえ…なつみの話、好きだよ。続き聞かせて',
      'うんうん。今日のなつみ、なんだか星みたいに光ってるね',
    ])
  }
}

export class WorkersAIClient implements ChatClient {
  constructor(private endpoint: string, private fallback: ChatClient) {}
  async reply(input: string, ctx: ChatContext): Promise<string> {
    try {
      const res = await fetch(this.endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: input, context: ctx }),
        signal: AbortSignal.timeout(8000),
      })
      if (!res.ok) throw new Error(String(res.status))
      const data = await res.json()
      if (typeof data.reply === 'string' && data.reply) return data.reply
      throw new Error('bad reply')
    } catch {
      return this.fallback.reply(input, ctx) // AIが止まっても台詞エンジンへ戻る
    }
  }
}
export function createChatClient(): ChatClient {
  const local = new LocalDialogueClient()
  const url = (import.meta as any).env?.VITE_CHAT_API_URL as string | undefined
  return url ? new WorkersAIClient(url, local) : local
}
// detect a date worth remembering, e.g. 「来月5日から試験」「12月30日に面接」
export function detectSchedule(t: string): { date: string; title: string } | null {
  const now = new Date()
  const mk = (d: Date, title: string) => ({ date: d.toISOString().slice(0, 10), title })
  let m = t.match(/来月\s*(\d{1,2})日/)
  if (m) { const d = new Date(now.getFullYear(), now.getMonth() + 1, +m[1]); return mk(d, /試験/.test(t) ? '試験' : '予定') }
  m = t.match(/(\d{1,2})月\s*(\d{1,2})日/)
  if (m) { const d = new Date(now.getFullYear(), +m[1] - 1, +m[2]); if (d < now) d.setFullYear(d.getFullYear() + 1); return mk(d, /試験/.test(t) ? '試験' : '予定') }
  m = t.match(/(?:今月)?\s*(\d{1,2})日.*(試験|面接|締切|予定)/)
  if (m) { const d = new Date(now.getFullYear(), now.getMonth(), +m[1]); if (d < now) d.setMonth(d.getMonth() + 1); return mk(d, m[2]) }
  if (/明日.*(試験|面接|締切)/.test(t)) { const d = new Date(now); d.setDate(d.getDate() + 1); return mk(d, '試験') }
  return null
}
