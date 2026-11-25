import { useMemo, useState, type ReactNode } from 'react'
import {
  X, ChevronLeft, ChevronRight, ChevronDown, Search, Check, Plus, UserPlus, Clock, HelpCircle, ShieldCheck,
  CreditCard, Fuel, Receipt, Play, Loader2, AlertTriangle, CircleCheck,
} from 'lucide-react'
import { CredentialsForm, UnsupportedForm } from './IntegrationForms'
import { AddCabForm, AddTrailerForm, AddDriverForm } from './EquipmentForms'
import {
  CABIN_POOL, DRIVER_POOL, TRAILER_POOL, SYNC_PERIODS, ELD_PROVIDERS, TMS_PROVIDERS, SUPPORTED_ELD,
  SUPPORTED_TMS, FUEL_CARD_CATALOG, labelForPeriod, monthsForPeriod,
  type PeriodKey, type Provider, type FleetDriver, type OnboardingState, type OnboardingRequest, isOpenRequest,
  type RequestType,
  ONBOARDING_LOSS,
} from '../data'
import type { SyncState } from './ConnectFleetModal'
import type { WizardTarget } from './ConnectFleetV2'

// V3 Connect Fleet (2026-11-24). Four steps — ELD · TMS · Fleet & sync · Fuel
// card — each one independent and saved as soon as it's completed:
//  · ELD and TMS connect the moment their credentials validate.
//  · Fleet walks Cabins → Drivers → Trailers → Data range, and the data range
//    carries the sync-time notice and the "Start sync" button, so the sync
//    starts from this step (no separate confirmation / review step).
//  · Fuel card is the last step; finishing it closes the wizard. The sync
//    keeps running meanwhile (strip under the stepper).
// Navigation: every step in the stepper (and every fleet sub-step) is
// clickable, and "Back to X" lives in the footer instead of a header arrow.
type Step =
  | 'eld' | 'eld-cred' | 'eld-other'
  | 'tms' | 'tms-cred' | 'tms-other'
  | 'cabins' | 'drivers' | 'trailers' | 'range'
  | 'add-cab' | 'add-trailer' | 'add-driver'
  | 'fuel' | 'fuel-add' | 'fuel-privacy' | 'fuel-custom'

type SourceType = 'eld' | 'tms'
type StepState = 'todo' | 'done' | 'pending'

const eldList = ELD_PROVIDERS.filter((p) => SUPPORTED_ELD.includes(p.name))
const tmsList = TMS_PROVIDERS.filter((p) => SUPPORTED_TMS.includes(p.name))

const FLEET_SUBSTEPS: [Step, string][] = [
  ['cabins', 'Cabins'],
  ['drivers', 'Drivers'],
  ['trailers', 'Trailers'],
  ['range', 'Data range & sync'],
]

const BACK: Partial<Record<Step, Step>> = {
  'eld-cred': 'eld',
  'eld-other': 'eld',
  tms: 'eld',
  'tms-cred': 'tms',
  'tms-other': 'tms',
  cabins: 'tms',
  drivers: 'cabins',
  trailers: 'drivers',
  range: 'trailers',
  fuel: 'range',
  'fuel-add': 'fuel',
  'fuel-privacy': 'fuel-add',
  'fuel-custom': 'fuel-privacy',
}

const STEP_NAME: Partial<Record<Step, string>> = {
  eld: 'ELD',
  tms: 'TMS',
  cabins: 'Cabins',
  drivers: 'Drivers',
  trailers: 'Trailers',
  range: 'Data range',
  fuel: 'Fuel card',
  'fuel-add': 'Add fuel card',
  'fuel-privacy': 'Privacy',
}

// Prototype estimate of how long the first sync takes (~5 min per month of
// history). To be replaced by a real estimate from the backend.
const syncMinutes = (key: PeriodKey) => monthsForPeriod(key) * 5
const fmtMinutes = (m: number) => (m >= 60 ? `about ${Math.round(m / 60)} hour${m >= 120 ? 's' : ''}` : `about ${m} minutes`)

const topIndexOf = (step: Step) =>
  step.startsWith('eld') ? 0 : step.startsWith('tms') ? 1 : step.startsWith('fuel') ? 3 : 2

const initials = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('')
    .slice(0, 2) || '?'

// Where to (re)open: the first step that isn't covered yet.
function firstPendingStep(ob: OnboardingState): Step {
  if (!ob.eld) return 'eld'
  if (!ob.tms) return 'tms'
  if (!ob.fleetDone) return 'cabins'
  const syncDecided = ob.syncStarted || (ob.eld.status === 'unsupported' && (!!ob.range || ob.rangeDeferred))
  if (!syncDecided) return 'range'
  return 'fuel'
}

function fromTarget(t: WizardTarget | undefined, ob: OnboardingState): Step {
  switch (t) {
    case 'eld':
      return 'eld'
    case 'tms':
      return 'tms'
    case 'fleet':
      return 'cabins'
    case 'range':
      return 'range'
    case 'fuel':
      return 'fuel'
    default:
      return firstPendingStep(ob)
  }
}

interface Props {
  ob: OnboardingState
  onChange: (patch: Partial<OnboardingState>) => void
  requests: OnboardingRequest[]
  onRequest: (type: RequestType, detail: string) => void
  onConnectIntegration?: (type: SourceType, name: string, mono: string, label?: string) => void
  onStartSync: (range: PeriodKey) => void
  sync?: SyncState | null
  onClose: () => void
  initialStep?: WizardTarget
}

export default function ConnectFleetV3({
  ob,
  onChange,
  requests,
  onRequest,
  onConnectIntegration,
  onStartSync,
  sync,
  onClose,
  initialStep,
}: Props) {
  const [step, setStep] = useState<Step>(() => fromTarget(initialStep, ob))
  const [cardConsent, setCardConsent] = useState(false)
  const [provider, setProvider] = useState<Provider | null>(null)
  const [otherPrefill, setOtherPrefill] = useState('')
  const [query, setQuery] = useState('')
  const [range, setRange] = useState<PeriodKey>(ob.range ?? '3m')
  const [rangeOpen, setRangeOpen] = useState(false)
  const [cardProvider, setCardProvider] = useState('')
  const [cardDetails, setCardDetails] = useState('')
  const [upsellHidden, setUpsellHidden] = useState(false)

  const go = (s: Step) => {
    setQuery('')
    setStep(s)
  }

  const syncing = ob.syncStarted && !!sync && !sync.done
  const progress = sync?.progress ?? 0
  const sourceOf = (t: SourceType) => (t === 'eld' ? ob.eld : ob.tms)
  const pendingRequest = (type: RequestType) => requests.some((r) => r.type === type && isOpenRequest(r))
  const eldConnected = ob.eld?.status === 'connected'
  const eldBlocked = ob.eld?.status === 'unsupported'

  // ---------- Step states (stepper) ----------
  const srcState = (t: SourceType): StepState =>
    !sourceOf(t) ? 'todo' : sourceOf(t)!.status === 'connected' ? 'done' : 'pending'
  const fleetState: StepState = ob.syncStarted
    ? 'done'
    : ob.fleetDone && eldBlocked && (ob.range || ob.rangeDeferred)
      ? 'pending'
      : 'todo'
  const fuelState: StepState = !ob.fuelCard ? 'todo' : ob.fuelCard.kind === 'catalog' ? 'done' : 'pending'
  const TOP: { label: string; state: StepState; entry: Step }[] = [
    { label: 'ELD', state: srcState('eld'), entry: 'eld' },
    { label: 'TMS', state: srcState('tms'), entry: 'tms' },
    { label: 'Fleet & sync', state: fleetState, entry: ob.fleetDone ? 'range' : 'cabins' },
    { label: 'Fuel card', state: fuelState, entry: 'fuel' },
  ]
  const anySaved = TOP.some((t) => t.state !== 'todo') || ob.cabins.length > 0
  const idx = topIndexOf(step)

  // ---------- ELD / TMS: connected as soon as the credentials validate ----------
  const openCredentials = (type: SourceType, p: Provider) => {
    setProvider(p)
    go(type === 'eld' ? 'eld-cred' : 'tms-cred')
  }
  const connected = (type: SourceType, label: string) => {
    if (!provider) return
    onConnectIntegration?.(type, provider.name, provider.mono, label)
    const src = { status: 'connected' as const, name: provider.name, mono: provider.mono, label }
    onChange(type === 'eld' ? { eld: src } : { tms: src })
    go(type === 'eld' ? 'tms' : 'cabins')
  }
  const openOther = (type: SourceType, prefill = '') => {
    setOtherPrefill(prefill)
    go(type === 'eld' ? 'eld-other' : 'tms-other')
  }
  const sendOther = (type: SourceType, name: string) => {
    onRequest(type, name)
    const src = { status: 'unsupported' as const, name, mono: initials(name) }
    onChange(type === 'eld' ? { eld: src } : { tms: src })
    go(type === 'eld' ? 'tms' : 'cabins')
  }

  // ---------- Fleet ----------
  const sourcesText = (() => {
    const names = [ob.eld, ob.tms].filter((s) => s?.status === 'connected').map((s) => s!.name)
    return names.length ? names.join(' and ') : null
  })()
  const cabinPool = [...ob.manualCabins.map((c) => c.name), ...(sourcesText ? CABIN_POOL : [])]
  const trailerPool = [...ob.manualTrailers.map((t) => t.name), ...(sourcesText ? TRAILER_POOL : [])]
  const manualCabNames = new Set(ob.manualCabins.map((c) => c.name))
  const manualTrailerNames = new Set(ob.manualTrailers.map((t) => t.name))
  const allDrivers: (FleetDriver & { manual: boolean })[] = useMemo(
    () => [
      ...ob.manualDrivers.map((d) => ({ ...d, manual: true })),
      ...(sourcesText ? DRIVER_POOL.map((d) => ({ ...d, manual: false })) : []),
    ],
    [ob.manualDrivers, sourcesText],
  )
  const q = query.toLowerCase()
  const cabinsShown = cabinPool.filter((c) => c.toLowerCase().includes(q))
  const trailersShown = trailerPool.filter((t) => t.toLowerCase().includes(q))
  const driversShown = allDrivers.filter((d) => d.name.toLowerCase().includes(q))
  const cabinsMissing = ob.cabins.length === 0 && !!sourcesText

  const toggleIn = (list: string[], id: string) =>
    list.includes(id) ? list.filter((x) => x !== id) : [...list, id]
  const allSelected = (shown: string[], sel: string[]) => shown.length > 0 && shown.every((x) => sel.includes(x))
  const toggleAll = (shown: string[], sel: string[]) =>
    allSelected(shown, sel) ? sel.filter((x) => !shown.includes(x)) : [...new Set([...sel, ...shown])]
  const setList = (key: 'cabins' | 'trailers', next: string[]) =>
    onChange(key === 'cabins' ? { cabins: next } : { trailers: next })
  const removeManual = (key: 'cabins' | 'trailers', name: string) =>
    onChange(
      key === 'cabins'
        ? { manualCabins: ob.manualCabins.filter((c) => c.name !== name), cabins: ob.cabins.filter((x) => x !== name) }
        : {
            manualTrailers: ob.manualTrailers.filter((t) => t.name !== name),
            trailers: ob.trailers.filter((x) => x !== name),
          },
    )
  // Leaving Trailers saves the fleet (nothing in it is required without an ELD/TMS).
  const saveFleet = () => {
    onChange({ fleetDone: true, fleetDeferred: !sourcesText })
    go('range')
  }

  // ---------- Fuel card ----------
  const requestEfRoutingCard = () => {
    if (!ob.efroutingCardRequested) onRequest('efrouting-card', 'efRouting Fuel Card')
    onChange({ efroutingCardRequested: true, fuelCard: { kind: 'catalog', name: 'efRouting' } })
  }
  const sendCustomCard = () => {
    const name = cardProvider.trim()
    if (!name) return
    onRequest('fuel-card', cardDetails.trim() ? `${name} — ${cardDetails.trim()}` : name)
    onChange({ fuelCard: { kind: 'custom', provider: name } })
    setCardProvider('')
    setCardDetails('')
    go('fuel')
  }

  // ---------- Shared bits ----------
  const foot = (primary?: ReactNode, extra?: ReactNode) => {
    const back = BACK[step]
    return (
      <div className="modal-foot cfm3-foot">
        {back ? (
          <button className="cfm3-back" onClick={() => go(back)}>
            <ChevronLeft size={16} /> Back to {STEP_NAME[back]}
          </button>
        ) : (
          <span className="cfm3-foot-spacer" />
        )}
        {extra}
        {primary}
      </div>
    )
  }

  const sourcePicker = (type: SourceType) => {
    const list = type === 'eld' ? eldList : tmsList
    const current = sourceOf(type)
    return (
      <>
        <div className="modal-body">
          <p className="cfm-sub">
            {type === 'eld'
              ? 'Connect your ELD so we can read your operation: trucks, drivers, trailers, miles and hours. It connects as soon as your credentials check out.'
              : 'Connect your TMS so we can bring in your loads and revenue. It connects as soon as your credentials check out.'}
          </p>
          <div className="cfm-tms-grid one">
            {list.map((p) => {
              const isCurrent = current?.status === 'connected' && current.name === p.name
              return (
                <button
                  key={p.name}
                  className={`cfm-tms-card ${isCurrent ? 'connected' : ''}`}
                  onClick={() => openCredentials(type, p)}
                >
                  <span className="cfm-tms-logo">{p.mono}</span>
                  <span className="cfm-tms-name">{p.name}</span>
                  {isCurrent ? (
                    <span className="cfm-conn-badge">
                      <Check size={11} strokeWidth={3} /> Connected
                    </span>
                  ) : (
                    <ChevronRight size={15} className="cfm-card-arrow" />
                  )}
                </button>
              )
            })}
            {current?.status === 'unsupported' && (
              <div className="cfm-tms-card pending">
                <span className="cfm-tms-logo">{current.mono}</span>
                <span className="cfm-tms-name">{current.name}</span>
                <span className="cfm-req-badge">Request sent</span>
              </div>
            )}
          </div>
          <button className="cfm-notlisted" onClick={() => openOther(type)}>
            <HelpCircle size={15} />
            My {type === 'eld' ? 'ELD' : 'TMS'} isn&apos;t listed
          </button>
        </div>
        {foot(
          current ? (
            <button className="btn-pill" onClick={() => go(type === 'eld' ? 'tms' : 'cabins')}>
              Next: {type === 'eld' ? 'TMS' : 'Fleet'} <ChevronRight size={15} />
            </button>
          ) : (
            <button className="btn-text" onClick={() => go(type === 'eld' ? 'tms' : 'cabins')}>
              Skip for now
            </button>
          ),
        )}
      </>
    )
  }

  const selectList = (shown: string[], sel: string[], key: 'cabins' | 'trailers', total: number) => {
    const manual = key === 'cabins' ? manualCabNames : manualTrailerNames
    const noun = key === 'cabins' ? 'cab' : 'trailer'
    return (
      <>
        {total > 0 && (
          <div className="tf-search">
            <Search size={15} color="var(--text-muted)" />
            <input placeholder="Search by ID or plate..." value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
        )}
        <div className="lc-bar">
          <span className="lc-count">
            {sel.length} of {total} selected
          </span>
          <span className="lc-actions">
            {shown.length > 0 && (
              <button className="lc-selectall" onClick={() => setList(key, toggleAll(shown, sel))}>
                {allSelected(shown, sel) ? 'Deselect all' : 'Select all'}
              </button>
            )}
            <button className="lc-selectall" onClick={() => go(key === 'cabins' ? 'add-cab' : 'add-trailer')}>
              <Plus size={13} /> Add {noun}
            </button>
          </span>
        </div>
        {total === 0 ? (
          <p className="mf-empty">
            {sourcesText
              ? `No ${key} yet. Add your ${key} manually — you can link them to your ELD later.`
              : `Nothing to do here for now — your ${key} come in from your ELD once it's connected.`}
          </p>
        ) : (
          <div className="tf-scroll lc-list">
            {shown.map((id) => {
              const on = sel.includes(id)
              return (
                <div key={id} className={`lc-row ${on ? 'sel' : ''}`} onClick={() => setList(key, toggleIn(sel, id))}>
                  <span className="lc-box">{on && <Check size={13} strokeWidth={3} />}</span>
                  <span className="lc-id">{id}</span>
                  {manual.has(id) && <span className="cfm-new-chip">Added</span>}
                  {manual.has(id) && (
                    <button
                      className="lc-undo"
                      onClick={(e) => {
                        e.stopPropagation()
                        removeManual(key, id)
                      }}
                      aria-label={`Remove ${id}`}
                    >
                      <X size={14} />
                    </button>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </>
    )
  }

  // Fleet sub-stepper: Cabins → Drivers → Trailers → Data range & sync.
  const fleetSub = (
    <div className="cfm3-sub" role="tablist" aria-label="Fleet steps">
      {FLEET_SUBSTEPS.map(([s, l], i) => {
        const cur = FLEET_SUBSTEPS.findIndex(([x]) => x === step)
        return (
          <button
            key={s}
            role="tab"
            aria-selected={s === step}
            className={`cfm3-sub-item ${s === step ? 'active' : ''} ${i < cur ? 'done' : ''}`}
            onClick={() => go(s)}
          >
            <span className="cfm3-sub-n">{i < cur ? <Check size={10} strokeWidth={3} /> : i + 1}</span>
            {l}
            {s === 'cabins' && ob.cabins.length > 0 && <span className="cfm3-sub-count">{ob.cabins.length}</span>}
            {s === 'drivers' && allDrivers.length > 0 && <span className="cfm3-sub-count">{allDrivers.length}</span>}
            {s === 'trailers' && ob.trailers.length > 0 && (
              <span className="cfm3-sub-count">{ob.trailers.length}</span>
            )}
          </button>
        )
      })}
    </div>
  )

  const fleetIntro = sourcesText
    ? `We found these in ${sourcesText}. Choose what to analyze and add anything that's missing.`
    : "We'll bring in your fleet automatically as soon as your ELD is connected. You can continue now — or add some by hand to have them from the start."

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal cfm cfm2 cfm3" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <span className="cfm-title">Connect your fleet</span>
          {anySaved && (
            <span className="cfm3-saved" title="Each step is saved as soon as you complete it">
              <CircleCheck size={13} /> Progress saved
            </span>
          )}
          <button className="cfm-x" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>

        {/* Clickable stepper: jump to any step, each one is independent. */}
        <nav className="cfm-steps cfm3-steps" aria-label="Setup steps">
          {TOP.map((t, i) => (
            <button
              key={t.label}
              className={`cfm-step ${i === idx ? 'active' : ''} ${t.state === 'done' ? 'done' : ''} ${t.state === 'pending' ? 'pending' : ''}`}
              onClick={() => go(t.entry)}
              aria-current={i === idx ? 'step' : undefined}
            >
              <span className="cfm-step-dot">
                {t.state === 'done' ? (
                  <Check size={12} strokeWidth={3} />
                ) : t.state === 'pending' ? (
                  <Clock size={11} />
                ) : (
                  i + 1
                )}
              </span>
              <span className="cfm-step-label">{t.label}</span>
            </button>
          ))}
        </nav>

        {/* The sync runs on its own once started from the Fleet step. */}
        {syncing && (
          <div className="cfm3-syncstrip">
            <Loader2 size={13} className="cfm-spin" />
            <span>
              Syncing your operation · <b>{Math.round(progress)}%</b>
            </span>
            <div className="cfm3-syncstrip-bar">
              <div style={{ width: `${progress}%` }} />
            </div>
          </div>
        )}

        {step === 'eld' && sourcePicker('eld')}
        {step === 'tms' && sourcePicker('tms')}
        {(step === 'eld-cred' || step === 'tms-cred') && provider && (
          <>
            <div className="modal-body">
              <CredentialsForm
                key={provider.name}
                type={step === 'eld-cred' ? 'eld' : 'tms'}
                provider={provider}
                onConnected={(label) => connected(step === 'eld-cred' ? 'eld' : 'tms', label)}
                onAskHelp={(name) => openOther(step === 'eld-cred' ? 'eld' : 'tms', name)}
                requireConsent
              />
            </div>
            {foot()}
          </>
        )}
        {(step === 'eld-other' || step === 'tms-other') && (
          <>
            <div className="modal-body">
              <UnsupportedForm
                key={otherPrefill}
                type={step === 'eld-other' ? 'eld' : 'tms'}
                prefill={otherPrefill}
                note={
                  step === 'eld-other'
                    ? "We'll set up the connection for you and let you know when it's ready. Until then you'll keep seeing sample data, since your operation is read from the ELD."
                    : "You can keep going: we'll sync your operation from your ELD now, and add your loads and revenue as soon as your TMS is connected."
                }
                onSubmit={(name) => sendOther(step === 'eld-other' ? 'eld' : 'tms', name)}
              />
            </div>
            {foot()}
          </>
        )}

        {/* ---------- Fleet · Cabins ---------- */}
        {step === 'cabins' && (
          <>
            <div className="modal-body">
              {fleetSub}
              <p className="cfm-sub">{fleetIntro}</p>
              {selectList(cabinsShown, ob.cabins, 'cabins', cabinPool.length)}
            </div>
            {foot(
              <button className="btn-pill" disabled={cabinsMissing} onClick={() => go('drivers')}>
                Next: Drivers <ChevronRight size={15} />
              </button>,
              cabinsMissing ? <span className="cfm-foot-msg">Select at least one cabin</span> : undefined,
            )}
          </>
        )}

        {/* ---------- Fleet · Drivers ---------- */}
        {step === 'drivers' && (
          <>
            <div className="modal-body">
              {fleetSub}
              {allDrivers.length > 0 && (
                <div className="tf-search">
                  <Search size={15} color="var(--text-muted)" />
                  <input placeholder="Search driver..." value={query} onChange={(e) => setQuery(e.target.value)} />
                </div>
              )}
              <div className="lc-bar">
                <span className="lc-count">{allDrivers.length} drivers will be integrated</span>
                <button className="lc-selectall" onClick={() => go('add-driver')}>
                  <Plus size={13} /> Add driver
                </button>
              </div>
              {allDrivers.length === 0 ? (
                <p className="mf-empty">
                  {sourcesText
                    ? 'No drivers yet. Invite your drivers by email.'
                    : "Nothing to do here for now — your drivers come in from your ELD once it's connected."}
                </p>
              ) : (
                <div className="tf-scroll lc-list">
                  {driversShown.map((d) => (
                    <div key={d.id} className="lc-row static">
                      <UserPlus size={14} className="lc-drv-icon" />
                      <span className="lc-id">{d.name}</span>
                      {d.manual && <span className="cfm-new-chip">Invited</span>}
                      {d.manual && (
                        <button
                          className="lc-undo"
                          onClick={() => onChange({ manualDrivers: ob.manualDrivers.filter((m) => m.id !== d.id) })}
                          aria-label={`Remove ${d.name}`}
                        >
                          <X size={14} />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
            {foot(
              <button className="btn-pill" onClick={() => go('trailers')}>
                Next: Trailers <ChevronRight size={15} />
              </button>,
            )}
          </>
        )}

        {/* ---------- Fleet · Trailers ---------- */}
        {step === 'trailers' && (
          <>
            <div className="modal-body">
              {fleetSub}
              <p className="cfm-sub">
                Trailers let us match each load to the equipment that hauled it. Choose the ones to analyze.
              </p>
              {selectList(trailersShown, ob.trailers, 'trailers', trailerPool.length)}
            </div>
            {foot(
              <button className="btn-pill" onClick={saveFleet}>
                Next: Data range <ChevronRight size={15} />
              </button>,
            )}
          </>
        )}

        {/* ---------- Manual equipment / drivers (same forms as My Company) ---------- */}
        {step === 'add-cab' && (
          <div className="modal-body">
            <AddCabForm
              takenNames={cabinPool}
              onCancel={() => go('cabins')}
              onAdd={(cab) => {
                onChange({ manualCabins: [...ob.manualCabins, cab], cabins: [...ob.cabins, cab.name] })
                go('cabins')
              }}
            />
          </div>
        )}
        {step === 'add-trailer' && (
          <div className="modal-body">
            <AddTrailerForm
              takenNames={trailerPool}
              onCancel={() => go('trailers')}
              onAdd={(t) => {
                onChange({ manualTrailers: [...ob.manualTrailers, t], trailers: [...ob.trailers, t.name] })
                go('trailers')
              }}
            />
          </div>
        )}
        {step === 'add-driver' && (
          <div className="modal-body">
            <AddDriverForm
              takenEmails={ob.manualDrivers.map((d) => d.name)}
              onCancel={() => go('drivers')}
              onAdd={({ email }) => {
                onChange({ manualDrivers: [...ob.manualDrivers, { id: `DRV-NEW-${Date.now()}`, name: email }] })
                go('drivers')
              }}
            />
          </div>
        )}

        {/* ---------- Fleet · Data range & sync (the sync starts here) ---------- */}
        {step === 'range' && (
          <>
            <div className="modal-body cfm-period">
              {fleetSub}
              {ob.syncStarted ? (
                <div className="cfm3-sync ok">
                  <span className="cfm3-sync-ico">
                    {syncing ? <Loader2 size={16} className="cfm-spin" /> : <Check size={16} strokeWidth={3} />}
                  </span>
                  <div>
                    <b>
                      {syncing
                        ? `Syncing ${labelForPeriod(ob.range ?? '3m')} · ${Math.round(progress)}%`
                        : `${labelForPeriod(ob.range ?? '3m')} synced`}
                    </b>
                    <span>
                      {syncing
                        ? 'It keeps running if you continue or close this window — your dashboard fills in oldest to newest.'
                        : 'Add more history anytime from Manage Fleet.'}
                    </span>
                  </div>
                </div>
              ) : (
                <>
                  <p className="cfm-sub">
                    {eldConnected
                      ? 'How much history should we pull to build your operation? You can add more later from Manage Fleet.'
                      : eldBlocked
                        ? "Your ELD isn't connected yet, so nothing syncs now. Pick the range we'll sync as soon as it's ready — or decide later and we'll pull 3 months."
                        : 'Connect your ELD first — your operation is read from it. You can still pick the range now.'}
                  </p>
                  <div className="field">
                    <label>Data range</label>
                    <div className="cfm-select">
                      <button className="cfm-select-trigger" onClick={() => setRangeOpen((o) => !o)}>
                        <span>{SYNC_PERIODS.find((p) => p.key === range)?.label}</span>
                        <ChevronDown size={16} className="chev" />
                      </button>
                      {rangeOpen && (
                        <>
                          <div className="cfm-select-backdrop" onClick={() => setRangeOpen(false)} />
                          <div className="cfm-select-menu">
                            {SYNC_PERIODS.map((p) => (
                              <button
                                key={p.key}
                                className={`cfm-select-opt ${range === p.key ? 'active' : ''}`}
                                onClick={() => {
                                  setRange(p.key)
                                  setRangeOpen(false)
                                }}
                              >
                                {p.label}
                                <span className="cfm3-opt-time">~{fmtMinutes(syncMinutes(p.key)).replace('about ', '')}</span>
                                {range === p.key && <Check size={15} />}
                              </button>
                            ))}
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                  {/* Sync-time notice: the confirmation lives here, not in a separate step. */}
                  {eldConnected && (
                    <div className={`cfm3-sync ${syncMinutes(range) >= 30 ? 'warn' : ''}`}>
                      <span className="cfm3-sync-ico">
                        {syncMinutes(range) >= 30 ? <AlertTriangle size={16} /> : <Clock size={16} />}
                      </span>
                      <div>
                        <b>
                          Syncing {labelForPeriod(range).toLowerCase()} takes {fmtMinutes(syncMinutes(range))}
                        </b>
                        <span>
                          {syncMinutes(range) >= 30
                            ? 'That’s a long first sync. Consider 3 months now and add more history later from Manage Fleet. '
                            : ''}
                          It runs in the background: you can pick your fuel card or close this window, and your
                          dashboard fills in oldest to newest.
                        </span>
                      </div>
                    </div>
                  )}
                  {!ob.tms && eldConnected && (
                    <p className="cfm3-note">
                      No TMS yet — we sync your operation from {ob.eld!.name} and add loads and revenue once your TMS
                      is connected.
                    </p>
                  )}
                </>
              )}
            </div>
            {foot(
              ob.syncStarted ? (
                <button className="btn-pill" onClick={() => go('fuel')}>
                  Next: Fuel card <ChevronRight size={15} />
                </button>
              ) : eldConnected ? (
                <button
                  className="btn-pill"
                  disabled={cabinsMissing || !ob.fleetDone}
                  onClick={() => {
                    onChange({ range, rangeDeferred: false })
                    onStartSync(range)
                    go('fuel')
                  }}
                >
                  <Play size={14} /> Start sync
                </button>
              ) : eldBlocked ? (
                <button
                  className="btn-pill"
                  onClick={() => {
                    onChange({ range, rangeDeferred: false })
                    go('fuel')
                  }}
                >
                  Save and continue <ChevronRight size={15} />
                </button>
              ) : (
                <button className="btn-pill" onClick={() => go('eld')}>
                  Connect your ELD <ChevronRight size={15} />
                </button>
              ),
              !ob.syncStarted && eldBlocked ? (
                <button
                  className="btn-text"
                  onClick={() => {
                    onChange({ range: null, rangeDeferred: true })
                    go('fuel')
                  }}
                >
                  Decide later
                </button>
              ) : !ob.syncStarted && eldConnected && !ob.fleetDone ? (
                <span className="cfm-foot-msg">Review your cabins, drivers and trailers first</span>
              ) : undefined,
            )}
          </>
        )}

        {/* ---------- Fuel card (last step: finishing closes the wizard) ---------- */}
        {step === 'fuel' && (
          <>
            <div className="modal-body">
              <p className="cfm-sub">
                Which fuel card does your fleet use? We calculate your fuel savings and leakage with its stations and
                discounts.
              </p>
              <div className="cfm-fc-list">
                {FUEL_CARD_CATALOG.map((c) => {
                  const on = ob.fuelCard?.kind === 'catalog' && ob.fuelCard.name === c.name
                  return (
                    <button
                      key={c.name}
                      className={`cfm-fc-row ${on ? 'sel' : ''}`}
                      onClick={() => onChange({ fuelCard: { kind: 'catalog', name: c.name } })}
                    >
                      <span className={`cfm-radio ${on ? 'on' : ''}`} />
                      <span className="cfm-tms-logo sm">{c.mono}</span>
                      <span className="cfm-fc-main">
                        <span className="cfm-fc-name">
                          {c.name}
                          {c.name === 'efRouting' && ob.efroutingCardRequested && (
                            <span className="cfm-req-badge">Card requested</span>
                          )}
                        </span>
                        <span className="cfm-fc-note">{c.note}</span>
                      </span>
                    </button>
                  )
                })}
                {ob.fuelCard?.kind === 'custom' && (
                  <div className="cfm-fc-row sel custom">
                    <span className="cfm-radio on" />
                    <span className="cfm-tms-logo sm">{initials(ob.fuelCard.provider)}</span>
                    <span className="cfm-fc-main">
                      <span className="cfm-fc-name">
                        {ob.fuelCard.provider} <span className="cfm-req-badge">Request sent</span>
                      </span>
                      <span className="cfm-fc-note">
                        We&apos;re setting up your card. Meanwhile we use the efRouting fuel card.
                      </span>
                    </span>
                  </div>
                )}
                <button className="cfm-fc-add" onClick={() => go('fuel-add')}>
                  <Plus size={15} /> Add new fuel card
                </button>
              </div>
              {!upsellHidden && !ob.efroutingCardRequested && (
                <div className="cfm-upsell">
                  <span className="cfm-upsell-ico">
                    <CreditCard size={17} />
                  </span>
                  <div className="cfm-upsell-main">
                    <span className="cfm-upsell-title">
                      Save up to <b>$0.80/gal</b> with the efRouting Fuel Card
                    </span>
                    <span className="cfm-upsell-sub">Exclusive discounts at 20,000+ stations across the US</span>
                    <button className="cfm-upsell-cta" onClick={requestEfRoutingCard}>
                      Request your card <ChevronRight size={14} />
                    </button>
                  </div>
                  <button className="cfm-upsell-x" onClick={() => setUpsellHidden(true)} aria-label="Dismiss">
                    <X size={13} />
                  </button>
                </div>
              )}

              {/* Optional accuracy boost (moved here from the old review step). */}
              <div className="cfm-tx">
                <span className="cfm-tx-ico">
                  <Receipt size={17} />
                </span>
                <div className="cfm-tx-main">
                  <span className="cfm-tx-title">Optional · get the most accurate fuel numbers</span>
                  <span className="cfm-tx-body">
                    We estimate your fuel spend from your ELD with ~95% accuracy. Share your fuel transaction records
                    and we&apos;ll use them as the source instead.
                  </span>
                  {ob.transactionsContact || pendingRequest('transactions') ? (
                    <span className="cfm-tx-done">
                      <Check size={13} strokeWidth={3} /> We&apos;ll reach out to coordinate it with you
                    </span>
                  ) : (
                    <>
                      <span className="cfm-rv-miss">
                        <b>If you skip it:</b> {ONBOARDING_LOSS.transactions.loss}
                      </span>
                      <button
                        className="cfm-tx-cta"
                        onClick={() => {
                          onRequest('transactions', 'Share fuel transactions')
                          onChange({ transactionsContact: true })
                        }}
                      >
                        Contact me to set this up
                      </button>
                    </>
                  )}
                </div>
              </div>
            </div>
            {foot(
              <button className="btn-pill" disabled={!ob.fuelCard} onClick={onClose}>
                <Check size={15} strokeWidth={3} /> Finish
              </button>,
              !ob.fuelCard ? <span className="cfm-foot-msg">Pick a fuel card to finish</span> : undefined,
            )}
          </>
        )}

        {step === 'fuel-add' && (
          <>
            <div className="modal-body">
              <p className="cfm-sub">You can request a new fuel card with efRouting or add your existing fuel card.</p>
              <button
                className="cfm-option"
                onClick={() => {
                  requestEfRoutingCard()
                  go('fuel')
                }}
              >
                <span className="cfm-option-icon blue">
                  <Fuel size={19} />
                </span>
                <span className="cfm-option-main">
                  <span className="cfm-option-title">Request efRouting Fuel Card</span>
                  <span className="cfm-option-tag">Get a fuel card provided by efRouting</span>
                </span>
              </button>
              <button className="cfm-option" onClick={() => go('fuel-privacy')}>
                <span className="cfm-option-icon">
                  <Plus size={19} />
                </span>
                <span className="cfm-option-main">
                  <span className="cfm-option-title">Add your existing fuel card</span>
                  <span className="cfm-option-tag">Submit your current fuel card details</span>
                </span>
              </button>
            </div>
            {foot()}
          </>
        )}

        {step === 'fuel-privacy' && (
          <>
            <div className="modal-body">
              <div className="cfm-privacy-head">
                <ShieldCheck size={22} />
                <span>We value your privacy and security</span>
              </div>
              <div className="cfm-privacy-item">
                <Check size={15} strokeWidth={3} />
                <div>
                  <b>No sensitive information required</b>
                  <span>We will never ask for your card number, CVV, PIN or any confidential card details.</span>
                </div>
              </div>
              <div className="cfm-privacy-item">
                <Check size={15} strokeWidth={3} />
                <div>
                  <b>What we need</b>
                  <span>
                    Only your fuel card provider name and any account details that help us optimize your fuel
                    savings.
                  </span>
                </div>
              </div>
            </div>
            {foot(
              <button className="btn-pill" onClick={() => go('fuel-custom')}>
                I understand, continue
              </button>,
            )}
          </>
        )}

        {step === 'fuel-custom' && (
          <>
            <div className="modal-body">
              <p className="cfm-sub">
                We&apos;ll contact you to get the stations and discounts your card gives you access to. Meanwhile we
                use the efRouting fuel card, so your fuel analysis never runs without a network.
              </p>
              <div className="field">
                <label>Fuel card provider</label>
                <div className="field-input">
                  <input
                    autoFocus
                    type="text"
                    placeholder="e.g. Pilot, TA Petro, Comdata…"
                    value={cardProvider}
                    onChange={(e) => setCardProvider(e.target.value)}
                  />
                </div>
                <span className="cfm-oblig">Required</span>
              </div>
              <div className="field">
                <label>Account details (optional)</label>
                <textarea
                  className="cfm-textarea"
                  placeholder="Anything that helps us set it up — e.g. your account manager or program name"
                  value={cardDetails}
                  onChange={(e) => setCardDetails(e.target.value)}
                />
              </div>
              <label className="it-consent-row">
                <input type="checkbox" checked={cardConsent} onChange={(e) => setCardConsent(e.target.checked)} />
                <span>
                  I agree that efRouting may contact me and my fuel card provider to set up my card&apos;s stations
                  and discounts.
                </span>
              </label>
            </div>
            {foot(
              <button className="btn-pill" disabled={!cardProvider.trim() || !cardConsent} onClick={sendCustomCard}>
                Send request
              </button>,
            )}
          </>
        )}
      </div>
    </div>
  )
}
