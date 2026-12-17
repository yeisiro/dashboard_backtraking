import { useState, type ReactNode } from 'react'
import {
  BadgePercent,
  Receipt,
  ChevronRight,
  ChevronLeft,
  X,
  Copy,
  Check,
  Plus,
  FileUp,
  FileSpreadsheet,
  Loader2,
  CircleAlert,
  AlertTriangle,
  Mail,
  Lock,
  Clock,
} from 'lucide-react'

// V3 · My Company → Fuel cards → "Your fuel data" (S127·AP·1, 2026-12-17).
// Any org turns on its negotiated discounted prices and its real fuel
// transactions on its own, instead of the hand-built APL pipeline:
//  · per file type it picks a supported format,
//  · uploads a file and reviews accepted / rejected rows before loading it,
//  · or forwards the file to an efRouting inbox and turns on daily updates
//    (only after one file of that format was processed successfully),
//  · or asks for a new format with a sample file and follows its status.
// The first valid prices file creates the org's private fuel card.

export type FuelFileKind = 'prices' | 'transactions'

export interface FuelFormat {
  id: string
  kind: FuelFileKind
  name: string
  file: string
}

export const FUEL_FORMATS: FuelFormat[] = [
  { id: 'loves-prices', kind: 'prices', name: "Love's discounted prices", file: 'prcqte.xlsx · sheet LovesPrices' },
  { id: 'loves-tx', kind: 'transactions', name: "Love's transactions", file: 'transactions_unit_report….csv' },
]

export const FUEL_INBOX = 'alerts@efrouting.com'

type FormatReqStatus = 'requested' | 'in-process' | 'available'
export interface FormatRequest {
  id: string
  provider: string
  sample: string
  status: FormatReqStatus
  at: Date
}

export interface FuelFileResult {
  at: Date
  via: 'upload' | 'email'
  file: string
  rows: number
  accepted: number
  rejected: number
  error?: string
}

export interface FuelFeed {
  format: string | null
  okFormats: string[] // formats with at least one file processed successfully
  senders: string[]
  daily: boolean
  last: FuelFileResult | null
  missedToday: boolean
  request: FormatRequest | null
}

export interface FuelData {
  prices: FuelFeed
  transactions: FuelFeed
  privateCard: string | null
  customFormats: FuelFormat[]
  failNext: boolean // prototype: the next file fails to process
}

const EMPTY_FEED: FuelFeed = {
  format: null,
  okFormats: [],
  senders: [],
  daily: false,
  last: null,
  missedToday: false,
  request: null,
}
export const EMPTY_FUEL_DATA: FuelData = {
  prices: EMPTY_FEED,
  transactions: EMPTY_FEED,
  privateCard: null,
  customFormats: [],
  failNext: false,
}

const KIND: Record<FuelFileKind, { title: string; icon: ReactNode; why: string; off: string }> = {
  prices: {
    title: 'Discounted prices',
    icon: <BadgePercent size={15} />,
    why: 'Your negotiated price at each station. We plan fuel stops with it instead of the pump price.',
    off: 'Not set up · we plan with pump prices',
  },
  transactions: {
    title: 'Fuel transactions',
    icon: <Receipt size={15} />,
    why: 'What each truck really paid. We use it for the exact diesel cost of every trip.',
    off: 'Not set up · fuel spend is estimated from your ELD',
  },
}

const fmtDay = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
const tomorrow = () => new Date(Date.now() + 86400000)

// Prototype results for each sample file (rows taken from APL's real files).
interface Rejection {
  reason: string
  rows: string
  n: number
}
interface Preview {
  file: string
  rows: number
  accepted: number
  rejections: Rejection[]
  note?: string
  error?: string
}
function previewFor(kind: FuelFileKind, fmt: FuelFormat, fail: boolean): Preview {
  if (fail)
    return {
      file: kind === 'prices' ? 'prcqte (1).xlsx' : 'fuel_report_dec.csv',
      rows: 0,
      accepted: 0,
      rejections: [],
      error:
        kind === 'prices'
          ? 'This file doesn’t match the format you chose: the LovesPrices sheet is missing.'
          : 'This file doesn’t match the format you chose: missing columns Unit and Diesel Gallons.',
    }
  if (kind === 'prices')
    return {
      file: fmt.id === 'loves-prices' ? 'prcqte.xlsx' : 'sample-prices.xlsx',
      rows: 611,
      accepted: 609,
      rejections: [
        { reason: 'Station not found in our network (store number and coordinates)', rows: 'Row 412 · store 912', n: 1 },
        { reason: 'Best Discounted Price is 0', rows: 'Row 588 · store 845', n: 1 },
      ],
      note: `Prices take effect at 00:00 on ${fmtDay(tomorrow())}, the Effective Date in the file.`,
    }
  return {
    file: fmt.id === 'loves-tx' ? 'transactions_unit_report_2026-12-17.csv' : 'sample-transactions.csv',
    rows: 92,
    accepted: 81,
    rejections: [{ reason: 'No unit — we can’t tell which truck it belongs to', rows: 'Rows 7, 12, 19 and 8 more (reefer only)', n: 11 }],
    note: '45 rows have diesel and count toward each trip’s fuel cost. Reefer, DEF and scales are saved but don’t count.',
  }
}

// ── Rows in the Fuel cards card ──
export function FuelDataRows({ data, onOpen }: { data: FuelData; onOpen: (k: FuelFileKind) => void }) {
  return (
    <div className="fd">
      <span className="fd-title">Your fuel data</span>
      {(['prices', 'transactions'] as FuelFileKind[]).map((k) => {
        const f = data[k]
        const last = f.last
        let status: ReactNode
        let tone = ''
        if (f.daily && f.missedToday) {
          tone = 'warn'
          status = 'No file received today'
        } else if (last?.error) {
          tone = 'bad'
          status = `Last file failed · ${fmtDay(last.at)}`
        } else if (last) {
          tone = 'on'
          status = `${fmtDay(last.at)} · ${last.via === 'email' ? 'by email' : 'uploaded'} · ${last.accepted} rows`
        } else if (f.request && f.request.status !== 'available') {
          tone = 'wait'
          status = `New format ${f.request.status === 'requested' ? 'requested' : 'in process'}`
        } else status = KIND[k].off
        return (
          <button className="fd-row" key={k} onClick={() => onOpen(k)}>
            <span className="fd-ico">{KIND[k].icon}</span>
            <span className="fd-main">
              <span className="fd-name">
                {KIND[k].title}
                {f.daily && <span className="mc-pill green">Daily</span>}
              </span>
              <span className={`mc-int-status ${tone}`}>
                <i />
                {status}
              </span>
            </span>
            <span className="mc-btn">{last || f.request ? 'Manage' : 'Set up'}</span>
          </button>
        )
      })}
    </div>
  )
}

// ── Modal for one file type ──
export function FuelDataModal({
  kind,
  data,
  company,
  activeCard,
  onChange,
  onUseCard,
  onClose,
}: {
  kind: FuelFileKind
  data: FuelData
  company: string
  activeCard: string | null
  onChange: (patch: Partial<FuelData>) => void
  onUseCard: (name: string) => void
  onClose: () => void
}) {
  const feed = data[kind]
  const set = (p: Partial<FuelFeed>) => onChange({ [kind]: { ...feed, ...p } } as Partial<FuelData>)
  const formats = [...FUEL_FORMATS, ...data.customFormats].filter((f) => f.kind === kind)
  const fmt = formats.find((f) => f.id === feed.format) ?? null
  const [view, setView] = useState<'main' | 'request'>(feed.request && feed.request.status !== 'available' && !fmt ? 'request' : 'main')
  const [upload, setUpload] = useState<'idle' | 'reading' | 'review' | 'done'>('idle')
  const [preview, setPreview] = useState<Preview | null>(null)
  const [newSender, setNewSender] = useState('')
  const [copied, setCopied] = useState(false)
  const [createdCard, setCreatedCard] = useState<string | null>(null)

  const choose = (id: string) => {
    if (id === '__new') {
      setView('request')
      return
    }
    set({ format: id, daily: id === feed.format ? feed.daily : false })
    setUpload('idle')
    setPreview(null)
  }

  const pick = () => {
    if (!fmt) return
    setUpload('reading')
    setTimeout(() => {
      setPreview(previewFor(kind, fmt, data.failNext))
      setUpload('review')
    }, 900)
  }

  const load = () => {
    if (!preview || !fmt) return
    const result: FuelFileResult = {
      at: new Date(),
      via: 'upload',
      file: preview.file,
      rows: preview.rows,
      accepted: preview.accepted,
      rejected: preview.rows - preview.accepted,
    }
    const patch: Partial<FuelData> = {
      [kind]: {
        ...feed,
        last: result,
        missedToday: false,
        okFormats: feed.okFormats.includes(fmt.id) ? feed.okFormats : [...feed.okFormats, fmt.id],
      },
    }
    // The first valid prices file creates the org's private fuel card.
    if (kind === 'prices' && !data.privateCard) {
      const name = `${fmt.name.split(' ')[0]} · ${company}`
      patch.privateCard = name
      setCreatedCard(name)
    }
    onChange(patch)
    setUpload('done')
  }

  const discard = () => {
    // A file that failed still counts as the last file, with its error.
    if (preview?.error)
      set({
        last: { at: new Date(), via: 'upload', file: preview.file, rows: 0, accepted: 0, rejected: 0, error: preview.error },
      })
    if (data.failNext) onChange({ failNext: false })
    setUpload('idle')
    setPreview(null)
  }

  const addSender = () => {
    const e = newSender.trim().toLowerCase()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) || feed.senders.includes(e)) return
    set({ senders: [...feed.senders, e] })
    setNewSender('')
  }

  const canDaily = !!fmt && feed.okFormats.includes(fmt.id) && feed.senders.length > 0

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal cfm cfm2 mc-modal fd-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          {view === 'request' ? (
            <button className="cfm-back" onClick={() => setView('main')} aria-label="Back">
              <ChevronLeft size={18} />
            </button>
          ) : (
            <span style={{ width: 18 }} />
          )}
          <span className="cfm-title">{view === 'request' ? 'Request a new format' : KIND[kind].title}</span>
          <button className="cfm-x" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>

        {view === 'request' ? (
          <FormatRequestView
            kind={kind}
            request={feed.request}
            onSend={(provider, sample) =>
              set({
                request: { id: `FMT-${100 + Math.floor(Math.random() * 900)}`, provider, sample, status: 'requested', at: new Date() },
              })
            }
            onUse={() => {
              const f = data.customFormats.find((c) => c.kind === kind && c.name.startsWith(feed.request!.provider))
              if (f) choose(f.id)
              setView('main')
            }}
          />
        ) : (
          <div className="modal-body fd-body">
            <p className="fd-why">{KIND[kind].why}</p>

            {feed.daily && feed.missedToday && (
              <div className="fd-alert warn">
                <AlertTriangle size={15} />
                <span>
                  <b>We didn’t receive today’s file.</b> Check that it was forwarded from one of your authorized senders —
                  or upload it here. Our team was notified too.
                </span>
              </div>
            )}

            {/* Last file */}
            {feed.last && (
              <div className={`fd-last ${feed.last.error ? 'bad' : ''}`}>
                <span className="fd-last-k">Last file</span>
                <span className="fd-last-file">
                  <FileSpreadsheet size={14} /> {feed.last.file}
                </span>
                <span className="fd-last-meta">
                  {fmtDay(feed.last.at)} · {feed.last.via === 'email' ? 'Received by email' : 'Uploaded'}
                  {!feed.last.error && (
                    <>
                      {' · '}
                      <b className="ok">{feed.last.accepted} accepted</b>
                      {feed.last.rejected > 0 && (
                        <>
                          {' · '}
                          <b className="bad">{feed.last.rejected} rejected</b>
                        </>
                      )}
                    </>
                  )}
                </span>
                {feed.last.error && (
                  <span className="fd-last-err">
                    <CircleAlert size={13} /> {feed.last.error}
                  </span>
                )}
              </div>
            )}

            {/* Format */}
            <div className="field">
              <label>File format</label>
              <select className="mc-select" value={feed.format ?? ''} onChange={(e) => choose(e.target.value)}>
                <option value="" disabled>
                  Choose your provider’s format
                </option>
                {formats.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
                <option value="__new">My format isn’t listed…</option>
              </select>
              {fmt ? (
                <span className="fd-hint">Expected file: {fmt.file}</span>
              ) : (
                !feed.request && <span className="fd-hint">Not listed? Send us a sample and we’ll add it.</span>
              )}
              {feed.request && fmt?.id !== `custom-${feed.request.id}` && (
                feed.request.status === 'available' ? (
                  <button className="fd-reqlink ok" onClick={() => choose(`custom-${feed.request!.id}`)}>
                    <Check size={12} /> Your {feed.request.provider} format is available · Use it
                  </button>
                ) : (
                  <button className="fd-reqlink" onClick={() => setView('request')}>
                    <Clock size={12} /> Your {feed.request.provider} format is{' '}
                    {feed.request.status === 'requested' ? 'requested' : 'in process'} · View
                  </button>
                )
              )}
            </div>

            {fmt && (
              <>
                {/* Upload */}
                <section className="fd-sec">
                  <span className="fd-sec-title">
                    <FileUp size={14} /> Upload a file
                  </span>
                  {upload === 'idle' && (
                    <button className="fd-drop" onClick={pick}>
                      <FileUp size={18} />
                      <b>Choose a file or drop it here</b>
                      <span>CSV or Excel · you can upload one every day</span>
                    </button>
                  )}
                  {upload === 'reading' && (
                    <div className="fd-drop busy">
                      <Loader2 size={18} className="cfm-spin" />
                      <b>Reading your file…</b>
                    </div>
                  )}
                  {upload === 'review' && preview && (
                    <div className="fd-review">
                      {preview.error ? (
                        <div className="fd-alert bad">
                          <CircleAlert size={15} />
                          <span>
                            <b>{preview.file} couldn’t be processed.</b> {preview.error}
                          </span>
                        </div>
                      ) : (
                        <>
                          <span className="fd-review-file">
                            <FileSpreadsheet size={14} /> {preview.file} · {preview.rows} rows
                          </span>
                          <div className="fd-counts">
                            <span className="ok">
                              <b>{preview.accepted}</b> accepted
                            </span>
                            <span className="bad">
                              <b>{preview.rows - preview.accepted}</b> rejected
                            </span>
                          </div>
                          {preview.rejections.length > 0 && (
                            <div className="fd-rej">
                              {preview.rejections.map((r) => (
                                <div className="fd-rej-row" key={r.reason}>
                                  <span className="fd-rej-n">{r.n}</span>
                                  <span>
                                    <b>{r.reason}</b>
                                    <span>{r.rows}</span>
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                          {preview.note && <p className="fd-note">{preview.note}</p>}
                        </>
                      )}
                      <div className="fd-actions">
                        <button className="btn-text" onClick={discard}>
                          {preview.error ? 'Try another file' : 'Cancel'}
                        </button>
                        {!preview.error && (
                          <button className="btn-pill" onClick={load}>
                            Load {preview.accepted} rows
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                  {upload === 'done' && feed.last && (
                    <div className="fd-done">
                      <span className="fd-done-head">
                        <Check size={14} strokeWidth={3} /> {feed.last.accepted} rows loaded
                      </span>
                      {createdCard && (
                        <div className="fd-card">
                          <Lock size={14} />
                          <span>
                            We created your private fuel card <b>{createdCard}</b> with these {feed.last.accepted} stations.
                            Only your company sees these discounts.
                          </span>
                          {activeCard !== createdCard ? (
                            <button className="mc-btn" onClick={() => onUseCard(createdCard)}>
                              Use as my fuel card
                            </button>
                          ) : (
                            <span className="mc-pill green">Active</span>
                          )}
                        </div>
                      )}
                      <button className="mc-link sm" onClick={() => setUpload('idle')}>
                        Upload another file
                      </button>
                    </div>
                  )}
                </section>

                {/* Email */}
                <section className="fd-sec">
                  <span className="fd-sec-title">
                    <Mail size={14} /> Receive it by email
                  </span>
                  <span className="fd-step">1. Forward your daily file to</span>
                  <button
                    className="fd-inbox"
                    onClick={() => {
                      navigator.clipboard?.writeText(FUEL_INBOX).catch(() => {})
                      setCopied(true)
                      setTimeout(() => setCopied(false), 1400)
                    }}
                  >
                    {FUEL_INBOX} {copied ? <Check size={13} /> : <Copy size={13} />}
                  </button>
                  <span className="fd-step">2. Send it from one of these addresses</span>
                  <div className="fd-senders">
                    {feed.senders.map((s) => (
                      <span className="fd-chip" key={s}>
                        {s}
                        <button onClick={() => set({ senders: feed.senders.filter((x) => x !== s), daily: feed.senders.length > 1 && feed.daily })} aria-label={`Remove ${s}`}>
                          <X size={11} />
                        </button>
                      </span>
                    ))}
                    <span className="fd-add">
                      <input
                        placeholder="fuel@yourcompany.com"
                        value={newSender}
                        onChange={(e) => setNewSender(e.target.value)}
                        onKeyDown={(e) => e.key === 'Enter' && addSender()}
                      />
                      <button onClick={addSender} aria-label="Add sender">
                        <Plus size={14} />
                      </button>
                    </span>
                  </div>
                  <span className="fd-hint">We only accept files from these senders.</span>
                  <button
                    className={`fd-daily ${feed.daily ? 'on' : ''}`}
                    disabled={!canDaily}
                    onClick={() => set({ daily: !feed.daily, missedToday: false })}
                    role="switch"
                    aria-checked={feed.daily}
                  >
                    <span className={`mc-switch ${feed.daily ? 'on' : ''}`} />
                    <span>
                      <b>Update daily</b>
                      <span>
                        {!feed.okFormats.includes(fmt.id)
                          ? 'Available after we process one file of this format — upload one above first.'
                          : feed.senders.length === 0
                            ? 'Add the address you’ll forward from.'
                            : feed.daily
                              ? 'On · we’ll process each file that arrives and alert you if a day is missing.'
                              : 'We’ll process each file that arrives and alert you if a day is missing.'}
                      </span>
                    </span>
                  </button>
                </section>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

const REQ_STEPS: { k: FormatReqStatus; l: string }[] = [
  { k: 'requested', l: 'Requested' },
  { k: 'in-process', l: 'In process' },
  { k: 'available', l: 'Available' },
]

function FormatRequestView({
  kind,
  request,
  onSend,
  onUse,
}: {
  kind: FuelFileKind
  request: FormatRequest | null
  onSend: (provider: string, sample: string) => void
  onUse: () => void
}) {
  const [provider, setProvider] = useState('')
  const [sample, setSample] = useState<string | null>(null)

  if (request) {
    const idx = REQ_STEPS.findIndex((s) => s.k === request.status)
    return (
      <div className="modal-body fd-body">
        <div className="fd-reqcard">
          <span className="fd-req-title">
            {request.provider} · {KIND[kind].title.toLowerCase()}
          </span>
          <span className="mc-dim">
            {request.id} · Sent {fmtDay(request.at)} · sample {request.sample}
          </span>
          <div className="mc-steps fd-steps">
            {REQ_STEPS.map((s, i) => (
              <span key={s.k} className={`mc-step ${i < idx || (i === idx && s.k === 'available') ? 'done' : i === idx ? 'now' : ''}`}>
                <i>{i < idx || (i === idx && s.k === 'available') ? <Check size={10} strokeWidth={3} /> : null}</i>
                {s.l}
              </span>
            ))}
          </div>
          <span className="fd-note">
            {request.status === 'available'
              ? 'Your format is ready. Upload a file or turn on email updates.'
              : request.status === 'in-process'
                ? 'Our team is building your format. We’ll email you when it’s available.'
                : 'We received your sample and will review it. We’ll email you when it’s available.'}
          </span>
          {request.status === 'available' && (
            <button className="btn-pill fd-use" onClick={onUse}>
              Use this format <ChevronRight size={15} />
            </button>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="modal-body fd-body">
      <p className="fd-why">
        Send us one of your {kind === 'prices' ? 'discounted price' : 'transaction'} files as a sample. We’ll add the format
        and let you know when you can upload yours or receive them by email.
      </p>
      <div className="field">
        <label>Fuel card provider</label>
        <div className="field-input">
          <input autoFocus placeholder="e.g. Pilot, TA Petro, Comdata…" value={provider} onChange={(e) => setProvider(e.target.value)} />
        </div>
      </div>
      <div className="field">
        <label>Sample file</label>
        {sample ? (
          <span className="fd-chip file">
            <FileSpreadsheet size={13} /> {sample}
            <button onClick={() => setSample(null)} aria-label="Remove sample">
              <X size={11} />
            </button>
          </span>
        ) : (
          <button className="fd-drop sm" onClick={() => setSample(kind === 'prices' ? 'pilot_prices_1217.xlsx' : 'pilot_transactions_1217.csv')}>
            <FileUp size={16} />
            <b>Choose a sample file</b>
            <span>
              Any file type
              {kind === 'transactions' ? ' · tell us the time zone of your transaction times if you know it' : ''}
            </span>
          </button>
        )}
      </div>
      <button className="cfm-primary" disabled={!provider.trim() || !sample} onClick={() => onSend(provider.trim(), sample!)}>
        Send request
      </button>
    </div>
  )
}

// ── Prototype controls (preview bar) ──
export function fuelDataSim(data: FuelData, onChange: (patch: Partial<FuelData>) => void) {
  const daily = (['prices', 'transactions'] as FuelFileKind[]).filter((k) => data[k].daily)
  const pendingReq = (['prices', 'transactions'] as FuelFileKind[]).find(
    (k) => data[k].request && data[k].request!.status !== 'available',
  )
  const emailArrives = () => {
    const patch: Partial<FuelData> = {}
    for (const k of daily) {
      const p = previewFor(k, FUEL_FORMATS.find((f) => f.id === data[k].format) ?? FUEL_FORMATS[0], false)
      patch[k] = {
        ...data[k],
        missedToday: false,
        last: { at: new Date(), via: 'email', file: p.file, rows: p.rows, accepted: p.accepted, rejected: p.rows - p.accepted },
      }
    }
    onChange(patch)
  }
  const missDay = () => {
    const patch: Partial<FuelData> = {}
    for (const k of daily) patch[k] = { ...data[k], missedToday: true }
    onChange(patch)
  }
  const advance = () => {
    if (!pendingReq) return
    const f = data[pendingReq]
    const r = f.request!
    const next: FormatReqStatus = r.status === 'requested' ? 'in-process' : 'available'
    const patch: Partial<FuelData> = { [pendingReq]: { ...f, request: { ...r, status: next } } }
    if (next === 'available')
      patch.customFormats = [
        ...data.customFormats,
        { id: `custom-${r.id}`, kind: pendingReq, name: `${r.provider} ${pendingReq === 'prices' ? 'discounted prices' : 'transactions'}`, file: r.sample },
      ]
    onChange(patch)
  }
  return (
    <>
      <span className="fleet-sim-label fleet-sim-sep">Fuel data</span>
      <button className="fleet-sim-btn" disabled={daily.length === 0} onClick={emailArrives} title="Simulates today's file arriving by email">
        Email arrives
      </button>
      <button className="fleet-sim-btn" disabled={daily.length === 0} onClick={missDay} title="Simulates a day with no file">
        Miss a day
      </button>
      <button className="fleet-sim-btn" disabled={!pendingReq} onClick={advance} title="Moves the new-format request one status forward">
        Advance format request
      </button>
      <button
        className={`fleet-sim-btn ${data.failNext ? 'active' : ''}`}
        onClick={() => onChange({ failNext: !data.failNext })}
        title="The next uploaded file fails to process"
      >
        Next upload fails
      </button>
    </>
  )
}
