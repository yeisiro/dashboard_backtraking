import { useCallback, useEffect, useState } from 'react'
import Sidebar, { type View, type Version, type V3Page } from './components/Sidebar'
import SignupV3, { type SignupAccount } from './components/SignupV3'
import SetupGuide, { onboardingGaps, setupItems } from './components/SetupGuide'
import { SetupWelcome, SampleBanner } from './components/SetupNudges'
import { type WizardTarget } from './components/ConnectFleetV2'
import ConnectFleetV3 from './components/ConnectFleetV3'
import MyCompanyV3, { type CompanyManageTab } from './components/MyCompanyV3'
import { EMPTY_FUEL_DATA, fuelDataSim, type FuelData } from './components/FuelDataV3'
import ManageFleetModal from './components/ManageFleetModal'
import Header from './components/Header'
import Toolbar, { type DataTab } from './components/Toolbar'
import { type DeadheadMode } from './components/DeadheadFilter'
import KpiCards from './components/KpiCards'
import MoneyLeakage from './components/MoneyLeakage'
import PotentialRecovery, { type FleetMode } from './components/PotentialRecovery'
import LiveOperations from './components/LiveOperations'
import MarketMap, { type MapFocus } from './components/MarketMap'
import FullData, { type SubTab } from './components/FullData'
import SyncBar from './components/SyncBar'
import Toast from './components/Toast'
import { type SyncState } from './components/ConnectFleetModal'
import {
  type FleetCabin,
  type FleetDriver,
  type Integration,
  type PeriodKey,
  type OnboardingState,
  type OnboardingRequest,
  type RequestType,
  isOpenRequest,
  monthsForPeriod,
  DRIVER_POOL,
  CABIN_POOL,
  TRAILER_POOL,
  EMPTY_ONBOARDING,
  ONBOARDING_LOSS,
} from './data'
import { PeriodContext, initialCompareRange } from './PeriodContext'

export default function App() {
  const [compareLabel, setCompareLabel] = useState('vs prev 7d')
  const [compareRange, setCompareRange] = useState(initialCompareRange())
  const [rangeDays, setRangeDays] = useState(7)
  const [fleetMode, setFleetMode] = useState<FleetMode>('full')
  // Prototype case: fuel bought below the optimal price at off-plan stations.
  const [fuelOffPlan, setFuelOffPlan] = useState(false)
  // V1 = summary, V2 = full dashboard, V3 = full onboarding (sign-up first,
  // then the V2 dashboard). `view` is what the dashboard components read.
  const [version, setVersion] = useState<Version>('v1')
  const view: View = version === 'v1' ? 'summary' : 'dashboard'
  // V3: the account created in the sign-up flow (null = still signing up).
  const [v3Account, setV3Account] = useState<SignupAccount | null>(null)
  // V3 setup guide: expanded right after sign-up; can be minimized, and only
  // closed once the minimum is done.
  const [guideOpen, setGuideOpen] = useState(true)
  const [guideDismissed, setGuideDismissed] = useState(false)
  // V3: one-time start moment after sign-up, and the guide reopening on the
  // next step when the wizard is closed half-way.
  const [welcomeOpen, setWelcomeOpen] = useState(false)
  const [guideResume, setGuideResume] = useState(false)
  // Step the guide asked the wizard to open at (consumed by Toolbar).
  const [wizardTarget, setWizardTarget] = useState<WizardTarget | null>(null)
  const clearWizardTarget = useCallback(() => setWizardTarget(null), [])
  // V3 page (Dashboard / My Company). My Company hosts its own wizard and
  // Manage Fleet so they open over it instead of jumping to the dashboard.
  const [v3Page, setV3Page] = useState<V3Page>('dashboard')
  const [companyWizard, setCompanyWizard] = useState<{ at?: WizardTarget } | null>(null)
  const [companyManage, setCompanyManage] = useState<CompanyManageTab | null>(null)
  // A "Trips Here" new-tab link (see FuelSavings.tsx's openPlaceTrips) lands
  // here with ?tab=full&class=... — a fresh tab has no in-memory state to
  // inherit, so the query string is what carries the tab/class filter over.
  const [dataTab, setDataTab] = useState<DataTab>(() =>
    new URLSearchParams(window.location.search).get('tab') === 'full' ? 'full' : 'overview',
  )
  const [tripsBand, setTripsBand] = useState<'best' | 'worst' | null>(null)
  const [classFilter, setClassFilter] = useState<string[]>(() => {
    const cls = new URLSearchParams(window.location.search).get('class')
    return cls ? cls.split(',').filter(Boolean) : []
  })
  const [truckFilter, setTruckFilter] = useState<string[]>([])
  const [driverFilter, setDriverFilter] = useState<string[]>([])
  // Analysis dimension (V2 only): the whole dashboard reads either per truck or
  // per driver — the two filters never coexist, the user switches between them.
  const [analysisDim, setAnalysisDim] = useState<'trucks' | 'drivers'>('trucks')
  // A truck clicked in Live Operation Monitoring, isolated on the Fleet map.
  const [mapFocus, setMapFocus] = useState<MapFocus | null>(null)
  // A load id clicked in Live Operation Monitoring — seeds the Trips search so
  // Full Data opens pre-filtered to that single load.
  const [tripSearchSeed, setTripSearchSeed] = useState<string | null>(null)
  const [deadheadMode, setDeadheadMode] = useState<DeadheadMode>('in-range')
  const [fullDataSubTab, setFullDataSubTab] = useState<SubTab>('Trips')
  // Trips and Fleet Analytics always need each trip's untouched full
  // deadhead to add up right, so the Deadhead filter locks to "Full trip"
  // while either subtab is active.
  const deadheadLocked =
    dataTab === 'full' && (fullDataSubTab === 'Trips' || fullDataSubTab === 'Fleet Analytics')
  useEffect(() => {
    if (deadheadLocked) setDeadheadMode('full-trip')
  }, [deadheadLocked])
  const noData = fleetMode === 'empty'
  const [rangeEnd, setRangeEnd] = useState(() => {
    const t = new Date()
    return new Date(t.getFullYear(), t.getMonth(), t.getDate())
  })
  const setPeriod = (label: string, days: number, range: string, end?: Date) => {
    setCompareLabel(label)
    setRangeDays(days)
    setCompareRange(range)
    if (end) setRangeEnd(end)
  }

  // ── Fleet + background sync ────────────────────────────────────────────
  // The linked cabins, drivers and connected integrations (with each cabin/
  // driver's sync window) live here so the flip from "Connect Fleet" → "Manage
  // Fleet" and the manage view survive across V1/V2.
  const [fleet, setFleet] = useState<FleetCabin[]>([])
  const [drivers, setDrivers] = useState<FleetDriver[]>([])
  const [integrations, setIntegrations] = useState<Integration[]>([])
  const [sync, setSync] = useState<SyncState | null>(null)
  const [syncToast, setSyncToast] = useState(false)

  // The sync fills over a window that scales with how much history was asked
  // for — a full year of data takes much longer than a single month.
  const SYNC_SECONDS: Record<number, number> = { 1: 5, 3: 10, 6: 30, 12: 90 }

  const startOfDayLocal = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate())
  const monthsBetween = (from: Date, to: Date) =>
    Math.max(1, Math.round((to.getTime() - from.getTime()) / (30 * 86400000)))

  // Run the sync bar for an explicit [from, to] window (duration scales with
  // how many months of history the window spans).
  const runSyncRange = (from: Date, to: Date) => {
    const months = monthsBetween(from, to)
    const seconds = SYNC_SECONDS[months] ?? 30
    const inc = 100 / (seconds * 10) // 10 ticks/sec
    setSync({ progress: 0, start: from, target: to, done: false, inc })
  }

  // Sync (or re-sync) the given cabins for a date window: upsert their synced
  // coverage and kick off the background sync. Used by the connect wizard, the
  // manage "Add cabins" flow, and the on-demand per-cabin sync.
  const syncCabins = (cabinIds: string[], from: Date, to: Date) => {
    if (cabinIds.length === 0) return
    setFleet((prev) => {
      const map = new Map(prev.map((c) => [c.id, c]))
      cabinIds.forEach((id) => map.set(id, { id, syncedFrom: from, syncedTo: to }))
      return [...map.values()]
    })
    runSyncRange(from, to)
  }
  const removeCabin = (id: string) => setFleet((prev) => prev.filter((c) => c.id !== id))

  // Drivers carry no sync window — linking just adds them to the DB. `extra`
  // carries manually added drivers (typed in the Connect wizard) whose names
  // aren't in the discovered pool.
  const addDrivers = (driverIds: string[], extra: FleetDriver[] = []) => {
    if (driverIds.length === 0 && extra.length === 0) return
    setDrivers((prev) => {
      const map = new Map(prev.map((d) => [d.id, d]))
      driverIds.forEach((id) => {
        const name = DRIVER_POOL.find((p) => p.id === id)?.name ?? id
        map.set(id, { id, name })
      })
      extra.forEach((d) => map.set(d.id, d))
      return [...map.values()]
    })
  }

  // Track a connected integration (dedupe by type+name). `label` is the
  // operator's reference name; defaults to the provider name when blank.
  const connectIntegration = (type: 'eld' | 'tms', name: string, mono: string, label?: string) =>
    setIntegrations((prev) =>
      prev.some((i) => i.type === type && i.name === name)
        ? prev
        : [...prev, { type, name, mono, label: label?.trim() || name }],
    )
  const removeIntegration = (type: 'eld' | 'tms', name: string) =>
    setIntegrations((prev) => prev.filter((i) => !(i.type === type && i.name === name)))

  // Connect wizard: link the chosen cabins (over the picked window) + drivers,
  // and start syncing the cabins.
  const linkFleet = (cabinIds: string[], driverIds: string[], range: PeriodKey, extraDrivers: FleetDriver[] = []) => {
    addDrivers(driverIds, extraDrivers)
    if (cabinIds.length > 0) {
      const to = startOfDayLocal(new Date())
      const from = new Date(to.getFullYear(), to.getMonth() - monthsForPeriod(range), to.getDate())
      syncCabins(cabinIds, from, to)
    }
  }

  // ── V2 onboarding ───────────────────────────────────────────────────────
  // Wizard progress + the requests it opens live here so closing the modal
  // never loses them and reopening resumes at the first pending step.
  const [onboarding, setOnboarding] = useState<OnboardingState>(EMPTY_ONBOARDING)
  const [requests, setRequests] = useState<OnboardingRequest[]>([])
  const [notice, setNotice] = useState<string | null>(null)
  // Stable so the toast's auto-dismiss timer isn't reset by the sync ticks.
  const clearNotice = useCallback(() => setNotice(null), [])
  const patchOnboarding = (patch: Partial<OnboardingState>) => setOnboarding((o) => ({ ...o, ...patch }))

  const REQUEST_NOTICE: Record<RequestType, string> = {
    eld: "Request sent — we'll set up your ELD and let you know when it's ready.",
    tms: "Request sent — we'll set up your TMS and let you know when it's ready.",
    'fuel-card': "Request sent — we'll contact you to set up your fuel card.",
    'efrouting-card': "Request sent — you'll get an email with your efRouting Fuel Card details.",
    transactions: "Request sent — we'll reach out to coordinate your fuel transactions.",
  }
  const addRequest = (type: RequestType, detail: string) => {
    setRequests((prev) => [
      ...prev,
      { id: `REQ-${prev.length + 1}`, type, detail, status: 'sent', createdAt: new Date() },
    ])
    setNotice(REQUEST_NOTICE[type])
  }

  // `range` comes from the V3 Fleet step, which starts the sync in the same
  // click that saves the range (the state update isn't visible here yet).
  const startOnboardingSync = (ob: OnboardingState = onboarding, range?: PeriodKey) => {
    const r = range ?? ob.range ?? '3m'
    linkFleet(ob.cabins, DRIVER_POOL.map((d) => d.id), r, ob.manualDrivers)
    patchOnboarding({ syncStarted: true, range: r, rangeDeferred: false })
  }

  // Prototype stand-in for the efRouting team closing every open request
  // (flow F5). Applies each request's effect: a custom fuel card replaces the
  // temporary efRouting one, a newly supported TMS/ELD connects and syncs the
  // same range the org picked, and the org gets a notice.
  const pendingRequests = requests.filter(isOpenRequest)
  const receivedRequests = requests.filter((r) => r.status === 'sent')
  // Prototype: the team reviews the new requests (Sent → In review). It gives
  // an estimated date when it can (proposal: ELD/TMS ~3 days, a custom fuel
  // card ~2, the efRouting card ~5 to ship); fuel transactions are coordinated
  // on a call, so no date until then.
  const REVIEW_ETA_DAYS: Partial<Record<RequestType, number>> = { eld: 3, tms: 3, 'fuel-card': 2, 'efrouting-card': 5 }
  const startRequests = () => {
    if (receivedRequests.length === 0) return
    const today = startOfDayLocal(new Date())
    setRequests((prev) =>
      prev.map((r) => {
        if (r.status !== 'sent') return r
        const days = REVIEW_ETA_DAYS[r.type]
        const eta = days ? new Date(today.getFullYear(), today.getMonth(), today.getDate() + days) : undefined
        return { ...r, status: 'in-review', eta }
      }),
    )
    setNotice(`Our team is reviewing ${receivedRequests.length} request${receivedRequests.length === 1 ? '' : 's'}.`)
  }
  // Prototype: the team can't do one (unsupported provider it won't integrate,
  // card program without public discounts…). The org gets the reason and the
  // way forward — the only time a request asks it to do something.
  const rejectableRequest = pendingRequests.find((r) => r.type === 'eld' || r.type === 'tms' || r.type === 'fuel-card')
  const rejectRequest = () => {
    const r = rejectableRequest
    if (!r) return
    const outcome =
      r.type === 'fuel-card'
        ? `${r.detail.split(' — ')[0]} doesn't share its station discounts with us yet. You keep the efRouting network, so your fuel analysis doesn't change.`
        : `We can't integrate ${r.detail} for now. Connect another ${r.type.toUpperCase()} to bring in your data.`
    if (r.type === 'fuel-card' && onboarding.fuelCard?.kind === 'custom')
      patchOnboarding({ fuelCard: { kind: 'catalog', name: 'efRouting' } })
    if ((r.type === 'eld' || r.type === 'tms') && onboarding[r.type]?.name === r.detail) patchOnboarding({ [r.type]: null })
    setRequests((prev) => prev.map((x) => (x.id === r.id ? { ...x, status: 'rejected', closedAt: new Date(), outcome } : x)))
    setNotice(`Update on ${r.id}: we couldn't complete it. See My Company → Setup requests.`)
  }
  const resolveRequests = () => {
    if (pendingRequests.length === 0) return
    const ob = onboarding
    const patch: Partial<OnboardingState> = {}
    const notes: string[] = []
    // What changed for each request — shown on its completed row.
    const outcomes: Record<string, string> = {}
    pendingRequests.forEach((r) => {
      const before = notes.length
      if (r.type === 'fuel-card' && ob.fuelCard?.kind === 'custom') {
        patch.fuelCard = { kind: 'catalog', name: ob.fuelCard.provider }
        notes.push(`${ob.fuelCard.provider} fuel card active, fuel analysis recalculated`)
      }
      if (r.type === 'eld' || r.type === 'tms') {
        // From the wizard (the onboarding source itself) or from Manage Fleet
        // (an extra provider) — either way it now connects.
        const src = ob[r.type]
        const fromWizard = src?.status === 'unsupported' && src.name === r.detail
        if (fromWizard) patch[r.type] = { ...src, status: 'connected' }
        const mono = fromWizard
          ? src.mono
          : r.detail.split(/\s+/).map((w) => w[0]?.toUpperCase() ?? '').join('').slice(0, 2)
        connectIntegration(r.type, r.detail, mono)
        notes.push(`${r.detail} connected`)
      }
      if (r.type === 'transactions') notes.push('fuel transactions set up — exact fuel spend per transaction')
      if (r.type === 'efrouting-card') notes.push('efRouting Fuel Card issued')
      if (notes.length > before) outcomes[r.id] = notes.slice(before).join(' · ')
    })
    const extrasFrom = notes.length
    // Fleet left for later (no ELD/TMS connected at the fleet step): once the
    // ELD connects, bring in everything it finds plus anything added by hand.
    if (ob.fleetDeferred && (patch.eld?.status === 'connected' || ob.eld?.status === 'connected')) {
      patch.cabins = [...new Set([...ob.cabins, ...CABIN_POOL])]
      patch.trailers = [...new Set([...ob.trailers, ...TRAILER_POOL])]
      patch.fleetDeferred = false
      notes.push(`${CABIN_POOL.length} cabins and ${TRAILER_POOL.length} trailers brought in from your ELD`)
    }
    if (ob.rangeDeferred && (patch.eld?.status === 'connected' || ob.eld?.status === 'connected')) {
      patch.range = '3m'
      patch.rangeDeferred = false
      notes.push('syncing the last 3 months')
    }
    const closedAt = new Date()
    setRequests((prev) =>
      prev.map((r) =>
        isOpenRequest(r)
          ? {
              ...r,
              status: 'completed',
              closedAt,
              // The ELD brought the fleet / range in too — say so on its row.
              outcome: [outcomes[r.id] ?? 'Done', ...(r.type === 'eld' ? notes.slice(extrasFrom) : [])].join(' · '),
            }
          : r,
      ),
    )
    const next = { ...ob, ...patch }
    setOnboarding(next)
    // ELD/TMS now connected: sync the range the org already picked. If the
    // sync never started (ELD was the blocker) and the rest is done, start it.
    const sourceResolved = pendingRequests.some((r) => r.type === 'eld' || r.type === 'tms')
    if (sourceResolved && next.eld?.status === 'connected' && next.fleetDone && next.range && (next.fuelCard || version === 'v3')) {
      if (next.syncStarted) {
        const to = startOfDayLocal(new Date())
        runSyncRange(new Date(to.getFullYear(), to.getMonth() - monthsForPeriod(next.range), to.getDate()), to)
      } else {
        startOnboardingSync(next)
      }
    }
    setNotice(`Completed: ${notes.join(' · ')}.`)
  }

  // A brand-new organization: nothing connected, linked or requested.
  // V3 · My Company fuel data (discounted prices + transactions, S127·AP·1).
  const [fuelData, setFuelData] = useState<FuelData>(EMPTY_FUEL_DATA)
  const resetOrg = () => {
    setFuelData(EMPTY_FUEL_DATA)
    setOnboarding(EMPTY_ONBOARDING)
    setRequests([])
    setFleet([])
    setDrivers([])
    setIntegrations([])
    setSync(null)
  }
  // V3 sign-up finished: the new org lands on the dashboard (sample data) with
  // nothing connected yet, ready to start its own Connect Fleet.
  const completeSignup = useCallback((acct: SignupAccount) => {
    setOnboarding(EMPTY_ONBOARDING)
    setRequests([])
    setFleet([])
    setDrivers([])
    setIntegrations([])
    setSync(null)
    setDataTab('overview')
    setGuideOpen(true)
    setGuideDismissed(false)
    setV3Page('dashboard')
    setWelcomeOpen(true)
    setGuideResume(false)
    setV3Account(acct)
  }, [])

  // V3: closing the wizard half-way reopens the guide on the next step
  // ("Pick up where you left off") instead of a toast that's easy to miss.
  const onWizardClosed = () => {
    if (version !== 'v3' || onboarding.syncStarted) return
    const left = setupItems(onboarding).filter((i) => i.state === 'todo').length
    if (left > 0) {
      setGuideDismissed(false)
      setGuideOpen(true)
      setGuideResume(true)
    }
  }
  // V3: open the wizard at a step, from the guide, the banner or the welcome.
  const openSetup = (t?: WizardTarget) => {
    setGuideResume(false)
    if (v3Page === 'company') return setCompanyWizard({ at: t })
    setDataTab('overview')
    setWizardTarget(t ?? 'eld')
  }
  // Closing the guide with requests still open points to where to follow them.
  const dismissGuide = () => {
    setGuideDismissed(true)
    if (pendingRequests.length > 0)
      setNotice('Follow your open requests anytime in My Company → Setup requests.')
  }
  const shareTransactions = () => {
    addRequest('transactions', 'Share fuel transactions')
    patchOnboarding({ transactionsContact: true })
  }

  // V3: notices on the KPI cards affected by what's skipped or pending.
  const v3Gaps = version === 'v3' && v3Account ? onboardingGaps(onboarding, requests) : []
  const kpiNotes: Record<string, { text: string; tip: string }> = {}
  if (v3Gaps.includes('fuelcard-pending'))
    kpiNotes.Fuel = { text: 'efRouting network', tip: ONBOARDING_LOSS['fuelcard-pending'].loss }
  else if (v3Gaps.includes('transactions') && onboarding.syncStarted)
    kpiNotes.Fuel = { text: 'Estimated from ELD', tip: ONBOARDING_LOSS.transactions.loss }
  if (v3Gaps.includes('tms-pending'))
    kpiNotes.Profitability = { text: 'No TMS yet', tip: ONBOARDING_LOSS['tms-pending'].loss }
  const initials = (name: string) =>
    name.trim().split(/\s+/).map((w) => w[0]?.toUpperCase() ?? '').join('').slice(0, 2)

  // Prototype controls for the onboarding (shown on the dashboard and My Company).
  const onboardingSim = (
    <>
      <span className="fleet-sim-label fleet-sim-sep">Onboarding requests</span>
      <button
        className="fleet-sim-btn"
        disabled={receivedRequests.length === 0}
        onClick={startRequests}
        title="Simulates the efRouting team starting on the new requests"
      >
        Review {receivedRequests.length} new
      </button>
      <button
        className="fleet-sim-btn"
        disabled={pendingRequests.length === 0}
        onClick={resolveRequests}
        title="Simulates the efRouting team completing every open request"
      >
        Complete {pendingRequests.length} open
      </button>
      <button
        className="fleet-sim-btn"
        disabled={!rejectableRequest}
        onClick={rejectRequest}
        title="Simulates the efRouting team rejecting one ELD / TMS / fuel card request"
      >
        Reject 1
      </button>
      <button className="fleet-sim-btn" onClick={resetOrg} title="Start the onboarding over as a brand-new organization">
        Reset onboarding
      </button>
      {version === 'v3' && (
        <button
          className="fleet-sim-btn"
          onClick={() => {
            resetOrg()
            setV3Account(null)
          }}
          title="Go back to the start of the V3 sign-up"
        >
          Restart sign-up
        </button>
      )}
    </>
  )

  // Tick progress to 100 at the pace set by `inc`. Deps are (active, done) —
  // both stable across the per-tick progress updates, so the interval isn't
  // torn down each tick.
  useEffect(() => {
    if (!sync || sync.done) return
    const id = setInterval(() => {
      setSync((s) => {
        if (!s || s.done) return s
        const next = Math.min(100, s.progress + s.inc)
        return { ...s, progress: next, done: next >= 100 }
      })
    }, 100)
    return () => clearInterval(id)
  }, [sync === null, sync?.done])

  // On completion: fire the toast, then retire the bar after a short beat.
  useEffect(() => {
    if (!sync?.done) return
    setSyncToast(true)
    const t = setTimeout(() => setSync(null), 4000)
    return () => clearTimeout(t)
  }, [sync?.done])

  // V3 starts at sign-up, full screen (as in production). A small switcher
  // keeps the other versions one click away.
  if (version === 'v3' && !v3Account) {
    return (
      <>
        <SignupV3 onComplete={completeSignup} />
        <div className="su-versions">
          {(['v1', 'v2', 'v3'] as Version[]).map((v) => (
            <button key={v} className={version === v ? 'active' : ''} onClick={() => setVersion(v)}>
              {v.toUpperCase()}
            </button>
          ))}
        </div>
      </>
    )
  }

  return (
    <PeriodContext.Provider value={{ compareLabel, compareRange, rangeDays, rangeEnd, setPeriod }}>
      <div
        className={`app ${
          version === 'v3' && v3Account && !guideDismissed ? (guideOpen ? 'has-guide-open' : 'has-guide-pill') : ''
        }`}
      >
        <Sidebar
          version={version}
          onVersionChange={setVersion}
          page={version === 'v3' && v3Account ? v3Page : undefined}
          onPageChange={setV3Page}
        />
        <div className="main">
          <Header initials={version === 'v3' && v3Account ? initials(v3Account.name) || 'DP' : 'DP'} />
          <main className="content">
            {sync && <SyncBar sync={sync} />}
            {version === 'v3' && v3Account && v3Page === 'company' ? (
              <>
                <MyCompanyV3
                  account={v3Account}
                  ob={{ ...EMPTY_ONBOARDING, ...onboarding }}
                  onChange={patchOnboarding}
                  requests={requests}
                  onRequest={addRequest}
                  fleet={fleet}
                  drivers={drivers}
                  onAddDrivers={(extra) => addDrivers([], extra)}
                  onOpenWizard={(at) => setCompanyWizard({ at })}
                  onOpenManage={setCompanyManage}
                  fuelData={fuelData}
                  onFuelData={(p) => setFuelData((d) => ({ ...d, ...p }))}
                />
                <div className="fleet-sim">
                  {onboardingSim}
                  {fuelDataSim(fuelData, (p) => setFuelData((d) => ({ ...d, ...p })))}
                </div>
              </>
            ) : (
            <>
            {version === 'v3' && v3Account && (
              <SampleBanner
                ob={{ ...EMPTY_ONBOARDING, ...onboarding }}
                sync={sync}
                onContinue={openSetup}
                onTrack={() => setV3Page('company')}
              />
            )}
            <Toolbar
              tab={dataTab}
              onTabChange={(t) => {
                // A deliberate tab switch clears any load-seeded Trips search.
                setTripSearchSeed(null)
                setDataTab(t)
              }}
              classFilter={classFilter}
              onClassFilterChange={setClassFilter}
              truckFilter={truckFilter}
              onTruckFilterChange={setTruckFilter}
              driverFilter={driverFilter}
              onDriverFilterChange={setDriverFilter}
              dimension={analysisDim}
              onDimensionChange={setAnalysisDim}
              view={view}
              deadheadMode={deadheadMode}
              onDeadheadModeChange={setDeadheadMode}
              deadheadLocked={deadheadLocked}
              onStartSync={linkFleet}
              onConnectIntegration={connectIntegration}
              sync={sync}
              fleet={fleet}
              drivers={drivers}
              integrations={integrations}
              onSyncCabins={syncCabins}
              onRemoveCabin={removeCabin}
              onAddDrivers={addDrivers}
              onRemoveIntegration={removeIntegration}
              onboarding={onboarding}
              onOnboardingChange={patchOnboarding}
              requests={requests}
              onRequest={addRequest}
              onStartOnboardingSync={(r) => startOnboardingSync(onboarding, r)}
              v3={version === 'v3'}
              wizardTarget={wizardTarget}
              onWizardTargetHandled={clearWizardTarget}
              onWizardClosed={onWizardClosed}
            />
            {dataTab === 'full' ? (
              <FullData
                band={tripsBand}
                classFilter={classFilter}
                truckFilter={truckFilter}
                onTruckFilterChange={setTruckFilter}
                driverFilter={driverFilter}
                dimension={analysisDim}
                view={view}
                onSubTabChange={setFullDataSubTab}
                searchSeed={tripSearchSeed}
              />
            ) : (
              <>
                <KpiCards
                  noData={noData}
                  hideMarketPosition={view === 'summary'}
                  cardNotes={kpiNotes}
                  fuelOffPlan={fuelOffPlan}
                />
                <div className={`grid-2 ${view === 'summary' ? 'grid-2-even' : ''}`}>
                  <MoneyLeakage
                    noData={noData}
                    view={view}
                    dimension={analysisDim}
                    hidePoorPlanning={view === 'summary'}
                  />
                  <PotentialRecovery
                    fleetMode={fleetMode}
                    view={view}
                    dimension={analysisDim}
                    hideLeaders={view === 'summary'}
                    onViewTrips={(band, members) => {
                      setTripSearchSeed(null)
                      setTripsBand(band)
                      // Filter Full Data to the picked trucks/drivers — by the
                      // active analysis dimension so the right filter applies.
                      if (members && members.length) {
                        if (analysisDim === 'drivers') setDriverFilter(members)
                        else setTruckFilter(members)
                      }
                      setDataTab('full')
                    }}
                  />
                </div>
                {view === 'summary' && <MarketMap />}
                {view === 'dashboard' && (
                  <div className="grid-live">
                    <LiveOperations
                      noData={noData}
                      onFocusTruck={setMapFocus}
                      focusedId={mapFocus?.label ?? null}
                      onOpenLoad={(loadRef) => {
                        setTripSearchSeed(loadRef)
                        setTruckFilter([])
                        setDriverFilter([])
                        setTripsBand(null)
                        setMapFocus(null)
                        setDataTab('full')
                      }}
                    />
                    <MarketMap
                      fill
                      dimension={analysisDim}
                      focus={mapFocus}
                      onClearFocus={() => setMapFocus(null)}
                    />
                  </div>
                )}
              </>
            )}

            <div className="fleet-sim">
              <span className="fleet-sim-label">Preview dashboard with</span>
              {(
                [
                  { v: 'full', label: 'Full fleet' },
                  { v: 'small', label: 'Small fleet (3)' },
                  { v: 'single', label: 'Single truck' },
                  { v: 'empty', label: 'No truck data' },
                ] as { v: FleetMode; label: string }[]
              ).map((o) => (
                <button
                  key={o.v}
                  className={`fleet-sim-btn ${fleetMode === o.v ? 'active' : ''}`}
                  onClick={() => setFleetMode(o.v)}
                >
                  {o.label}
                </button>
              ))}
              <span className="fleet-sim-label fleet-sim-sep">Fuel case</span>
              <button className={`fleet-sim-btn ${!fuelOffPlan ? 'active' : ''}`} onClick={() => setFuelOffPlan(false)}>
                Overpay
              </button>
              <button
                className={`fleet-sim-btn ${fuelOffPlan ? 'active' : ''}`}
                onClick={() => setFuelOffPlan(true)}
                title="Fleet paid below the optimal price by refueling off-plan"
              >
                Off-plan cheaper
              </button>
              {view === 'dashboard' && onboardingSim}
            </div>
            </>
            )}
          </main>
        </div>
        {syncToast && (
          <Toast
            message="Fleet connected — your operation is ready in the dashboard."
            onDone={() => setSyncToast(false)}
          />
        )}
        {notice && !syncToast && <Toast message={notice} onDone={clearNotice} duration={5500} />}
        {version === 'v3' && v3Account && !guideDismissed && !welcomeOpen && (
          <SetupGuide
            ob={{ ...EMPTY_ONBOARDING, ...onboarding }}
            requests={requests}
            sync={sync}
            open={guideOpen}
            onToggle={(o) => {
              setGuideOpen(o)
              if (!o) setGuideResume(false)
            }}
            resume={guideResume}
            onOpenWizard={openSetup}
            onShareTransactions={shareTransactions}
            onDismiss={dismissGuide}
            onTrackRequests={v3Page === 'company' ? undefined : () => setV3Page('company')}
          />
        )}
        {version === 'v3' && v3Account && welcomeOpen && (
          <SetupWelcome
            firstName={v3Account.name.trim().split(/\s+/)[0] || 'there'}
            onStart={() => {
              setWelcomeOpen(false)
              openSetup('eld')
            }}
            onExplore={() => {
              setWelcomeOpen(false)
              setGuideOpen(true)
            }}
          />
        )}
        {/* V3 · My Company hosts its own wizard and Manage Fleet. */}
        {companyWizard && (
          <ConnectFleetV3
            ob={{ ...EMPTY_ONBOARDING, ...onboarding }}
            onChange={patchOnboarding}
            requests={requests}
            onRequest={addRequest}
            onConnectIntegration={connectIntegration}
            onStartSync={(r) => startOnboardingSync(onboarding, r)}
            sync={sync}
            onClose={() => {
              setCompanyWizard(null)
              onWizardClosed()
            }}
            initialStep={companyWizard.at}
          />
        )}
        {companyManage && (
          <ManageFleetModal
            onClose={() => setCompanyManage(null)}
            sync={sync}
            fleet={fleet}
            drivers={drivers}
            integrations={integrations}
            onSyncCabins={syncCabins}
            onRemoveCabin={removeCabin}
            onAddDrivers={(ids) => addDrivers(ids)}
            onRemoveIntegration={removeIntegration}
            onConnectIntegration={connectIntegration}
            v2
            v3
            trailers={onboarding.trailers}
            onTrailersChange={(ids) => patchOnboarding({ trailers: ids })}
            requests={requests}
            onRequest={addRequest}
            initialTab={companyManage}
          />
        )}
      </div>
    </PeriodContext.Provider>
  )
}
