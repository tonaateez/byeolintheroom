import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AppState, Session, SHOP, ShopItem, Wallet, awardForMinutes, canAfford,
  loadState, priceLabel, saveState, uid,
} from './data'
import { createChatClient, detectSchedule } from './chat'
import type { ByeolMode, RoomScene, WeatherKind } from './room'

type Page = 'room' | 'chat' | 'timer' | 'garden' | 'records'
interface TimerState {
  subjectId: string; mode: 'up' | 'down' | 'pomo'; targetMin: number
  startedAt: number | null; accumulatedSec: number; phase: 'focus' | 'break'
}
const chatClient = createChatClient()
const fmtMin = (m: number) => m >= 60 ? `${Math.floor(m / 60)}h${String(Math.round(m % 60)).padStart(2, '0')}m` : `${Math.round(m)}分`
const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
// study day starts at 04:00
const studyDay = (ts: number) => { const d = new Date(ts); if (d.getHours() < 4) d.setDate(d.getDate() - 1); return dayKey(d) }

export default function App() {
  const [state, setState] = useState<AppState>(loadState)
  const [page, setPage] = useState<Page>('room')
  const [loading, setLoading] = useState(false)
  const [toast, setToast] = useState('')
  const [now, setNow] = useState(Date.now())
  const [bubble, setBubble] = useState('なつみ、来てくれたんだね🌟')
  const [status, setStatus] = useState({ place: 'ラグの上', mode: 'idle' as ByeolMode })
  const [weather, setWeather] = useState<{ kind: WeatherKind; label: string; temp?: number }>({ kind: 'clear', label: '晴れ' })
  const [hourOverride, setHourOverride] = useState<number | null>(null)
  const [weatherOverride, setWeatherOverride] = useState<WeatherKind | null>(null)
  const [light, setLight] = useState(0.85)
  const [timer, setTimer] = useState<TimerState>(() => {
    try { return JSON.parse(localStorage.getItem('byeol-timer') || 'null') ?? defaultTimer() } catch { return defaultTimer() }
  })
  const [lastResult, setLastResult] = useState<string>('')
  const [sheet, setSheet] = useState<'' | 'study' | 'env'>('')
  const [kb, setKb] = useState(false)
  // iPhone: キーボード表示中は見えている範囲にアプリを合わせる
  useEffect(() => {
    const vv = window.visualViewport; if (!vv) return
    const fit = () => {
      const typing = /^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName ?? '')
      const open = typing && window.innerHeight - vv.height > 120
      setKb(open)
      const root = document.documentElement.style
      root.setProperty('--vvh', open ? `${vv.height}px` : '100dvh')
      root.setProperty('--vvt', open ? `${vv.offsetTop}px` : '0px')
    }
    vv.addEventListener('resize', fit); vv.addEventListener('scroll', fit)
    document.addEventListener('focusout', fit)
    return () => { vv.removeEventListener('resize', fit); vv.removeEventListener('scroll', fit); document.removeEventListener('focusout', fit) }
  }, [])
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const bubbleRef = useRef<HTMLDivElement>(null)
  const roomRef = useRef<RoomScene | null>(null)
  const statusRef = useRef(status); statusRef.current = status

  function defaultTimer(): TimerState {
    return { subjectId: 'kouzou', mode: 'pomo', targetMin: 25, startedAt: null, accumulatedSec: 0, phase: 'focus' }
  }
  const update = (fn: (s: AppState) => AppState) => setState(prev => { const next = fn(prev); saveState(next); return next })
  const showToast = (msg: string) => { setToast(msg); setTimeout(() => setToast(''), 3400) }
  useEffect(() => { localStorage.setItem('byeol-timer', JSON.stringify(timer)) }, [timer])
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 500); return () => clearInterval(id) }, [])

  // weather: Open-Meteo (no key), Tokyo default
  useEffect(() => {
    fetch('https://api.open-meteo.com/v1/forecast?latitude=35.68&longitude=139.69&current=temperature_2m,weather_code')
      .then(r => r.json()).then(d => {
        const code = d?.current?.weather_code ?? 0, temp = d?.current?.temperature_2m
        const kind: WeatherKind = code >= 71 && code <= 77 ? 'snow' : code >= 51 ? 'rain' : code >= 2 ? 'cloudy' : 'clear'
        const label = kind === 'snow' ? '雪' : kind === 'rain' ? '雨' : kind === 'cloudy' ? '曇り' : '晴れ'
        setWeather({ kind, label, temp })
      }).catch(() => { /* keep default */ })
  }, [])

  const hour = hourOverride ?? (new Date(now).getHours() + new Date(now).getMinutes() / 60)
  const weatherKind = weatherOverride ?? weather.kind
  const elapsedSec = timer.accumulatedSec + (timer.startedAt ? (now - timer.startedAt) / 1000 : 0)
  const timerRunning = timer.startedAt !== null
  const byeolMode: ByeolMode = timerRunning && timer.phase === 'focus' ? 'studying'
    : timerRunning && timer.phase === 'break' ? 'resting'
    : hour >= 23 || hour < 6 ? 'sleeping' : 'idle'
  const todayMinutes = useMemo(() => {
    const today = studyDay(Date.now())
    return state.sessions.filter(s => studyDay(s.start) === today).reduce((a, s) => a + s.minutes, 0)
  }, [state.sessions])

  // 3D room lifecycle (only mounted on room page; data lives outside)
  useEffect(() => {
    if (page !== 'room' || !canvasRef.current) return
    let scene: RoomScene | null = null; let cancelled = false
    import('./room').then(({ RoomScene }) => {
      if (cancelled || !canvasRef.current) return
      scene = new RoomScene(canvasRef.current, {
      onBubble: (x, y) => {
        const el = bubbleRef.current, parent = canvasRef.current?.parentElement
        if (!el || !parent) return
        const cx = Math.max(84, Math.min(parent.clientWidth - 84, x))
        const cy = Math.max(72 + el.offsetHeight, Math.min(parent.clientHeight - 8, y))
        el.style.transform = `translate(${cx}px, ${cy}px) translate(-50%, -100%)`
      },
        onStatus: (place, mode) => setStatus({ place, mode }),
      })
      roomRef.current = scene
      scene.setEnv(hour, weatherKind); scene.setLight(light)
      scene.setRoomItems(state.roomItems); scene.setEquipped(state.equipped)
      scene.setMode(byeolMode)
    })
    return () => { cancelled = true; scene?.dispose(); roomRef.current = null }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page])
  useEffect(() => { roomRef.current?.setEnv(hour, weatherKind) }, [hour, weatherKind])
  useEffect(() => { roomRef.current?.setLight(light) }, [light])
  useEffect(() => { roomRef.current?.setMode(byeolMode) }, [byeolMode])
  useEffect(() => { roomRef.current?.setRoomItems(state.roomItems); roomRef.current?.setEquipped(state.equipped) }, [state.roomItems, state.equipped])

  const goPage = (p: Page) => {
    if (p === 'room' && page !== 'room') {
      setLoading(true)
      setTimeout(() => { setPage('room'); setLoading(false) }, 2000) // 星が流れるローディング
    } else setPage(p)
  }

  const startStudy = (subjectId: string) => {
    setTimer({ ...timer, subjectId, phase: 'focus', accumulatedSec: 0, startedAt: Date.now() })
    setSheet(''); setBubble('いっしょにがんばろ、なつみ')
  }

  // ---------- chat ----------
  const [chatInput, setChatInput] = useState('')
  const [pendingSchedule, setPendingSchedule] = useState<{ date: string; title: string } | null>(null)
  const sendChat = async (text: string) => {
    const t = text.trim(); if (!t) return
    setChatInput('')
    update(s => ({ ...s, chat: [...s.chat, { id: uid(), from: 'user', text: t, at: Date.now() }] }))
    const sched = detectSchedule(t)
    const next = [...state.schedules].filter(s => s.date >= dayKey(new Date())).sort((a, b) => a.date.localeCompare(b.date))[0]
    const reply = await chatClient.reply(t, {
      hour, weather: weather.label, byeolState: statusRef.current.mode, place: statusRef.current.place,
      todayMinutes: Math.round(todayMinutes),
      nextSchedule: next ? { ...next, days: Math.round((new Date(next.date).getTime() - new Date(dayKey(new Date())).getTime()) / 86400000) } : undefined,
      memories: state.memories.map(m => m.text),
      timerSubject: state.subjects.find(s => s.id === timer.subjectId)?.name,
    })
    const finalText = sched ? `${reply}\n（${sched.date}の${sched.title}、覚えておいていい？）` : reply
    if (sched) setPendingSchedule(sched)
    update(s => ({ ...s, chat: [...s.chat, { id: uid(), from: 'byeol', text: finalText, at: Date.now() }] }))
    setBubble(finalText.split('\n')[0])
  }

  // ---------- timer ----------
  const beep = () => {
    try {
      const ctx = new AudioContext(); const o = ctx.createOscillator(); const g = ctx.createGain()
      o.frequency.value = 880; g.gain.setValueAtTime(0.15, ctx.currentTime)
      g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.8)
      o.connect(g).connect(ctx.destination); o.start(); o.stop(ctx.currentTime + 0.8)
    } catch { /* no audio */ }
  }
  const finishTimer = (save: boolean) => {
    const minutes = elapsedSec / 60
    setTimer({ ...timer, startedAt: null, accumulatedSec: 0, phase: 'focus' })
    if (!save || minutes < 0.05) { setLastResult('タイマーを止めたよ（記録なし）'); return }
    const award = awardForMinutes(minutes)
    const subj = state.subjects.find(s => s.id === timer.subjectId)
    update(s => ({
      ...s,
      sessions: [...s.sessions, { id: uid(), subjectId: timer.subjectId, start: Date.now() - elapsedSec * 1000, minutes, star: true }],
      wallet: { small: s.wallet.small + award.small, big: s.wallet.big + award.big, constellation: s.wallet.constellation + award.constellation },
    }))
    const rare = award.constellation ? ' せいざのほしくずも落ちてきたよ！🌌' : award.big ? ' おおきなほしくずも混ざってる！✨' : ''
    const msg = `${subj?.name} ${fmtMin(minutes)} を記録したよ⭐ ちいさなほしくず +${award.small}${rare}`
    setLastResult(msg); setBubble('おつかれさま、なつみ⭐'); showToast(msg)
  }
  // countdown / pomodoro phase end
  useEffect(() => {
    if (!timerRunning) return
    const target = (timer.phase === 'break' ? 5 : timer.targetMin) * 60
    if (timer.mode !== 'up' && elapsedSec >= target) {
      beep()
      if (timer.mode === 'pomo' && timer.phase === 'focus') {
        const minutes = timer.targetMin, award = awardForMinutes(minutes)
        update(s => ({
          ...s,
          sessions: [...s.sessions, { id: uid(), subjectId: timer.subjectId, start: Date.now() - minutes * 60000, minutes, star: true }],
          wallet: { small: s.wallet.small + award.small, big: s.wallet.big + award.big, constellation: s.wallet.constellation + award.constellation },
        }))
        setTimer({ ...timer, phase: 'break', startedAt: Date.now(), accumulatedSec: 0 })
        setBubble('集中おわり。ソファで休憩しよ？'); showToast(`ポモドーロ完了⭐ ほしくず +${award.small}`)
      } else if (timer.mode === 'pomo') {
        setTimer({ ...timer, phase: 'focus', startedAt: Date.now(), accumulatedSec: 0 })
        setBubble('休憩おわり。もう1セットいく？')
      } else finishTimer(true)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [Math.floor(elapsedSec)])

  const subjectName = (id: string) => state.subjects.find(s => s.id === id)?.name ?? id
  const dateLabel = new Date(now).toLocaleDateString('ja-JP', { month: 'long', day: 'numeric', weekday: 'short' })
  const timeLabel = new Date(now).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' })

  return (
    <div className={`app ${kb ? 'kb' : ''}`}>
      {loading && (
        <div className="loading"><div className="stars" /><div className="loading-text">びょるの部屋へ…</div></div>
      )}
      {toast && <div className="toast glass">{toast}</div>}

      {page === 'room' && (
        <main className="room-page">
          <div className="room-canvas-wrap">
            <canvas ref={canvasRef} />
            <div ref={bubbleRef} className="bubble glass">{bubble}</div>
            <header className="room-head">
              <div><div className="date">{dateLabel}</div><div className="clock">{timeLabel}</div></div>
              <button className="env-btn glass" onClick={() => setSheet('env')} aria-label="照明・時刻・天気を変える">
                {weather.label}{weather.temp !== undefined ? ` ${Math.round(weather.temp)}°` : ''}
              </button>
            </header>
          </div>
          <div className="dock">
            {!kb && (elapsedSec > 0
              ? <button className="study-btn" onClick={() => goPage('timer')}>
                  {subjectName(timer.subjectId)} {!timerRunning ? '一時停止中' : timer.phase === 'break' ? '休憩中' : '集中中'} {fmtClock(elapsedSec)}
                </button>
              : <button className="study-btn" onClick={() => setSheet('study')}>勉強する</button>)}
            <div className="room-talk">
              <input value={chatInput} onChange={e => setChatInput(e.target.value)} enterKeyHint="send"
                onKeyDown={e => e.key === 'Enter' && !e.nativeEvent.isComposing && sendChat(chatInput)} placeholder="びょるに話しかけてみて" />
              <button onPointerDown={e => e.preventDefault()} onClick={() => sendChat(chatInput)}>送る</button>
            </div>
          </div>
          {sheet && (
            <div className="scrim" onClick={() => setSheet('')}>
              <div className="sheet" onClick={e => e.stopPropagation()}>
                {sheet === 'study' ? <>
                  <h2>何を勉強する？</h2>
                  <div className="chips">
                    {state.subjects.map(sub => (
                      <button key={sub.id} className="chip" onClick={() => startStudy(sub.id)}><i style={{ background: sub.color }} />{sub.name}</button>
                    ))}
                  </div>
                  <p className="muted">選ぶとタイマーが始まるよ（{timer.mode === 'up' ? 'カウントアップ' : `${timer.mode === 'pomo' ? 'ポモドーロ' : 'カウントダウン'} ${timer.targetMin}分`}）</p>
                </> : <>
                  <h2>部屋の雰囲気</h2>
                  <label>照明<input type="range" min={0} max={1} step={0.05} value={light} onChange={e => setLight(+e.target.value)} /></label>
                  <label>時刻<select value={hourOverride ?? ''} onChange={e => setHourOverride(e.target.value === '' ? null : +e.target.value)}>
                    <option value="">自動</option><option value={7}>朝</option><option value={12}>昼</option><option value={18}>夕方</option><option value={22}>夜</option>
                  </select></label>
                  <label>天気<select value={weatherOverride ?? ''} onChange={e => setWeatherOverride((e.target.value || null) as WeatherKind | null)}>
                    <option value="">自動</option><option value="clear">晴れ</option><option value="cloudy">曇り</option><option value="rain">雨</option><option value="snow">雪</option>
                  </select></label>
                </>}
              </div>
            </div>
          )}
        </main>
      )}

      {page === 'chat' && (
        <main className="page">
          <h1>会話</h1>
          <div className="chat-log">
            {state.chat.length === 0 && <p className="muted">びょるに話しかけてみて。「今何してるの？」「夜ご飯は何食べたの？」とか。</p>}
            {state.chat.map(m => <div key={m.id} className={`msg ${m.from}`}>{m.text}</div>)}
            {pendingSchedule && (
              <div className="msg byeol">
                <button className="pill" onClick={() => {
                  update(s => ({
                    ...s, schedules: [...s.schedules, { id: uid(), ...pendingSchedule }],
                    memories: [...s.memories, { id: uid(), text: `${pendingSchedule.date} ${pendingSchedule.title}`, createdAt: Date.now() }],
                  })); setPendingSchedule(null); showToast('覚えたよ。前日に声かけるね')
                }}>覚えておいて</button>{' '}
                <button className="pill ghost" onClick={() => setPendingSchedule(null)}>いいよ</button>
              </div>
            )}
          </div>
          <div className="row glass-bar chat-bar">
            <input value={chatInput} onChange={e => setChatInput(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && sendChat(chatInput)} placeholder="びょるに話しかけてみて" />
            <button className="pill" onClick={() => sendChat(chatInput)}>送る</button>
          </div>
          <h2>記憶ノート</h2>
          {state.memories.length === 0 && <p className="muted">まだ何も覚えていないよ。試験日とか教えてね。</p>}
          {state.memories.map(m => (
            <div key={m.id} className="row card"><span>{m.text}</span>
              <button className="ghost" onClick={() => update(s => ({ ...s, memories: s.memories.filter(x => x.id !== m.id) }))}>消す</button></div>
          ))}
        </main>
      )}

      {page === 'timer' && (
        <TimerPage state={state} update={update} timer={timer} setTimer={setTimer}
          elapsedSec={elapsedSec} finishTimer={finishTimer} lastResult={lastResult}
          goRoom={() => goPage('room')} showToast={showToast} />
      )}

      {page === 'garden' && (
        <GardenPage state={state} update={update} showToast={showToast}
          onGive={(item: ShopItem) => { setBubble(item.reaction); showToast(`${item.emoji} ${item.name}を一緒に楽しんだよ`) }} />
      )}

      {page === 'records' && <RecordsPage state={state} update={update} showToast={showToast} />}

      <nav className="tabbar glass">
        {([['room', '部屋'], ['chat', '会話'], ['timer', 'todo・タイマー'], ['garden', '箱庭'], ['records', '記録']] as [Page, string][]).map(([p, label]) => (
          <button key={p} className={page === p ? 'active' : ''} onClick={() => goPage(p)}>{label}</button>
        ))}
      </nav>
    </div>
  )
}
const fmtClock = (sec: number) => `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(Math.floor(sec % 60)).padStart(2, '0')}`

// ---------------- timer / todo / schedule page ----------------
function TimerPage(props: any) {
  const { state, update, timer, setTimer, elapsedSec, finishTimer, lastResult, goRoom, showToast } = props
  const [todoText, setTodoText] = useState('')
  const [schedDate, setSchedDate] = useState(''); const [schedTitle, setSchedTitle] = useState('')
  const running = timer.startedAt !== null
  const remaining = timer.mode === 'up' ? elapsedSec : Math.max(0, (timer.phase === 'break' ? 5 : timer.targetMin) * 60 - elapsedSec)
  return (
    <main className="page">
      <h1>todo・タイマー</h1>
      <section className="card">
        <div className="chips">
          {state.subjects.map((s: any) => (
            <button key={s.id} className={`chip ${timer.subjectId === s.id ? 'on' : ''}`}
              style={{ borderColor: s.color }} onClick={() => setTimer({ ...timer, subjectId: s.id })}>
              <i style={{ background: s.color }} />{s.name}</button>
          ))}
        </div>
        <div className="chips">
          {([['up', 'カウントアップ'], ['down', 'カウントダウン'], ['pomo', 'ポモドーロ']] as const).map(([m, label]) => (
            <button key={m} className={`chip ${timer.mode === m ? 'on' : ''}`}
              onClick={() => setTimer({ ...timer, mode: m, phase: 'focus', accumulatedSec: 0, startedAt: null })}>{label}</button>
          ))}
          {timer.mode !== 'up' && (
            <label className="muted">{timer.mode === 'pomo' ? '集中' : ''} <input type="number" min={1} max={180} value={timer.targetMin}
              onChange={e => setTimer({ ...timer, targetMin: Math.max(1, +e.target.value || 25) })} style={{ width: 56 }} /> 分</label>
          )}
        </div>
        <div className="big-clock">{fmtClock(remaining)}</div>
        <p className="muted center">{running ? (timer.phase === 'break' ? 'びょるはソファで休憩中' : 'びょるは机で一緒に集中中') : '科目を選んで始めると、びょるが机に来るよ'}</p>
        <div className="row center">
          {!running && elapsedSec === 0 && <button className="pill big" onClick={() => { setTimer({ ...timer, startedAt: Date.now() }); showToast('タイマー開始。部屋でびょるが机に向かったよ') }}>はじめる</button>}
          {running && <button className="pill" onClick={() => setTimer({ ...timer, startedAt: null, accumulatedSec: elapsedSec })}>一時停止</button>}
          {!running && elapsedSec > 0 && <button className="pill" onClick={() => setTimer({ ...timer, startedAt: Date.now() })}>再開</button>}
          {elapsedSec > 0 && <button className="pill" onClick={() => finishTimer(true)}>終わって記録する</button>}
          {elapsedSec > 0 && <button className="pill ghost" onClick={() => finishTimer(false)}>記録せず止める</button>}
        </div>
        {lastResult && <div className="result">{lastResult} <button className="ghost" onClick={goRoom}>部屋でびょるを見る</button></div>}
      </section>

      <h2>今日のtodo</h2>
      <div className="row glass-bar">
        <input value={todoText} onChange={e => setTodoText(e.target.value)} placeholder="やることを追加"
          onKeyDown={e => { if (e.key === 'Enter' && todoText.trim()) { update((s: AppState) => ({ ...s, todos: [...s.todos, { id: uid(), text: todoText.trim(), done: false }] })); setTodoText('') } }} />
        <button className="pill" onClick={() => { if (todoText.trim()) { update((s: AppState) => ({ ...s, todos: [...s.todos, { id: uid(), text: todoText.trim(), done: false }] })); setTodoText('') } }}>追加</button>
      </div>
      {state.todos.map((t: any) => (
        <div key={t.id} className="row card">
          <label className={t.done ? 'done' : ''}><input type="checkbox" checked={t.done}
            onChange={() => update((s: AppState) => ({ ...s, todos: s.todos.map(x => x.id === t.id ? { ...x, done: !x.done } : x) }))} /> {t.text}</label>
          <span>
            <button className="ghost" onClick={() => { setTimer({ ...timer, startedAt: Date.now(), accumulatedSec: 0, phase: 'focus' }); showToast(`「${t.text}」のタイマーを始めたよ`) }}>タイマー開始</button>
            <button className="ghost" onClick={() => update((s: AppState) => ({ ...s, todos: s.todos.filter(x => x.id !== t.id) }))}>消す</button>
          </span>
        </div>
      ))}

      <h2>予定</h2>
      <div className="row glass-bar">
        <input type="date" value={schedDate} onChange={e => setSchedDate(e.target.value)} />
        <input value={schedTitle} onChange={e => setSchedTitle(e.target.value)} placeholder="試験・締切など" />
        <button className="pill" onClick={() => {
          if (schedDate && schedTitle.trim()) {
            update((s: AppState) => ({ ...s, schedules: [...s.schedules, { id: uid(), date: schedDate, title: schedTitle.trim() }] }))
            setSchedTitle(''); showToast('予定を入れたよ。前日にびょるが声をかけるね')
          }
        }}>追加</button>
      </div>
      {[...state.schedules].sort((a: any, b: any) => a.date.localeCompare(b.date)).map((s: any) => (
        <div key={s.id} className="row card"><span>{s.date}　{s.title}</span>
          <button className="ghost" onClick={() => update((st: AppState) => ({ ...st, schedules: st.schedules.filter(x => x.id !== s.id) }))}>消す</button></div>
      ))}
    </main>
  )
}

// ---------------- garden / shop ----------------
function GardenPage({ state, update, showToast, onGive }: any) {
  const w: Wallet = state.wallet
  const buy = (item: ShopItem) => {
    if (!canAfford(w, item.price)) { showToast('ほしくずが足りないよ。勉強して集めよう'); return }
    update((s: AppState) => ({
      ...s,
      wallet: { small: s.wallet.small - (item.price.small ?? 0), big: s.wallet.big - (item.price.big ?? 0), constellation: s.wallet.constellation - (item.price.constellation ?? 0) },
      inventory: { ...s.inventory, [item.id]: (s.inventory[item.id] ?? 0) + 1 },
      roomItems: item.kind === 'furniture' && !s.roomItems.includes(item.id) ? [...s.roomItems, item.id] : s.roomItems,
      equipped: ['head', 'outfit', 'shoes'].includes(item.kind) ? { ...s.equipped, [item.kind]: item.id } : s.equipped,
    }))
    showToast(`${item.emoji} ${item.name}を買ったよ。${item.kind === 'furniture' ? '部屋に置いたよ' : ['head', 'outfit', 'shoes'].includes(item.kind) ? 'びょるが着替えたよ' : '「一緒に」であげられるよ'}`)
  }
  const give = (item: ShopItem) => {
    if (!(state.inventory[item.id] > 0)) return
    update((s: AppState) => ({ ...s, inventory: { ...s.inventory, [item.id]: s.inventory[item.id] - 1 } }))
    onGive(item)
  }
  const groups: [string, ShopItem['kind'][]][] = [
    ['のみもの・おやつ・ごはん（消費）', ['drink', 'snack', 'meal']],
    ['家具', ['furniture']], ['着せ替え', ['head', 'outfit', 'shoes']],
  ]
  return (
    <main className="page">
      <h1>箱庭</h1>
      <section className="card wallet">
        <div>✦ ちいさな <b>{w.small}</b></div><div>⭐ おおきな <b>{w.big}</b></div><div>🌌 せいざ <b>{w.constellation}</b></div>
      </section>
      <div className="row">
        <button className="pill" disabled={w.small < 30} onClick={() => update((s: AppState) => ({ ...s, wallet: { ...s.wallet, small: s.wallet.small - 30, big: s.wallet.big + 1 } }))}>ちいさな30 → おおきな1</button>
        <button className="pill ghost" disabled={w.big < 1} onClick={() => update((s: AppState) => ({ ...s, wallet: { ...s.wallet, small: s.wallet.small + 30, big: s.wallet.big - 1 } }))}>おおきな1 → ちいさな30</button>
      </div>
      <p className="muted">1分でちいさな1個、上限なし。稀におおきな／せいざも落ちてくるよ。あげなくても罰はないよ。</p>
      {groups.map(([label, kinds]) => (
        <div key={label}><h2>{label}</h2><div className="shop-grid">
          {SHOP.filter(i => kinds.includes(i.kind)).map(item => {
            const owned = state.inventory[item.id] ?? 0
            const consumable = ['drink', 'snack', 'meal'].includes(item.kind)
            return (
              <div key={item.id} className="card shop-item">
                <div className="shop-emoji">{item.emoji}</div>
                <div>{item.name}</div>
                <div className="muted">{priceLabel(item.price)}{owned > 0 ? ` ・ 所持 ${owned}` : ''}</div>
                <div className="row">
                  <button className="pill" onClick={() => buy(item)}>買う</button>
                  {consumable && <button className="pill ghost" disabled={owned === 0} onClick={() => give(item)}>一緒に</button>}
                  {!consumable && owned > 0 && item.kind === 'furniture' && (
                    <button className="pill ghost" onClick={() => update((s: AppState) => ({
                      ...s, roomItems: s.roomItems.includes(item.id) ? s.roomItems.filter(x => x !== item.id) : [...s.roomItems, item.id],
                    }))}>{state.roomItems.includes(item.id) ? 'しまう' : '置く'}</button>)}
                  {!consumable && owned > 0 && ['head', 'outfit', 'shoes'].includes(item.kind) && (
                    <button className="pill ghost" onClick={() => update((s: AppState) => ({
                      ...s, equipped: { ...s.equipped, [item.kind]: s.equipped[item.kind as 'head'] === item.id ? undefined : item.id },
                    }))}>{state.equipped[item.kind] === item.id ? '脱ぐ' : '着る'}</button>)}
                </div>
              </div>
            )
          })}
        </div></div>
      ))}
    </main>
  )
}

// ---------------- records ----------------
function RecordsPage({ state, update, showToast }: any) {
  const [tab, setTab] = useState<'year' | 'month' | 'day'>('day')
  const [cursor, setCursor] = useState(new Date())
  const [manual, setManual] = useState({ subjectId: 'kouzou', date: dayKey(new Date()), start: '21:00', minutes: 60 })
  const sessions: Session[] = state.sessions
  const move = (dir: number) => {
    const d = new Date(cursor)
    if (tab === 'year') d.setFullYear(d.getFullYear() + dir)
    else if (tab === 'month') d.setMonth(d.getMonth() + dir)
    else d.setDate(d.getDate() + dir)
    setCursor(d)
  }
  const inPeriod = (s: Session) => {
    const d = new Date(s.start)
    if (tab === 'year') return d.getFullYear() === cursor.getFullYear()
    if (tab === 'month') return d.getFullYear() === cursor.getFullYear() && d.getMonth() === cursor.getMonth()
    return studyDay(s.start) === dayKey(cursor)
  }
  const period = sessions.filter(inPeriod)
  const total = period.reduce((a, s) => a + s.minutes, 0)
  const bars = useMemo(() => {
    const n = tab === 'year' ? 12 : new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0).getDate()
    return Array.from({ length: n }, (_, i) => {
      const segs = state.subjects.map((sub: any) => ({
        color: sub.color,
        minutes: period.filter(s => s.subjectId === sub.id &&
          (tab === 'year' ? new Date(s.start).getMonth() === i : new Date(s.start).getDate() === i + 1))
          .reduce((a, s) => a + s.minutes, 0),
      })).filter((x: any) => x.minutes > 0)
      return { label: tab === 'year' ? `${i + 1}月` : `${i + 1}`, segs, total: segs.reduce((a: number, x: any) => a + x.minutes, 0) }
    })
  }, [tab, cursor, state.sessions])
  const maxBar = Math.max(60, ...bars.map(b => b.total))
  const title = tab === 'year' ? `${cursor.getFullYear()}年`
    : tab === 'month' ? `${cursor.getFullYear()}年${cursor.getMonth() + 1}月`
    : cursor.toLocaleDateString('ja-JP', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'short' })

  // day grid: hours vertical (4:00 start), 6 blocks of 10min horizontal, minute-level partial fill
  const dayGrid = () => {
    const rows = []
    for (let h = 0; h < 24; h++) {
      const hour = (h + 4) % 24
      const blocks = []
      for (let b = 0; b < 6; b++) {
        const segs: { color: string; frac: number }[] = []
        for (const s of period) {
          const start = new Date(s.start)
          const startMin = start.getHours() * 60 + start.getMinutes() + (start.getHours() < 4 ? 1440 : 0)
          const blockStart = (hour + (hour < 4 ? 24 : 0)) * 60 + b * 10
          const overlap = Math.max(0, Math.min(startMin + s.minutes, blockStart + 10) - Math.max(startMin, blockStart))
          if (overlap > 0) segs.push({ color: state.subjects.find((x: any) => x.id === s.subjectId)?.color ?? '#999', frac: overlap / 10 })
        }
        blocks.push(<div key={b} className="block">{segs.map((sg, i) => (
          <i key={i} style={{ background: sg.color, width: `${Math.min(1, sg.frac) * 100}%` }} />))}</div>)
      }
      rows.push(<div key={h} className="grid-row"><span className="hour">{hour}</span>{blocks}</div>)
    }
    return rows
  }
  const pose = total >= 180 ? '星を掲げて喜ぶびょる' : total >= 120 ? '伸びをするびょる' : total >= 60 ? '机で集中するびょる' : '本を持つびょる'
  const shareImage = () => {
    const c = document.createElement('canvas'); c.width = 1080; c.height = 1920
    const x = c.getContext('2d')!
    const grad = x.createLinearGradient(0, 0, 0, 1920)
    grad.addColorStop(0, '#1b2745'); grad.addColorStop(1, '#3a4f7a')
    x.fillStyle = grad; x.fillRect(0, 0, 1080, 1920)
    for (let i = 0; i < 160; i++) { x.fillStyle = `rgba(255,255,255,${Math.random() * 0.8})`; x.fillRect(Math.random() * 1080, Math.random() * 1200, 3, 3) }
    x.fillStyle = '#f7efdd'; x.textAlign = 'center'
    x.font = '64px sans-serif'; x.fillText(title, 540, 180)
    x.font = '110px sans-serif'; x.fillText(fmtMin(total), 540, 330)
    x.font = '44px sans-serif'; x.fillText(pose, 540, 430)
    // simple byeol: star hair + face (pose tier changes the caption & star size)
    const starR = total >= 180 ? 190 : total >= 60 ? 160 : 135
    x.save(); x.translate(540, 760); x.fillStyle = '#f7efdd'; x.beginPath()
    for (let i = 0; i < 10; i++) {
      const r = i % 2 === 0 ? starR : starR * 0.68, a = (i / 10) * Math.PI * 2 - Math.PI / 2
      i === 0 ? x.moveTo(Math.cos(a) * r, Math.sin(a) * r) : x.lineTo(Math.cos(a) * r, Math.sin(a) * r)
    }
    x.closePath(); x.fill(); x.restore()
    x.fillStyle = '#ffe9d6'; x.beginPath(); x.arc(540, 790, 105, 0, 7); x.fill()
    x.fillStyle = '#1d3260'
    x.beginPath(); x.arc(500, 780, 20, 0, 7); x.arc(580, 780, 20, 0, 7); x.fill()
    x.fillStyle = '#7d9fbd'; x.fillRect(455, 900, 170, 190)
    x.fillStyle = '#f7efdd'; x.font = '40px sans-serif'
    state.subjects.forEach((sub: any, i: number) => {
      const m = period.filter(s => s.subjectId === sub.id).reduce((a, s) => a + s.minutes, 0)
      if (m > 0) { x.fillStyle = sub.color; x.fillText(`${sub.name} ${fmtMin(m)}`, 540, 1250 + i * 64) }
    })
    x.fillStyle = 'rgba(247,239,221,.75)'; x.font = '36px sans-serif'
    x.fillText('びょるの部屋', 540, 1820)
    const a = document.createElement('a')
    a.download = `byeol-${dayKey(cursor)}.png`; a.href = c.toDataURL('image/png'); a.click()
    showToast('共有画像（1080×1920）を保存したよ')
  }

  return (
    <main className="page">
      <h1>記録</h1>
      <div className="chips">
        {([['year', '年'], ['month', '月'], ['day', '日']] as const).map(([t, label]) => (
          <button key={t} className={`chip ${tab === t ? 'on' : ''}`} onClick={() => setTab(t)}>{label}</button>
        ))}
      </div>
      <div className="row"><button className="ghost" onClick={() => move(-1)}>‹ 前</button>
        <b>{title}</b><span className="muted">合計 {fmtMin(total)}</span>
        <button className="ghost" onClick={() => move(1)}>次 ›</button></div>

      {tab !== 'day' && (
        <section className="card">
          <div className="bars">
            {bars.map((b, i) => (
              <div key={i} className="bar-col" title={`${b.label} ${fmtMin(b.total)}`}>
                <div className="bar-stack" style={{ height: `${(b.total / maxBar) * 100}%` }}>
                  {b.segs.map((sg: any, j: number) => <i key={j} style={{ background: sg.color, flexGrow: sg.minutes }} />)}
                </div>
                {(tab === 'year' || (i + 1) % 5 === 0 || i === 0) && <span>{b.label}</span>}
              </div>
            ))}
          </div>
          <div className="legend">{state.subjects.map((s: any) => (
            <span key={s.id}><i style={{ background: s.color }} />{s.name} {fmtMin(period.filter(x => x.subjectId === s.id).reduce((a, x) => a + x.minutes, 0))}</span>
          ))}</div>
        </section>
      )}
      {tab === 'month' && (
        <section className="card calendar">
          {bars.map((b, i) => (
            <div key={i} className="cal-cell" style={{ opacity: b.total ? 0.35 + Math.min(0.65, b.total / 240) : 0.18 }}
              onClick={() => { setCursor(new Date(cursor.getFullYear(), cursor.getMonth(), i + 1)); setTab('day') }}>
              {i + 1}{b.total > 0 ? '⭐' : ''}
            </div>
          ))}
        </section>
      )}
      {tab === 'day' && (
        <section className="card">
          <div className="day-head"><span>μ {fmtMin(total)}</span><span className="muted">{pose}</span></div>
          <div className="day-grid">{dayGrid()}</div>
          {period.map(s => (
            <div key={s.id} className="row">
              <span><i className="dot" style={{ background: state.subjects.find((x: any) => x.id === s.subjectId)?.color }} />
                {new Date(s.start).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' })} {state.subjects.find((x: any) => x.id === s.subjectId)?.name} {fmtMin(s.minutes)} {s.star ? '⭐' : ''}</span>
              <button className="ghost" onClick={() => update((st: AppState) => ({ ...st, sessions: st.sessions.filter(x => x.id !== s.id) }))}>消す</button>
            </div>
          ))}
          <button className="pill" onClick={shareImage}>共有画像を作る（1080×1920）</button>
        </section>
      )}

      <h2>手入力で記録</h2>
      <section className="card">
        <div className="chips">{state.subjects.map((s: any) => (
          <button key={s.id} className={`chip ${manual.subjectId === s.id ? 'on' : ''}`}
            onClick={() => setManual({ ...manual, subjectId: s.id })}><i style={{ background: s.color }} />{s.name}</button>
        ))}</div>
        <div className="row">
          <input type="date" value={manual.date} onChange={e => setManual({ ...manual, date: e.target.value })} />
          <input type="time" value={manual.start} onChange={e => setManual({ ...manual, start: e.target.value })} />
          <label><input type="number" min={1} value={manual.minutes} style={{ width: 64 }}
            onChange={e => setManual({ ...manual, minutes: Math.max(1, +e.target.value || 1) })} /> 分</label>
          <button className="pill" onClick={() => {
            const start = new Date(`${manual.date}T${manual.start}`).getTime()
            const award = awardForMinutes(manual.minutes)
            update((s: AppState) => ({
              ...s,
              sessions: [...s.sessions, { id: uid(), subjectId: manual.subjectId, start, minutes: manual.minutes, star: true }],
              wallet: { small: s.wallet.small + award.small, big: s.wallet.big + award.big, constellation: s.wallet.constellation + award.constellation },
            }))
            showToast(`記録したよ⭐ ほしくず +${award.small}`)
          }}>記録する</button>
        </div>
      </section>
    </main>
  )
}
