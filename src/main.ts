import './style.css'
import { connectRealtime } from '../freebuff-realtime/browser.js'
import { NeonAudio } from './audio/synth'
import {
  BOARD_BY_ID,
  BOARD_GROUPS,
  BOARD_MISSIONS,
  BOARDS,
  CAREER_BOARD,
  formatBoardDetail,
  MAP_BOARD,
  missionBoardId,
  MODE_BOARD,
  type BoardGroup,
  type RunSubmission,
} from './game/boards'
import { BotDirector, buildOnlineRoster, fillMatchWithBots } from './game/bots'
import {
  applyMatchOutcome,
  buildNextRoundVoteOptions,
  computeRoundPoints,
  createDefaultProfile,
  levelProgressForXp,
  MODE_LABELS,
  MODE_SHORT_LABELS,
  rankProgressForXp,
  type NextRoundVoteOption,
} from './game/campaign'
import { DT, MatchEngine, VEST_DISABLED_SEC } from './game/engine'
import { ARENA_MAPS, isMultiplayerMap } from './game/maps'
import { initPhysics, lookDir, STANCE_DIMS } from './game/physics'
import { mergeProfiles } from './game/profileMerge'
import {
  applyStoryMissionOutcome,
  CAMPAIGN_DIFFICULTIES,
  countClearedStoryMissions,
  getNextStoryMission,
  getRecommendedMission,
  getStoryMission,
  STORY_MISSIONS,
} from './game/story'
import { StoryDirector } from './game/storyDirector'
import { HumanPlayModeler } from './game/telemetry'
import {
  createIdleInput,
  type AbilityId,
  type CampaignDifficulty,
  type ChatMessage,
  type GameMode,
  type ArenaId,
  type MapId,
  type MatchEvent,
  type MatchSnapshot,
  type PlayerInput,
  type PlayerProfile,
  type PlayerState,
  type QualityTier,
  type Stance,
  type Vec3,
  type WeaponId,
} from './game/types'
import { ABILITIES, ABILITY_LIST, BLASTER_SKINS, VEST_COLORS, WEAPON_LIST, WEAPONS } from './game/weapons'
import { NeonRelay, type RelayTransportMessage, type RoundEvent } from './net/relay'
import { FLUSH_MS } from './net/wire'
import { NeonScene } from './render/scene'
import { FreebuffGameSDK, type LeaderboardView, type RunResult } from './sdk/freebuff-game-sdk'
import { APP_MARKUP } from './ui/markup'

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

function randomRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  let out = ''
  for (let i = 0; i < 4; i++) out += chars[Math.floor(Math.random() * chars.length)]
  return out
}

function fmtClock(sec: number): string {
  const s = Math.max(0, Math.ceil(sec))
  const m = Math.floor(s / 60)
  return `${m}:${String(s % 60).padStart(2, '0')}`
}

const TOUCH_ABILITY_LABEL: Record<AbilityId, string> = {
  'phase-dash': 'Dash',
  'med-stim': 'Heal',
  'pulse-radar': 'Radar',
  'aegis-barrier': 'Wall',
}

/** Fills fields older saves lack and migrates retired items. */
function normalizeProfile(p: PlayerProfile): PlayerProfile {
  // Every starter weapon (unlockXp === 0, e.g. Helios DMR) is always unlocked.
  for (const w of WEAPON_LIST) {
    if (w.unlockXp === 0 && !p.unlockedWeapons.includes(w.id)) p.unlockedWeapons.push(w.id)
  }
  // Retired holo-decoy profiles move to Med-Stim Surge.
  if (!(p.equippedAbilityQ in ABILITIES)) p.equippedAbilityQ = 'phase-dash'
  if (!(p.equippedAbilityE in ABILITIES)) p.equippedAbilityE = 'med-stim'
  if (!Array.isArray(p.equippedLoadout) || p.equippedLoadout.length !== 3) {
    p.equippedLoadout = createDefaultProfile().equippedLoadout
  }
  return p
}

async function boot() {
  $('app').innerHTML = APP_MARKUP
  const canvas = $<HTMLCanvasElement>('arena-canvas')
  const audio = new NeonAudio()
  const sdk = new FreebuffGameSDK({ gameId: 'neon-pulse', version: '1.0.0' })
  const modeler = new HumanPlayModeler()

  let scene: NeonScene
  try {
    scene = new NeonScene(canvas)
  } catch {
    $('app').innerHTML =
      '<div class="scrim"><section class="dialog compact"><h2>WebGL Unavailable</h2><p>Enable hardware acceleration or WebGL to play Lasertag Simulator.</p></section></div>'
    return
  }

  await initPhysics()

  // Progress: this browser's copy right away; the server's copy is merged in once the session exists.
  const freshProfile = () => createDefaultProfile(sdk.player.userId, sdk.player.handle, sdk.player.displayName)
  let profile: PlayerProfile = normalizeProfile(mergeProfiles(freshProfile(), sdk.loadLocalProfile(), null))
  let selectedMode: GameMode = 'tdm'
  let selectedMap: MapId = 'cyber-maze'
  let lobbyTab: 'mp' | 'campaign' = 'mp'
  let selectedMissionId: string = getRecommendedMission(profile).id
  let selectedDifficulty: CampaignDifficulty =
    profile.preferredDifficulty && profile.preferredDifficulty in CAMPAIGN_DIFFICULTIES ? profile.preferredDifficulty : 'normal'
  let roundNumber = 0
  let activeRoom = 'public-1'
  let isPrivateRoom = false

  // Optional dev/test round timer override (?roundSec=N)
  const rawRoundSec = Number(new URLSearchParams(window.location.search).get('roundSec'))
  const overrideRoundSec = Number.isFinite(rawRoundSec) && rawRoundSec >= 5 && rawRoundSec <= 600 ? rawRoundSec : undefined

  // Parse incoming invite URL parameters immediately
  const pInit = sdk.initialParams
  if (pInit.mode && ['tdm', 'ctf', 'koth', 'dom'].includes(pInit.mode)) {
    selectedMode = pInit.mode as GameMode
  }
  if (pInit.level && pInit.level in ARENA_MAPS) {
    selectedMap = pInit.level as MapId
  }
  if (pInit.room) {
    const code = pInit.room.replace(/^room-/i, '').toUpperCase().slice(0, 8)
    if (/^[A-Z0-9]{4,8}$/.test(code)) {
      activeRoom = `room-${code}`
      isPrivateRoom = true
      $<HTMLInputElement>('join-code-input').value = code
      $<HTMLDetailsElement>('private-drawer').open = true
    }
  }

  // Show fullscreen gesture banner if popped out with #fs=1
  if (sdk.wantsAutoFullscreen) {
    $('fs-gesture-banner').hidden = false
    const activateFs = () => {
      $('fs-gesture-banner').hidden = true
      audio.unlock()
      sdk.requestFullscreen('inline')
    }
    $('fs-gesture-banner').addEventListener('click', activateFs, { once: true })
  }

  // Match / Session State
  let inMatch = false
  let paused = false
  let freeLook = false
  let pointerLockUnavailable = false
  let localPlayerId = 'local-player'

  // Live simulation: either local Engine + BotDirector (title screen & solo/campaign) OR Realtime Relay
  let soloEngine: MatchEngine | null = null
  let soloBots: BotDirector | null = null
  let storyDirector: StoryDirector | null = null
  let relay: NeonRelay | null = null
  let lastStoryStageCount = -1
  let lastCommsId = ''
  let suppressTimeout: ReturnType<typeof setTimeout> | null = null
  let relayFlushTimer: ReturnType<typeof setInterval> | null = null
  let heartbeatTimer: ReturnType<typeof setInterval> | null = null
  let postMatchTimer: ReturnType<typeof setInterval> | null = null

  // Input state
  const keys = new Set<string>()
  let yaw = Math.PI
  let pitch = 0
  let debugFreezeBots = false
  let stance: Stance = 'stand'
  let fireDown = false
  let adsDown = false
  let jumpPressed = false
  let reloadPressed = false
  let useQPressed = false
  let useEPressed = false
  let slidePressed = false
  let loadoutSlot: 0 | 1 | 2 | 3 = 0
  let prevLocalPos: Vec3 | null = null
  let tabDown = false
  let chatFocused = false
  let matchCompletedHandled = false

  // Mobile touch state
  const isTouch = 'ontouchstart' in window || (navigator.maxTouchPoints ?? 0) > 0
  let touchMoveX = 0
  let touchMoveY = 0
  let touchStickId: number | null = null
  let touchLookId: number | null = null
  let touchLookLastX = 0
  let touchLookLastY = 0
  let touchFireHeld = false

  // Chat & FX UI state
  const chatHistory: ChatMessage[] = []
  const seenChatIds = new Set<string>()
  // Who is in the match (people by id, bots by count): the online count and roster refresh when it changes.
  let lastRosterKey = ''
  let toastTimeout: ReturnType<typeof setTimeout> | null = null
  let bannerTimeout: ReturnType<typeof setTimeout> | null = null
  let hitTimeout: ReturnType<typeof setTimeout> | null = null
  let damageTimeout: ReturnType<typeof setTimeout> | null = null
  let damageDirTimeout: ReturnType<typeof setTimeout> | null = null
  let deltaTimeout: ReturnType<typeof setTimeout> | null = null
  let deltaLockUntil = 0
  let lastLowHpPulseAt = 0
  let lastHudHp = 150
  let lastHudSync = 0
  let frameCounter = 0
  let fpsTimer = 0
  let currentFps = 60

  // End-of-round map/mode voting state
  // In a shared room the host publishes the ballot and the decision; votes are people only.
  let voteOptions: NextRoundVoteOption[] = []
  let hostBallot: Array<{ mapId: MapId; mode: GameMode }> | null = null
  const roundVotes = new Map<string, string>() // voter -> option key
  let hostWaitTimer: ReturnType<typeof setTimeout> | null = null
  const voteKey = (o: { mapId: MapId; mode: GameMode }) => `${o.mapId}:${o.mode}`

  function toast(msg: string): void {
    $('toast').textContent = msg
    $('toast').hidden = false
    if (toastTimeout) clearTimeout(toastTimeout)
    toastTimeout = setTimeout(() => {
      $('toast').hidden = true
    }, 3400)
  }

  // ==================== PROGRESS SAVING ====================
  // Every change marks the profile and saves it (debounced); a run's end saves at once.
  let saveTimer: ReturnType<typeof setTimeout> | null = null

  function saveProgress(): void {
    profile.savedAt = Date.now()
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = setTimeout(() => {
      saveTimer = null
      void sdk.saveProfile(profile)
    }, 900)
  }

  function saveProgressNow(keepalive = false): void {
    if (saveTimer) {
      clearTimeout(saveTimer)
      saveTimer = null
    }
    profile.savedAt = Date.now()
    void sdk.saveProfile(profile, { keepalive })
  }

  function flushPendingSave(): void {
    if (!saveTimer) return
    clearTimeout(saveTimer)
    saveTimer = null
    void sdk.saveProfile(profile, { keepalive: true })
  }
  window.addEventListener('pagehide', flushPendingSave)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushPendingSave()
  })

  function showBanner(msg: string): void {
    $('event-banner').textContent = msg
    $('event-banner').classList.add('show')
    if (bannerTimeout) clearTimeout(bannerTimeout)
    bannerTimeout = setTimeout(() => $('event-banner').classList.remove('show'), 2600)
  }

  function showHealthDelta(text: string, cls: 'dmg' | 'break' | 'heal' | 'regen', durationMs = 1250): void {
    const el = $('health-delta')
    el.textContent = text
    el.className = `health-delta ${cls}`
    if (cls !== 'regen') deltaLockUntil = performance.now() + durationMs
    if (deltaTimeout) clearTimeout(deltaTimeout)
    deltaTimeout = setTimeout(() => {
      if (performance.now() >= deltaLockUntil) {
        el.textContent = ''
        el.className = 'health-delta'
      }
    }, durationMs)
  }

  function spawnDamageNumber(pos: Vec3, text: string, cls: '' | 'armor' | 'head' | 'kill' = ''): void {
    const proj = scene.projectWorldPoint(pos)
    if (!proj.visible) return
    const layer = $('damage-numbers')
    const el = document.createElement('div')
    el.className = `dmg-pop ${cls}`.trim()
    el.textContent = text
    el.style.left = `${(proj.x + (Math.random() - 0.5) * 20).toFixed(0)}px`
    el.style.top = `${(proj.y - 10).toFixed(0)}px`
    layer.appendChild(el)
    setTimeout(() => el.remove(), 780)
  }

  function showDirectionalHit(fromPos: Vec3, me: PlayerState): void {
    const dx = fromPos[0] - me.x
    const dz = fromPos[2] - me.z
    const fwdX = -Math.sin(me.yaw)
    const fwdZ = -Math.cos(me.yaw)
    const rightX = Math.cos(me.yaw)
    const rightZ = -Math.sin(me.yaw)
    const dotFwd = dx * fwdX + dz * fwdZ
    const dotRight = dx * rightX + dz * rightZ
    const deg = (Math.atan2(dotRight, dotFwd) * 180) / Math.PI
    const el = $('damage-dir')
    el.style.transform = `rotate(${deg.toFixed(1)}deg)`
    el.classList.add('show')
    if (damageDirTimeout) clearTimeout(damageDirTimeout)
    damageDirTimeout = setTimeout(() => el.classList.remove('show'), 750)
  }

  function appendChat(msg: ChatMessage): void {
    if (seenChatIds.has(msg.id)) return
    seenChatIds.add(msg.id)
    if (seenChatIds.size > 120) {
      const first = seenChatIds.values().next().value
      if (first) seenChatIds.delete(first)
    }
    chatHistory.push(msg)
    if (chatHistory.length > 24) chatHistory.shift()
    const el = $('chat-log')
    const teamClass = msg.team === 'cyan' ? 'kf-cyan' : msg.team === 'magenta' ? 'kf-magenta' : ''
    const row = document.createElement('div')
    row.className = 'chat-line'
    row.innerHTML = `<span class="${teamClass}">${esc(msg.senderName)}:</span> ${esc(msg.text)}`
    el.appendChild(row)
    while (el.children.length > 18) el.removeChild(el.firstChild!)
    el.scrollTop = el.scrollHeight
  }

  let cachedSoloSnap: { engine: MatchEngine; tick: number; snap: MatchSnapshot } | null = null
  function getActiveSnapshot(): MatchSnapshot | null {
    // Seamless fallback to soloEngine until Realtime delivers its first live snapshot (zero black screen!)
    const rSnap = relay?.getSnapshot() ?? null
    if (rSnap) return rSnap
    if (!soloEngine) return null
    if (!cachedSoloSnap || cachedSoloSnap.engine !== soloEngine || cachedSoloSnap.tick !== soloEngine.tick) {
      cachedSoloSnap = { engine: soloEngine, tick: soloEngine.tick, snap: soloEngine.snapshot() }
    }
    return cachedSoloSnap.snap
  }

  function getLocalPlayer(snap: MatchSnapshot): PlayerState | null {
    return snap.players.find((p) => p.id === localPlayerId) ?? null
  }

  function renderMedalStars(earned: number, total = 3): string {
    let out = ''
    for (let i = 0; i < total; i++) {
      const cls = i < earned ? '' : ' medal-off'
      out += `<svg class="lucide${cls}" viewBox="0 0 24 24" width="13" height="13" fill="currentColor" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`
    }
    return out
  }

  function setLobbyTab(tab: 'mp' | 'campaign'): void {
    lobbyTab = tab
    const isCampaign = tab === 'campaign'
    $('tab-mode-mp').classList.toggle('pill-active', !isCampaign)
    $('tab-mode-mp').setAttribute('aria-selected', String(!isCampaign))
    $('tab-mode-campaign').classList.toggle('pill-active', isCampaign)
    $('tab-mode-campaign').setAttribute('aria-selected', String(isCampaign))
    $('lobby-mp-pane').hidden = isCampaign
    $('lobby-story-pane').hidden = !isCampaign
    refreshLobbyUI()
    selectBoard(defaultBoardFor(isCampaign ? 'missions' : 'modes'))
    if (!inMatch) {
      const previewMap = isCampaign ? getStoryMission(selectedMissionId).mapId : selectedMap
      if (soloEngine?.map.id !== previewMap) {
        startSpectatorPreview(previewMap, isCampaign ? 'tdm' : selectedMode)
      }
    }
  }

  function setSelectedDifficulty(diff: CampaignDifficulty): void {
    selectedDifficulty = diff
    profile.preferredDifficulty = diff
    saveProgress()
    refreshLobbyUI()
    if (!$('campaign-modal').hidden) {
      renderCampaignModal()
    }
  }

  function refreshLobbyUI(): void {
    $<HTMLInputElement>('callsign-input').value = profile.displayName
    const lvl = levelProgressForXp(profile.xp)
    $('lobby-level-rank').textContent = `Lv ${lvl.level} ${profile.rank}`
    const mapDef = ARENA_MAPS[selectedMap]
    $('lobby-active-round').textContent = `${mapDef.name} ${MODE_SHORT_LABELS[selectedMode]}`
    $('room-status-hint').textContent = isPrivateRoom
      ? `Private room ${activeRoom.replace(/^room-/i, '').toUpperCase()}`
      : 'Public lobby'

    // Campaign Lobby Spotlight Sync
    const cleared = countClearedStoryMissions(profile)
    $('tab-campaign-count').textContent = `${cleared}/${STORY_MISSIONS.length}`
    $('lobby-story-cleared').textContent = `${cleared} / ${STORY_MISSIONS.length}`
    const mission = getStoryMission(selectedMissionId)
    const rec = profile.storyProgress?.[mission.id]
    const mMapDef = ARENA_MAPS[mission.mapId]
    $('story-spot-chapter').textContent = mission.chapter
    $('story-spot-map').textContent = mMapDef.name
    $('story-spot-title').textContent = `0${mission.number} · ${mission.title}`
    $('story-spot-desc').textContent = mission.briefing
    $('story-spot-reward').textContent = rec?.cleared
      ? `Cleared (${CAMPAIGN_DIFFICULTIES[rec.bestDifficulty].label}) · ${fmtClock(rec.bestTimeSec)}`
      : `Reward: ${mission.rewardLabel}`
    $('story-spot-medals').innerHTML = rec?.cleared ? renderMedalStars(rec.medals) : ''

    const diffCfg = CAMPAIGN_DIFFICULTIES[selectedDifficulty]
    $('lobby-diff-hint').textContent = diffCfg.tagline
    $('lobby-difficulty-track')
      .querySelectorAll<HTMLButtonElement>('button[data-diff]')
      .forEach((b) => b.classList.toggle('pill-active', b.dataset.diff === selectedDifficulty))

    const previewDef = lobbyTab === 'campaign' ? mMapDef : mapDef
    $('spec-map-title').textContent = lobbyTab === 'campaign' ? `0${mission.number} · ${mission.title}` : previewDef.name
    $('spec-map-desc').textContent = lobbyTab === 'campaign' ? `${mMapDef.name} — ${mission.enemyIntel}` : previewDef.subtitle
  }

  function renderCampaignModal(): void {
    const listEl = $('cm-mission-list')
    const prog = profile.storyProgress ?? {}
    listEl.innerHTML = STORY_MISSIONS.map((m) => {
      const rec = prog[m.id]
      const active = m.id === selectedMissionId
      const diffBadge = rec?.cleared
        ? `<span class="story-diff-pill ${rec.bestDifficulty}">${esc(CAMPAIGN_DIFFICULTIES[rec.bestDifficulty].label)}</span>`
        : `<span class="story-row-num mono">${m.stages.length} stages</span>`
      return `<button class="story-mission-row ${active ? 'active' : ''}" data-mission-id="${m.id}">
        <div class="story-row-top">
          <span class="story-row-num mono">MISSION 0${m.number}</span>
          ${diffBadge}
        </div>
        <div class="story-row-title">${esc(m.title)}</div>
        <div class="story-row-sub">
          <span>${esc(ARENA_MAPS[m.mapId].name)}</span>
          <span class="story-medals">${rec?.cleared ? renderMedalStars(rec.medals) : ''}</span>
        </div>
      </button>`
    }).join('')

    listEl.querySelectorAll<HTMLButtonElement>('button[data-mission-id]').forEach((btn) => {
      btn.onclick = () => {
        audio.playUiClick()
        selectedMissionId = btn.dataset.missionId!
        renderCampaignModal()
        refreshLobbyUI()
        if (boardGroupOf(boardId) === 'missions') selectBoard(defaultBoardFor('missions'))
        if (!inMatch) {
          const m = getStoryMission(selectedMissionId)
          if (soloEngine?.map.id !== m.mapId) {
            startSpectatorPreview(m.mapId, 'tdm')
          }
        }
      }
    })

    const m = getStoryMission(selectedMissionId)
    const rec = prog[m.id]
    $('cm-brief-chapter').textContent = m.chapter
    $('cm-brief-map').textContent = ARENA_MAPS[m.mapId].name
    $('cm-brief-par').textContent = `Par ${fmtClock(m.parTimeSec)}`
    $('cm-brief-title').textContent = `0${m.number} · ${m.title}`
    $('cm-brief-desc').textContent = m.briefing
    $('cm-brief-intel').textContent = m.enemyIntel
    $('cm-brief-reward').textContent = m.rewardLabel
    $('cm-brief-record').textContent = rec?.cleared
      ? `${CAMPAIGN_DIFFICULTIES[rec.bestDifficulty].label} · ${fmtClock(rec.bestTimeSec)} · ${rec.bestScore} pts`
      : 'Not yet cleared'
    $('cm-brief-stars').textContent = `★★★ ${fmtClock(m.parTimeSec)}, ≤1 tag-out · ★★ ${fmtClock(Math.round(m.parTimeSec * 1.25))} or ≤2 · ★ clear`
    $('cm-brief-stages').innerHTML = m.stages
      .map((s, idx) => `<span class="story-stage-chip">${idx + 1}. ${esc(s.label)}</span>`)
      .join('')

    const diffCfg = CAMPAIGN_DIFFICULTIES[selectedDifficulty]
    $('cm-diff-hint').textContent = diffCfg.tagline
    $('cm-difficulty-track')
      .querySelectorAll<HTMLButtonElement>('button[data-diff]')
      .forEach((b) => b.classList.toggle('pill-active', b.dataset.diff === selectedDifficulty))
  }

  // ==================== HOME LEADERBOARDS ====================
  const boardCache = new Map<string, { at: number; view: LeaderboardView }>()
  let boardId: string = MODE_BOARD[selectedMode]
  let boardRequest = 0
  let boardFailed = false

  function boardGroupOf(id: string): BoardGroup {
    return BOARD_BY_ID.get(id)?.group ?? 'modes'
  }

  function renderBoardTabs(): void {
    const group = boardGroupOf(boardId)
    const groups = $('board-groups')
    groups.innerHTML = BOARD_GROUPS.map(
      (g) =>
        `<button role="tab" data-board-group="${g.id}" aria-selected="${g.id === group}" class="${g.id === group ? 'pill-active' : ''}">${esc(g.label)}</button>`,
    ).join('')
    groups.querySelectorAll<HTMLButtonElement>('button[data-board-group]').forEach((b) => {
      b.onclick = () => {
        audio.playUiClick()
        const g = b.dataset.boardGroup as BoardGroup
        if (g === boardGroupOf(boardId)) return
        selectBoard(defaultBoardFor(g))
      }
    })
    const inGroup = BOARDS.filter((b) => b.group === group)
    const chips = $('board-chips')
    chips.hidden = inGroup.length <= 1
    chips.innerHTML = inGroup
      .map(
        (b) =>
          `<button role="tab" data-board-id="${b.id}" aria-selected="${b.id === boardId}" class="board-chip ${b.id === boardId ? 'active' : ''}" title="${esc(b.label)}">${esc(b.short)}</button>`,
      )
      .join('')
    chips.querySelectorAll<HTMLButtonElement>('button[data-board-id]').forEach((b) => {
      b.onclick = () => {
        audio.playUiClick()
        selectBoard(b.dataset.boardId!)
      }
    })
  }

  /** The board a group opens on: the mode, map or mission the lobby has selected. */
  function defaultBoardFor(group: BoardGroup): string {
    if (group === 'modes') return MODE_BOARD[selectedMode]
    if (group === 'maps') return MAP_BOARD[selectedMap]
    if (group === 'missions') return missionBoardId(getStoryMission(selectedMissionId).number)
    return CAREER_BOARD
  }

  function selectBoard(id: string): void {
    if (!BOARD_BY_ID.has(id)) return
    const changed = id !== boardId
    boardId = id
    renderBoardTabs()
    renderBoard()
    if (changed || !boardCache.has(id)) void refreshHomeBoard()
  }

  function renderBoard(): void {
    const def = BOARD_BY_ID.get(boardId)!
    $('board-label').textContent = def.label
    $('board-metric').textContent = def.scoreLabel
    const rows = $('board-rows')
    const meEl = $('board-me')
    const cached = boardCache.get(boardId)
    if (!cached) {
      rows.innerHTML = `<li class="board-empty">${boardFailed ? 'Leaderboard unavailable right now.' : 'Loading scores'}</li>`
      $('board-total').textContent = ''
      meEl.hidden = true
      return
    }
    const v = cached.view
    $('board-total').textContent = v.total === 0 ? '' : v.total === 1 ? '1 player' : `${v.total.toLocaleString()} players`
    if (v.entries.length === 0) {
      const hint =
        def.group === 'missions'
          ? 'Clear this mission to set the first one.'
          : def.group === 'career'
            ? 'Finish a round or mission to get on the board.'
            : 'Finish a round here to set the first one.'
      rows.innerHTML = `<li class="board-empty"><strong>No scores yet.</strong> ${hint}</li>`
    } else {
      rows.innerHTML = v.entries
        .map(
          (e) => `<li class="board-row${e.you ? ' you' : ''}${e.rank <= 3 ? ` top${e.rank}` : ''}">
            <span class="board-rank mono">${e.rank}</span>
            <span class="board-name">${esc(e.name)}${e.you ? ' <em>You</em>' : ''}</span>
            <span class="board-detail mono">${esc(formatBoardDetail(def, e.detail))}</span>
            <span class="board-score mono">${e.score.toLocaleString()}</span>
          </li>`,
        )
        .join('')
    }
    meEl.hidden = false
    meEl.innerHTML = v.me
      ? `<span>Your best</span><strong class="mono">#${v.me.rank} · ${v.me.score.toLocaleString()}</strong>`
      : `<span>Your best</span><strong>${def.group === 'missions' ? 'Not cleared yet' : 'No score yet'}</strong>`
  }

  async function refreshHomeBoard(force = false): Promise<void> {
    const id = boardId
    const cached = boardCache.get(id)
    if (!force && cached && Date.now() - cached.at < 20_000) {
      renderBoard()
      return
    }
    const req = ++boardRequest
    const view = await sdk.fetchLeaderboard(id)
    if (view) boardCache.set(id, { at: Date.now(), view })
    boardFailed = !view
    if (req === boardRequest && id === boardId) renderBoard()
  }

  function lobbyVisible(): boolean {
    return !$('lobby').hidden
  }

  /** Posts a finished run; a new best gets a toast and the home board refreshes. */
  function submitRun(run: RunSubmission): void {
    if (run.kind === 'match') {
      const group = boardGroupOf(boardId)
      boardId = group === 'maps' ? MAP_BOARD[run.mapId] : group === 'career' ? CAREER_BOARD : MODE_BOARD[run.mode]
    } else if (run.kind === 'mission') {
      const m = BOARD_MISSIONS.find((x) => x.id === run.missionId)
      if (m) boardId = missionBoardId(m.number)
    }
    void sdk.submitRun(run, profile.displayName).then((results: RunResult[] | null) => {
      if (!results) return
      for (const r of results) boardCache.delete(r.board)
      const best = results.find((r) => r.improved)
      if (best) {
        const def = BOARD_BY_ID.get(best.board)
        toast(`New best on ${def?.label ?? 'the board'}: ${best.best.toLocaleString()}, rank #${best.rank}`)
      }
      if (lobbyVisible()) {
        renderBoardTabs()
        void refreshHomeBoard(true)
      }
    })
  }

  function submitCareer(): void {
    sdk.reportBridgeScore({ board: CAREER_BOARD, score: profile.xp, metricLabel: 'XP' })
    void sdk.submitRun({ kind: 'career', xp: profile.xp, wins: profile.wins }, profile.displayName).then((r) => {
      if (r) boardCache.delete(CAREER_BOARD)
    })
  }

  setInterval(() => {
    if (lobbyVisible() && document.visibilityState === 'visible') void refreshHomeBoard(true)
  }, 45_000)

  function openCampaignModal(): void {
    audio.playUiClick()
    renderCampaignModal()
    $('campaign-modal').hidden = false
  }

  function refreshRosterDrawer(): void {
    const snap = getActiveSnapshot()
    const modeLabel = snap ? `${ARENA_MAPS[snap.mapId].name} (${snap.mode.toUpperCase()})` : 'Cyber Maze (TDM)'
    const roster = buildOnlineRoster(snap?.players ?? [], modeLabel)
    // Online is people only (at least you); bots are listed, marked AI.
    const people = String(Math.max(1, roster.filter((m) => m.isHuman).length))
    $('online-count-lobby').textContent = people
    $('online-count-hud').textContent = people
    $('roster-list').innerHTML = roster
      .map(
        (m) => `<div class="roster-row ${m.inRoom ? 'in-room' : ''}">
          <div>
            <div class="roster-name">${esc(m.name)} ${m.id === localPlayerId ? '<span style="color:var(--brand);font-size:11px;margin-left:4px;">You</span>' : ''}</div>
            <div class="roster-meta">${esc(m.rank)} — ${esc(m.modeLabel)}</div>
          </div>
          <span class="roster-ping">${m.isHuman ? `${m.pingMs}ms` : 'AI'}</span>
        </div>`,
      )
      .join('')
  }

  /** Launches the live 5v5 AI firefight behind the title screen! */
  function startSpectatorPreview(mapId: ArenaId, mode: GameMode): void {
    teardownActiveSession()
    soloEngine = new MatchEngine({ mapId, mode, scoreLimit: 999, timeLimitSec: 999, seed: Date.now() & 0xffffff })
    fillMatchWithBots(soloEngine, { targetPerTeam: 5 })
    soloBots = new BotDirector(soloEngine, { skillScale: 1.0 })
    scene.loadMap(mapId)
    refreshRosterDrawer()
  }

  function teardownActiveSession(): void {
    if (relayFlushTimer) {
      clearInterval(relayFlushTimer)
      relayFlushTimer = null
    }
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer)
      heartbeatTimer = null
    }
    if (postMatchTimer) {
      clearInterval(postMatchTimer)
      postMatchTimer = null
    }
    if (hostWaitTimer) {
      clearTimeout(hostWaitTimer)
      hostWaitTimer = null
    }
    if (relay) {
      relay.close()
      relay = null
    }
    if (soloEngine) {
      soloEngine.free()
      soloEngine = null
    }
    soloBots = null
    storyDirector = null
    cachedSoloSnap = null
  }

  function currentInviteParams() {
    const mode = selectedMode
    return {
      room: activeRoom.replace(/^room-/, ''),
      mode,
      level: selectedMap,
    }
  }

  function requestPointerCapture(): void {
    if (isTouch || pointerLockUnavailable) {
      freeLook = true
      return
    }
    try {
      const p = canvas.requestPointerLock?.() as unknown as Promise<void> | undefined
      if (p && typeof p.catch === 'function') {
        p.catch(() => {
          pointerLockUnavailable = true
          freeLook = true
          $('btn-resume-free').hidden = false
        })
      }
    } catch {
      pointerLockUnavailable = true
      freeLook = true
      $('btn-resume-free').hidden = false
    }
  }

  /** Starts a live first-person match immediately (<1s to interactive). */
  function startMatch(opts?: { room?: string; tryRealtime?: boolean }): void {
    audio.unlock()
    const typedName = $<HTMLInputElement>('callsign-input').value.trim()
    if (typedName && !sdk.player.authenticated && typedName !== profile.displayName) {
      profile.displayName = typedName.slice(0, 20)
      sdk.setDisplayName(profile.displayName)
      $('bridge-status-text').textContent = `Guest ${profile.displayName}`
      saveProgress()
    }

    const mapId: MapId = selectedMap
    const mode: GameMode = selectedMode
    const roomName = opts?.room ?? activeRoom
    activeRoom = roomName

    teardownActiveSession()
    modeler.reset()
    matchCompletedHandled = false
    roundVotes.clear()
    hostBallot = null
    voteOptions = []
    inMatch = true
    paused = false
    freeLook = false
    chatHistory.length = 0
    seenChatIds.clear()
    lastRosterKey = ''
    $('chat-log').innerHTML = ''
    $('killfeed').innerHTML = ''
    $('lobby').hidden = true
    $('pause-modal').hidden = true
    $('postmatch-modal').hidden = true
    $('campaign-modal').hidden = true
    $('campaign-debrief-modal').hidden = true
    $('scoreboard-modal').hidden = true
    $('roster-drawer').hidden = true
    $('hud').hidden = false
    $('hud').classList.remove('in-story')
    $('hud-mp-top').hidden = false
    $('story-hud-wrap').hidden = true
    $('story-comms').hidden = true
    $('story-checkpoint-pill').hidden = true
    $('touch-controls').hidden = !isTouch
    $('pause-room-label').textContent = roomName.toUpperCase()
    $('btn-copy-invite-pause').hidden = false
    canvas.classList.add('playing')

    sdk.syncParams(currentInviteParams())
    sdk.trackEvent('level_start', { mapId, mode, trialId: 0, room: roomName })

    localPlayerId = sdk.player.userId || 'local-player'

    // Create local instant-play engine first so gameplay starts in <100ms with zero network stall!
    soloEngine = new MatchEngine({
      mapId,
      mode,
      timeLimitSec: overrideRoundSec,
      seed: Date.now() & 0xffffff,
    })
    const localP = soloEngine.addPlayer({
      id: localPlayerId,
      name: profile.displayName,
      team: 'cyan',
      isBot: false,
      rank: profile.rank,
      pingMs: 12,
      loadoutWeapons: profile.equippedLoadout,
      abilityQ: profile.equippedAbilityQ,
      abilityE: profile.equippedAbilityE,
      vestColorHex: profile.equippedVestColor,
      blasterSkin: profile.equippedSkin,
    })
    fillMatchWithBots(soloEngine, { targetPerTeam: 5 })
    soloBots = new BotDirector(soloEngine, { skillScale: 1.0 })
    yaw = localP.yaw
    pitch = 0
    stance = 'stand'
    loadoutSlot = 0
    prevLocalPos = [localP.x, localP.y, localP.z]
    scene.loadMap(mapId)

    const displayRoomLabel = roomName.replace(/^room-/i, '').toUpperCase()
    appendChat({
      id: `sys-start-${Date.now()}`,
      at: Date.now(),
      senderId: 'sys',
      senderName: 'ARENA',
      team: 'all',
      text: `Joined ${ARENA_MAPS[mapId].name} (${MODE_SHORT_LABELS[mode]}) in ${isPrivateRoom ? `private room ${displayRoomLabel}` : 'live lobby'}`,
      isSystem: true,
    })

    // Upgrade seamlessly to Freebuff Sites Realtime multiplayer
    if ((opts?.tryRealtime ?? true) && sdk.player.token) {
      attachRealtimeMultiplayer(roomName, mapId, mode)
    }

    refreshRosterDrawer()
    requestPointerCapture()
  }

  /** Launches a Story Campaign mission with Fireteam Cobalt, VEGA comms, checkpoints & Boss encounters! */
  function startStoryMission(missionId: string, difficulty: CampaignDifficulty): void {
    audio.unlock()
    const typedName = $<HTMLInputElement>('callsign-input').value.trim()
    if (typedName && !sdk.player.authenticated && typedName !== profile.displayName) {
      profile.displayName = typedName.slice(0, 20)
      sdk.setDisplayName(profile.displayName)
      $('bridge-status-text').textContent = `Guest ${profile.displayName}`
      saveProgress()
    }

    const mission = getStoryMission(missionId)
    const diffCfg = CAMPAIGN_DIFFICULTIES[difficulty]
    selectedMissionId = mission.id
    selectedDifficulty = difficulty

    teardownActiveSession()
    modeler.reset()
    matchCompletedHandled = false
    inMatch = true
    paused = false
    freeLook = false
    lastStoryStageCount = -1
    lastCommsId = ''
    chatHistory.length = 0
    seenChatIds.clear()
    lastRosterKey = ''
    $('chat-log').innerHTML = ''
    $('killfeed').innerHTML = ''
    $('lobby').hidden = true
    $('pause-modal').hidden = true
    $('postmatch-modal').hidden = true
    $('campaign-modal').hidden = true
    $('campaign-debrief-modal').hidden = true
    $('scoreboard-modal').hidden = true
    $('roster-drawer').hidden = true
    $('hud').hidden = false
    $('hud').classList.add('in-story')
    $('hud-mp-top').hidden = true
    $('story-hud-wrap').hidden = false
    $('story-boss-card').hidden = true
    $('story-comms').hidden = true
    $('story-checkpoint-pill').hidden = true
    $('touch-controls').hidden = !isTouch
    $('pause-room-label').textContent = `M0${mission.number} · ${diffCfg.label.toUpperCase()}`
    $('btn-copy-invite-pause').hidden = true
    canvas.classList.add('playing')

    sdk.trackEvent('level_start', { mapId: mission.mapId, mode: 'campaign', missionId: mission.id, difficulty })

    localPlayerId = sdk.player.userId || 'local-player'

    soloEngine = new MatchEngine({
      mapId: mission.mapId,
      mode: 'tdm',
      storyMode: true,
      botDamageScale: diffCfg.botDamageScale,
      seed: Date.now() & 0xffffff,
    })
    const localP = soloEngine.addPlayer({
      id: localPlayerId,
      name: profile.displayName,
      team: 'cyan',
      isBot: false,
      rank: profile.rank,
      pingMs: 8,
      loadoutWeapons: profile.equippedLoadout,
      abilityQ: profile.equippedAbilityQ,
      abilityE: profile.equippedAbilityE,
      vestColorHex: profile.equippedVestColor,
      blasterSkin: profile.equippedSkin,
    })
    soloBots = new BotDirector(soloEngine, { skillScale: diffCfg.botSkillScale })
    storyDirector = new StoryDirector(soloEngine, soloBots, mission, difficulty, localPlayerId)

    yaw = localP.yaw
    pitch = 0
    stance = 'stand'
    loadoutSlot = 0
    prevLocalPos = [localP.x, localP.y, localP.z]
    scene.loadMap(mission.mapId)

    appendChat({
      id: `sys-story-${Date.now()}`,
      at: Date.now(),
      senderId: 'sys',
      senderName: 'VEGA',
      team: 'cyan',
      text: `Mission 0${mission.number}: ${mission.title} (${diffCfg.label}) — follow the diamond nav beacon!`,
      isSystem: true,
    })

    // Play initial comms chirp cleanly
    for (const cue of storyDirector.drainAudioCues()) {
      if (cue === 'comms') audio.playCommsChime()
    }

    refreshRosterDrawer()
    requestPointerCapture()
  }

  function attachRealtimeMultiplayer(roomName: string, mapId: MapId, mode: GameMode): void {
    try {
      const rt = connectRealtime({
        room: roomName,
        getHeaders: () => sdk.getAuthHeaders(),
        onMessage: (raw) => {
          relay?.receive(raw as RelayTransportMessage)
        },
        onStatus: (status) => {
          if (status === 'connected') {
            $('room-status-hint').textContent = isPrivateRoom
              ? `Connected to ${roomName.replace(/^room-/i, '').toUpperCase()}`
              : 'Connected to live lobby'
          } else if (status === 'unauthorized') {
            relay?.close()
            relay = null
          }
        },
      })

      const r = new NeonRelay(
        {
          room: roomName,
          mapId,
          mode,
          timeLimitSec: overrideRoundSec,
          localPlayerId,
          localName: profile.displayName,
          localLoadout: profile.equippedLoadout,
        },
        rt,
      )
      r.onEvents((evs) => handleMatchEvents(evs))
      r.onChat((msg) => appendChat(msg))
      r.onRoundEvent((ev) => handleRoundEvent(ev))
      r.onHostChange((isHost, migrations) => {
        if (migrations > 0) {
          showBanner(isHost ? 'Host migrated — you are now lobby host' : 'Host migration complete')
        }
      })

      relay = r
      relayFlushTimer = setInterval(() => relay?.flushNetwork(), FLUSH_MS)
      heartbeatTimer = setInterval(() => {
        const snap = getActiveSnapshot()
        if (!snap) return
        const humans = snap.players.filter((p) => !p.isBot).length
        const bots = snap.players.filter((p) => p.isBot).length
        void sdk.sendRoomHeartbeat(roomName, mode, mapId, humans, bots)
      }, 15_000)
    } catch {
      // Realtime unavailable locally (e.g. pure Vite preview) — soloEngine continues smoothly
    }
  }

  function pauseMatch(): void {
    if (!inMatch || paused || matchCompletedHandled) return
    paused = true
    keys.clear()
    fireDown = adsDown = false
    $('pause-modal').hidden = false
    $('scoreboard-modal').hidden = true
    canvas.classList.remove('playing')
    if (document.pointerLockElement) document.exitPointerLock()
  }

  function resumeMatch(withLock = true): void {
    if (!inMatch) return
    paused = false
    $('pause-modal').hidden = true
    $('generic-modal').hidden = true
    canvas.classList.add('playing')
    if (withLock) requestPointerCapture()
    else freeLook = true
  }

  function returnToLobby(): void {
    inMatch = false
    paused = false
    freeLook = false
    keys.clear()
    fireDown = adsDown = false
    if (document.pointerLockElement) document.exitPointerLock()
    canvas.classList.remove('playing')
    $('hud').hidden = true
    $('hud').classList.remove('in-story')
    $('pause-modal').hidden = true
    $('postmatch-modal').hidden = true
    $('campaign-modal').hidden = true
    $('campaign-debrief-modal').hidden = true
    $('scoreboard-modal').hidden = true
    $('generic-modal').hidden = true
    $('lobby').hidden = false
    refreshLobbyUI()
    renderBoardTabs()
    renderBoard()
    void refreshHomeBoard(true)
    const previewMap = lobbyTab === 'campaign' ? getStoryMission(selectedMissionId).mapId : selectedMap
    startSpectatorPreview(previewMap, lobbyTab === 'campaign' ? 'tdm' : selectedMode)
  }

  /** A Heavy's near miss: orange edge flash (the engine stalls your regen for the same miss). */
  function flashSuppression(beam: Extract<MatchEvent, { type: 'beam' }>['beam']): void {
    const snap = getActiveSnapshot()
    const me = snap ? getLocalPlayer(snap) : null
    if (!snap || !me || me.vestState !== 'active') return
    const shooter = snap.players.find((p) => p.id === beam.shooterId)
    if (!shooter || !shooter.isBot || shooter.archetype !== 'anchor' || shooter.team === me.team) return
    const cy = me.y + 1.0
    for (const seg of beam.segments) {
      const ax = seg.to[0] - seg.from[0]
      const ay = seg.to[1] - seg.from[1]
      const az = seg.to[2] - seg.from[2]
      const len2 = ax * ax + ay * ay + az * az
      if (len2 < 1e-6) continue
      const t = Math.max(0, Math.min(1, ((me.x - seg.from[0]) * ax + (cy - seg.from[1]) * ay + (me.z - seg.from[2]) * az) / len2))
      const d = Math.hypot(seg.from[0] + ax * t - me.x, seg.from[1] + ay * t - cy, seg.from[2] + az * t - me.z)
      if (d < 1.6) {
        const el = $('suppress-vignette')
        el.classList.add('on')
        if (suppressTimeout) clearTimeout(suppressTimeout)
        suppressTimeout = setTimeout(() => el.classList.remove('on'), 140)
        return
      }
    }
  }

  function handleMatchEvents(evs: MatchEvent[]): void {
    scene.consumeEvents(evs, inMatch ? localPlayerId : null)
    for (const ev of evs) {
      if (ev.type === 'beam') {
        if (inMatch && ev.beam.shooterId === localPlayerId) {
          audio.playShot(ev.beam.weapon, ev.beam.isBankshot)
        } else if (inMatch && ev.beam.hitKind !== 'player') {
          flashSuppression(ev.beam)
        }
      } else if (ev.type === 'hit') {
        if (inMatch && ev.shooterId === localPlayerId) {
          audio.playHit(ev.bankshot, ev.headshot, ev.armorHit)
          const hm = $('hitmarker')
          hm.className = ev.bankshot ? 'hit bank' : ev.armorHit ? 'hit armor' : 'hit'
          if (hitTimeout) clearTimeout(hitTimeout)
          hitTimeout = setTimeout(() => {
            hm.className = ''
          }, 160)
          const popText = ev.armorBroken
            ? `-${ev.damage} BREAK!`
            : ev.headshot
              ? `-${ev.damage} CRIT!`
              : `-${ev.damage}`
          const popCls = ev.headshot || ev.bankshot ? 'head' : ev.armorHit ? 'armor' : ''
          spawnDamageNumber(ev.pos, popText, popCls)
          const snap = getActiveSnapshot()
          const lp = snap ? getLocalPlayer(snap) : null
          if (lp) {
            modeler.recordHitDistance(Math.hypot(ev.pos[0] - lp.x, ev.pos[1] - lp.y, ev.pos[2] - lp.z))
          }
        } else if (inMatch && ev.victimId === localPlayerId) {
          const armorOnly = ev.armorHit && ev.remainingArmor > 0 && !ev.armorBroken
          if (ev.armorBroken) {
            audio.playArmorBreak()
            showHealthDelta('Armor broken', 'break', 1500)
          } else {
            audio.playDamageTaken(armorOnly)
            showHealthDelta(`-${ev.damage} ${armorOnly ? 'armor' : 'HP'}`, 'dmg', 1000)
          }
          const dv = $('damage-vignette')
          dv.className = armorOnly ? 'armor-hit show' : 'show'
          if (damageTimeout) clearTimeout(damageTimeout)
          damageTimeout = setTimeout(() => dv.classList.remove('show'), armorOnly ? 260 : 420)
          const snap = getActiveSnapshot()
          const lp = snap ? getLocalPlayer(snap) : null
          if (lp) showDirectionalHit(ev.fromPos, lp)
        }
      } else if (ev.type === 'pickup') {
        if (inMatch && ev.playerId === localPlayerId) {
          audio.playPickup()
          showBanner(`Picked up ${ev.label}`)
          if (ev.kind === 'weapon') loadoutSlot = 3
        }
      } else if (ev.type === 'heal') {
        if (inMatch && ev.playerId === localPlayerId) {
          audio.playAbility('heal')
          showHealthDelta(`+${ev.hpGain} HP`, 'heal', 1400)
          showBanner(`Med-Stim restored +${ev.hpGain} HP`)
        }
      } else if (ev.type === 'tag') {
        if (inMatch && ev.item.taggerId === localPlayerId) {
          audio.playTagConfirm(ev.item.isBankshot)
          const hm = $('hitmarker')
          hm.className = 'hit kill'
          if (hitTimeout) clearTimeout(hitTimeout)
          hitTimeout = setTimeout(() => {
            hm.className = ''
          }, 260)
          spawnDamageNumber(ev.pos, 'Eliminated', 'kill')
          if (ev.item.isBankshot) showBanner('Mirror bankshot bonus')
          else if (ev.item.streakLabel) showBanner(ev.item.streakLabel)
        } else if (inMatch && ev.item.victimId === localPlayerId) {
          audio.playVestDisabled()
        }
        renderKillFeedItem(ev.item)
      } else if (ev.type === 'jumppad') {
        if (inMatch && ev.playerId === localPlayerId) {
          audio.playJumpPad()
          modeler.recordJumpPad()
        }
      } else if (ev.type === 'dash' && inMatch && ev.playerId === localPlayerId) {
        audio.playAbility('dash')
      } else if (ev.type === 'radar' && inMatch && ev.pulse.ownerId === localPlayerId) {
        audio.playAbility('radar')
        showBanner('Pulse radar active')
      } else if (ev.type === 'barrier' && inMatch && ev.barrier.ownerId === localPlayerId) {
        audio.playAbility('barrier')
      } else if (ev.type === 'objective') {
        if (inMatch) {
          audio.playObjective(true)
          showBanner(ev.text)
        }
      } else if (ev.type === 'chat') {
        if (inMatch) appendChat(ev.msg)
      }
    }
  }

  function renderKillFeedItem(item: MatchSnapshot['killFeed'][number]): void {
    const kf = $('killfeed')
    const row = document.createElement('div')
    row.className = 'kf-row'
    const tagCol = item.taggerTeam === 'cyan' ? 'kf-cyan' : 'kf-magenta'
    const vicCol = item.victimTeam === 'cyan' ? 'kf-cyan' : 'kf-magenta'
    const tagBadge = item.isBankshot
      ? '<span class="kf-bank">Bankshot</span>'
      : `<span style="color:var(--muted);">${WEAPONS[item.weapon].name}</span>`
    row.innerHTML = `<span class="${tagCol}">${esc(item.taggerName)}</span> ${tagBadge} <span style="color:var(--faint);">→</span> <span class="${vicCol}">${esc(item.victimName)}</span>`
    kf.prepend(row)
    while (kf.children.length > 5) kf.removeChild(kf.lastChild!)
  }

  function voteCount(opt: NextRoundVoteOption): number {
    const key = voteKey(opt)
    let n = 0
    for (const v of roundVotes.values()) if (v === key) n++
    return n
  }

  /** Most votes wins; a tie (or no votes) goes to the earlier card, so every player agrees. */
  function winningVoteOption(): NextRoundVoteOption | null {
    let best: NextRoundVoteOption | null = null
    let bestCount = -1
    for (const opt of voteOptions) {
      const n = voteCount(opt)
      if (n > bestCount) {
        best = opt
        bestCount = n
      }
    }
    return best
  }

  function renderVoteCards(): void {
    const grid = $('pm-vote-grid')
    const winner = winningVoteOption()
    const mine = roundVotes.get('self') ?? null
    grid.innerHTML = voteOptions
      .map((opt, idx) => {
        const count = voteCount(opt)
        const isVoted = mine === voteKey(opt)
        const isLeading = winner?.id === opt.id && count > 0
        return `<button class="vote-card ${isVoted ? 'voted' : ''}" data-vote-idx="${idx}">
          <div class="vote-card-top">
            <span class="vote-card-map">${esc(opt.mapName)}</span>
            <span class="fb-badge">${esc(opt.modeShort)}</span>
          </div>
          <div class="vote-card-mode">${esc(opt.modeLabel)}</div>
          <div class="vote-card-foot">
            <span>${isVoted ? 'Your vote' : isLeading ? 'Leading' : 'Vote'}</span>
            <span class="vote-count-pill">${count} ${count === 1 ? 'vote' : 'votes'}</span>
          </div>
        </button>`
      })
      .join('')
    grid.querySelectorAll<HTMLButtonElement>('button[data-vote-idx]').forEach((btn) => {
      btn.onclick = () => {
        const idx = Number(btn.dataset.voteIdx)
        const opt = voteOptions[idx]
        if (!opt || hostWaitTimer) return
        audio.playUiClick()
        roundVotes.set('self', voteKey(opt))
        relay?.sendVote(opt.mapId, opt.mode)
        $('pm-vote-status').textContent = `Voted for ${opt.mapName} (${opt.modeShort})`
        renderVoteCards()
      }
    })
  }

  function setBallot(snap: MatchSnapshot): void {
    const local = buildNextRoundVoteOptions(isMultiplayerMap(snap.mapId) ? snap.mapId : selectedMap, snap.mode, roundNumber)
    voteOptions = hostBallot
      ? hostBallot.map((c, idx) => ({
          id: `vote-${idx}-${c.mapId}-${c.mode}`,
          mapId: c.mapId,
          mapName: ARENA_MAPS[c.mapId].name,
          mode: c.mode,
          modeLabel: MODE_LABELS[c.mode],
          modeShort: MODE_SHORT_LABELS[c.mode],
        }))
      : local
  }

  /** Room messages about the next round (ballot and decision come from the host). */
  function handleRoundEvent(ev: RoundEvent): void {
    if (ev.type === 'vote') {
      roundVotes.set(`peer:${ev.voterId}`, voteKey(ev))
      if (!$('postmatch-modal').hidden) renderVoteCards()
    } else if (ev.type === 'ballot') {
      hostBallot = ev.options
      const snap = getActiveSnapshot()
      if (snap && matchCompletedHandled && !$('postmatch-modal').hidden) {
        setBallot(snap)
        renderVoteCards()
      }
    } else if (ev.type === 'next') {
      if (!inMatch || storyDirector) return
      selectedMap = ev.mapId
      selectedMode = ev.mode
      startNextRound()
    }
  }

  function startNextRound(): void {
    if (postMatchTimer) {
      clearInterval(postMatchTimer)
      postMatchTimer = null
    }
    if (hostWaitTimer) {
      clearTimeout(hostWaitTimer)
      hostWaitTimer = null
    }
    roundNumber++
    startMatch({ room: activeRoom, tryRealtime: true })
  }

  /** Host or solo: pick the winner, tell the room, and start it. */
  function launchNextVotedRound(): void {
    const winOpt = winningVoteOption()
    if (winOpt) {
      selectedMap = winOpt.mapId
      selectedMode = winOpt.mode
      if (relay?.getIsHost()) relay.sendNextRound(winOpt.mapId, winOpt.mode)
    }
    startNextRound()
  }

  /** A joiner waits for the host's pick; if the host is gone, it goes on with the leading card. */
  function finishVoteCountdown(): void {
    if (postMatchTimer) {
      clearInterval(postMatchTimer)
      postMatchTimer = null
    }
    if (relay?.isJoiner()) {
      if (hostWaitTimer) return
      $('pm-vote-status').textContent = 'Waiting for the host to start the next round'
      hostWaitTimer = setTimeout(() => {
        hostWaitTimer = null
        const winOpt = winningVoteOption()
        if (winOpt) {
          selectedMap = winOpt.mapId
          selectedMode = winOpt.mode
        }
        startNextRound()
      }, 4000)
      return
    }
    launchNextVotedRound()
  }

  function handleStoryMissionFinished(snap: MatchSnapshot): void {
    if (!storyDirector || !snap.story) return
    const st = snap.story
    const mission = storyDirector.mission
    const difficulty = storyDirector.difficulty
    const won = st.outcome === 'victory'
    audio.playObjective(won)

    const me = getLocalPlayer(snap)
    const kills = me?.stats.tags ?? 0
    const deaths = me?.stats.tagged ?? 0
    const bankshots = me?.stats.bankshots ?? 0

    const res = applyStoryMissionOutcome(profile, {
      mission,
      difficulty,
      won,
      kills,
      deaths,
      bankshots,
      elapsedSec: st.elapsedSec,
    })
    saveProgressNow()
    if (won) {
      submitRun({
        kind: 'mission',
        missionId: mission.id,
        difficulty,
        kills,
        bankshots,
        deaths,
        elapsedSec: Math.round(st.elapsedSec),
      })
    }
    submitCareer()
    sdk.trackEvent(won ? 'level_complete' : 'level_fail', {
      missionId: mission.id,
      difficulty,
      won,
      kills,
      deaths,
      elapsedSec: Math.round(st.elapsedSec),
      medals: res.medals,
    })
    void sdk.flushTelemetry()

    $('cd-eyebrow').textContent = won
      ? `Mission complete · ${mission.chapter}`
      : `Mission failed · ${st.failReason ?? 'Fireteam overwhelmed'}`
    $('cd-title').textContent = `0${mission.number} · ${mission.title}`
    $('cd-diff-badge').textContent = CAMPAIGN_DIFFICULTIES[difficulty].label
    $('cd-medals').innerHTML = won ? renderMedalStars(res.medals) : renderMedalStars(0)

    $('cd-time-val').textContent = fmtClock(st.elapsedSec)
    $('cd-time-par').textContent = `Par ${fmtClock(mission.parTimeSec)}`
    $('cd-kills-val').textContent = String(kills)
    $('cd-bank-sub').textContent = `${bankshots} bankshots`
    $('cd-deaths-val').textContent = String(deaths)
    $('cd-lives-sub').textContent =
      st.maxLives !== null ? `${st.livesRemaining ?? 0} / ${st.maxLives} lives left` : 'Unlimited checkpoints'
    $('cd-score-val').textContent = String(res.score)
    $('cd-xp-sub').textContent = `+${res.xpGained} XP`

    if (won) {
      $('cd-epi-speaker').textContent = mission.epilogueComms.speaker
      $('cd-epi-role').textContent = mission.epilogueComms.role
      $('cd-epi-text').textContent = mission.epilogueComms.text
    } else {
      $('cd-epi-speaker').textContent = 'VEGA'
      $('cd-epi-role').textContent = 'Tactical AI'
      $('cd-epi-text').textContent =
        'Fireteam Cobalt took heavy fire, pilot. Regroup, check your loadout in the Armory, and push again.'
    }

    const lvl = levelProgressForXp(profile.xp)
    $('cd-level-title').textContent = `Level ${lvl.level}`
    $('cd-xp-delta').textContent = `+${res.xpGained} XP`
    $('cd-level-bar').style.width = `${lvl.pct}%`
    $('cd-level-sub').textContent = `${lvl.currentInLevel} / ${lvl.neededForNext} XP to level ${lvl.level + 1}`

    const rnk = rankProgressForXp(profile.xp)
    const cleared = countClearedStoryMissions(profile)
    $('cd-rank-title').textContent = rnk.nextRank ? `${rnk.rank} → ${rnk.nextRank}` : rnk.rank
    $('cd-campaign-pct').textContent = `${cleared} / ${STORY_MISSIONS.length} cleared`
    $('cd-rank-bar').style.width = `${rnk.pct}%`
    $('cd-rank-sub').textContent = rnk.nextRank ? `${rnk.remaining} XP to ${rnk.nextRank}` : 'Top rank reached'

    if (res.newUnlocks.length > 0) {
      $('cd-unlocks-line').textContent = res.newUnlocks.map((u) => `Unlocked ${u}`).join(' — ')
      $('cd-unlocks-line').hidden = false
    } else {
      $('cd-unlocks-line').hidden = true
    }

    const nextM = getNextStoryMission(mission.id)
    if (won && nextM) {
      selectedMissionId = nextM.id
      $('btn-cd-next-label').textContent = `Next: 0${nextM.number} ${nextM.title}`
    } else if (won) {
      $('btn-cd-next-label').textContent = 'Replay campaign'
    } else {
      $('btn-cd-next-label').textContent = 'Retry mission'
    }

    $('campaign-debrief-modal').hidden = false
  }

  function handleMatchFinished(snap: MatchSnapshot): void {
    if (matchCompletedHandled) return
    matchCompletedHandled = true
    paused = true
    keys.clear()
    fireDown = adsDown = false
    if (document.pointerLockElement) document.exitPointerLock()
    canvas.classList.remove('playing')

    if (storyDirector && snap.story) {
      handleStoryMissionFinished(snap)
      return
    }

    const me = getLocalPlayer(snap)
    const won = me ? snap.winner === me.team : snap.winner === 'cyan'
    audio.playObjective(won)

    const tags = me?.stats.tags ?? 0
    const tagged = me?.stats.tagged ?? 0
    const bankshots = me?.stats.bankshots ?? 0
    const obj = Math.round(me?.stats.objectiveScore ?? 0)
    const myPoints = me ? computeRoundPoints(me) : 0

    const reward = applyMatchOutcome(profile, {
      won,
      tags,
      tagged,
      bankshots,
      objectiveScore: obj,
      trialId: null,
    })
    saveProgressNow()
    if (me) {
      submitRun({
        kind: 'match',
        mode: snap.mode,
        mapId: isMultiplayerMap(snap.mapId) ? snap.mapId : selectedMap,
        tags,
        assists: me.stats.assists,
        bankshots,
        objective: obj,
        durationSec: Math.round(snap.timeSec),
        won,
      })
    }
    submitCareer()
    if (me) {
      sdk.trackHumanStyle(modeler.summarize(me), snap.mode, snap.mapId)
    }
    sdk.trackEvent('match_end', {
      mapId: snap.mapId,
      mode: snap.mode,
      won,
      tags,
      bankshots,
      fps: currentFps,
    })
    void sdk.flushTelemetry()

    // Populate End-of-Round Header & Top Performer Highlights
    $('pm-result-eyebrow').textContent = `Round complete — ${ARENA_MAPS[snap.mapId].name} (${MODE_SHORT_LABELS[snap.mode]})`
    $('pm-title').textContent = snap.winner === 'draw' ? 'Draw round' : won ? 'Victory' : 'Defeat'
    $('pm-score-pill').textContent = `${snap.scoreCyan} - ${snap.scoreMagenta}`

    const ranked = [...snap.players]
      .map((p) => ({ player: p, points: computeRoundPoints(p) }))
      .sort((a, b) => b.points - a.points || b.player.stats.tags - a.player.stats.tags)

    const topKills = [...snap.players].sort((a, b) => b.stats.tags - a.stats.tags)[0]
    const topDeaths = [...snap.players].sort((a, b) => b.stats.tagged - a.stats.tagged)[0]
    const topPoints = ranked[0]

    $('pm-top-kills-val').textContent = String(topKills?.stats.tags ?? 0)
    $('pm-top-kills-name').textContent = topKills?.name ?? '-'
    $('pm-top-deaths-val').textContent = String(topDeaths?.stats.tagged ?? 0)
    $('pm-top-deaths-name').textContent = topDeaths?.name ?? '-'
    $('pm-top-pts-val').textContent = String(topPoints?.points ?? 0)
    $('pm-top-pts-name').textContent = topPoints?.player.name ?? '-'
    $('pm-my-pts').textContent = String(myPoints)
    $('pm-my-kd').textContent = `${tags} kills  ${tagged} deaths`

    // Full Round Leaderboard Table
    $('pm-leaderboard-rows').innerHTML = ranked
      .map(({ player: p, points }, idx) => {
        const kd = (p.stats.tags / Math.max(1, p.stats.tagged)).toFixed(2)
        const teamCls = p.team === 'cyan' ? 'cyan-txt' : 'crimson-txt'
        const teamName = p.team === 'cyan' ? 'Cyan' : 'Crimson'
        return `<tr class="${p.id === localPlayerId ? 'me' : ''}">
          <td class="mono">${idx + 1}</td>
          <td>${esc(p.name)}${p.id === localPlayerId ? ' <span class="positive-txt">(You)</span>' : ''}</td>
          <td class="${teamCls}">${teamName}</td>
          <td class="mono">${p.stats.tags}</td>
          <td class="mono">${p.stats.tagged}</td>
          <td class="mono">${kd}</td>
          <td class="mono"><strong>${points}</strong></td>
        </tr>`
      })
      .join('')

    // Level & Rank Progression Bars
    const lvl = levelProgressForXp(profile.xp)
    $('pm-level-title').textContent = `Level ${lvl.level}`
    $('pm-xp-delta').textContent = `+${reward.xpGained} XP`
    $('pm-level-bar').style.width = `${lvl.pct}%`
    $('pm-level-sub').textContent = `${lvl.currentInLevel} / ${lvl.neededForNext} XP to level ${lvl.level + 1}`

    const rnk = rankProgressForXp(profile.xp)
    $('pm-rank-title').textContent = rnk.nextRank ? `${rnk.rank} → ${rnk.nextRank}` : rnk.rank
    $('pm-elo-delta').textContent = `${profile.elo} Elo (${reward.eloDelta >= 0 ? '+' : ''}${reward.eloDelta})`
    $('pm-rank-bar').style.width = `${rnk.pct}%`
    $('pm-rank-sub').textContent = rnk.nextRank ? `${rnk.remaining} XP to ${rnk.nextRank}` : 'Top rank reached'

    if (reward.newUnlocks.length > 0) {
      $('pm-unlocks-line').textContent = reward.newUnlocks.map((u) => `Unlocked ${u}`).join(' — ')
      $('pm-unlocks-line').hidden = false
    } else {
      $('pm-unlocks-line').hidden = true
    }

    // Next-round ballot: the host's when in a shared room, published so everyone votes on the same cards.
    setBallot(snap)
    if (relay?.getIsHost()) relay.sendBallot(voteOptions)
    const joiner = Boolean(relay?.isJoiner())
    $('pm-vote-status').textContent = joiner ? 'Vote; the host starts the next round' : 'Click a map to cast your vote'
    $('pm-next-label').textContent = joiner ? 'Host starts next round' : 'Next round'
    $<HTMLButtonElement>('btn-next-match').disabled = joiner
    renderVoteCards()

    $('postmatch-modal').hidden = false

    // 12-second intermission, then the leading card (decided by the host in a shared room).
    let cd = 12
    $('pm-countdown').textContent = String(cd)
    if (postMatchTimer) clearInterval(postMatchTimer)
    postMatchTimer = setInterval(() => {
      if ($('postmatch-modal').hidden) return
      cd--
      $('pm-countdown').textContent = String(Math.max(0, cd))
      if (cd <= 0) finishVoteCountdown()
    }, 1000)
  }

  function updateHud(snap: MatchSnapshot, me: PlayerState | null): void {
    // A friend who joins takes a bot's seat, so the player count stays the same: key on who the people are.
    let rosterKey = String(snap.players.length)
    for (const p of snap.players) if (!p.isBot) rosterKey += `|${p.id}`
    if (rosterKey !== lastRosterKey) {
      lastRosterKey = rosterKey
      refreshRosterDrawer()
    }

    const st = snap.story
    // A joiner plays the host's round: keep the selection and the shared URL on it.
    if (!st && relay?.isJoiner() && relay.getSnapshot() && isMultiplayerMap(snap.mapId) && (snap.mapId !== selectedMap || snap.mode !== selectedMode)) {
      selectedMap = snap.mapId
      selectedMode = snap.mode
      sdk.syncParams(currentInviteParams())
      appendChat({
        id: `sys-follow-${Date.now()}`,
        at: Date.now(),
        senderId: 'sys',
        senderName: 'ARENA',
        team: 'all',
        text: `Host is running ${ARENA_MAPS[snap.mapId].name} (${MODE_SHORT_LABELS[snap.mode]})`,
        isSystem: true,
      })
    }
    if (st) {
      $('hud-mp-top').hidden = true
      $('story-hud-wrap').hidden = false
      $('story-hud-badge').textContent = `M0${st.missionNumber} · ${CAMPAIGN_DIFFICULTIES[st.difficulty].label}`
      $('story-hud-clock').textContent = fmtClock(st.elapsedSec)
      $('story-hud-fireteam').textContent = `Fireteam ${st.alliesAlive}/${st.alliesTotal}`
      const livesEl = $('story-hud-lives')
      if (st.maxLives !== null) {
        livesEl.hidden = false
        livesEl.textContent = `Lives ${st.livesRemaining ?? 0}/${st.maxLives}`
      } else {
        livesEl.hidden = true
      }

      const pipsEl = $('story-stage-pips')
      if (lastStoryStageCount !== st.totalStages) {
        lastStoryStageCount = st.totalStages
        pipsEl.innerHTML = Array.from({ length: st.totalStages }, () => '<span class="story-pip"></span>').join('')
      }
      for (let i = 0; i < pipsEl.children.length; i++) {
        const pip = pipsEl.children[i]
        pip.className = i < st.stageIndex ? 'story-pip done' : i === st.stageIndex ? 'story-pip active' : 'story-pip'
      }

      $('story-obj-title').textContent = st.stageLabel
      $('story-obj-detail').textContent = st.stageDetail
      $('story-obj-metric').textContent = st.wave && st.wave.index > 0 ? `${st.progressText} · wave ${st.wave.index}/${st.wave.total}` : st.progressText
      const integ = $('story-integrity')
      if (st.integrity) {
        integ.hidden = false
        const pct = Math.max(0, Math.min(100, (st.integrity.value / Math.max(1, st.integrity.max)) * 100))
        $('story-integrity-label').textContent = st.integrity.label
        $('story-integrity-num').textContent = String(Math.round(pct))
        $('story-integrity-fill').style.width = `${pct.toFixed(1)}%`
        integ.classList.toggle('low', pct < 35)
      } else {
        integ.hidden = true
      }
      const bar = $('story-obj-bar')
      bar.style.width = `${Math.max(4, Math.min(100, Math.round(st.progress * 100)))}%`
      bar.className = `story-prog-fill ${st.waypointColor === 'gold' ? 'gold' : st.waypointColor === 'crimson' ? 'crimson' : ''}`.trim()

      // Boss Health & Regenerating Shield Bar
      const bossCard = $('story-boss-card')
      if (st.boss) {
        bossCard.hidden = false
        $('story-boss-name').textContent = st.boss.name
        $('story-boss-title').textContent = st.boss.title
        const phasePill = $('story-boss-phase')
        phasePill.hidden = st.boss.phase < 2 && !st.boss.guarded
        phasePill.textContent = st.boss.guarded ? 'Shielded' : `Phase ${st.boss.phase === 3 ? 'III' : 'II'}`
        $('story-boss-nums').textContent =
          st.boss.maxShield > 0 ? `SHD ${st.boss.shield} · HP ${st.boss.hp}` : `HP ${st.boss.hp}`
        $('story-boss-shield-fill').style.width = `${Math.max(0, Math.min(100, (st.boss.shield / Math.max(1, st.boss.maxShield)) * 100)).toFixed(1)}%`
        $('story-boss-hp-fill').style.width = `${Math.max(0, Math.min(100, (st.boss.hp / Math.max(1, st.boss.maxHp)) * 100)).toFixed(1)}%`
      } else {
        bossCard.hidden = true
      }

      // VEGA / Fireteam / Boss Radio Comms Banner
      const commsEl = $('story-comms')
      if (st.comms) {
        commsEl.hidden = false
        if (st.comms.id !== lastCommsId) {
          lastCommsId = st.comms.id
          commsEl.className = `story-comms tone-${st.comms.tone}`
          $('story-comms-speaker').textContent = st.comms.speaker
          $('story-comms-role').textContent = st.comms.role
          $('story-comms-text').textContent = st.comms.text
        }
      } else {
        commsEl.hidden = true
      }

      $('story-checkpoint-pill').hidden = st.checkpointFlashSec <= 0
    } else {
      $('hud-mp-top').hidden = false
      $('story-hud-wrap').hidden = true
      $('story-comms').hidden = true
      $('story-checkpoint-pill').hidden = true
      $('score-cyan').textContent = String(snap.scoreCyan)
      $('score-magenta').textContent = String(snap.scoreMagenta)
      $('hud-clock').textContent = fmtClock(snap.timeRemaining)

      if (snap.mode === 'tdm') {
        $('hud-objective').textContent = `First to ${snap.scoreLimit}`
      } else if (snap.mode === 'ctf') {
        $('hud-objective').textContent = `Flags ${snap.flags.cyan.status} / ${snap.flags.magenta.status}`
      } else if (snap.mode === 'koth') {
        $('hud-objective').textContent = `${snap.koth.label} (${Math.ceil(snap.koth.timeRemaining)}s)`
      } else {
        const zStr = snap.domZones.map((z) => `${z.id}:${z.owner ? z.owner[0].toUpperCase() : '-'}`).join(' ')
        $('hud-objective').textContent = `Zones ${zStr}`
      }
    }

    if (!me) return
    const active = me.vestState === 'active'
    const hpVal = Math.max(0, Math.round(me.vestEnergy))
    const maxHp = Math.max(1, Math.round(me.maxVestEnergy))
    const hpPct = Math.max(0, Math.min(100, Math.round((me.vestEnergy / maxHp) * 100)))

    $('vest-pct').innerHTML = active ? `${hpVal} <small>/ ${maxHp}</small>` : 'Eliminated'
    const hpBar = $('vest-bar')
    hpBar.style.width = `${active ? hpPct : 0}%`
    $('health-trail').style.width = `${active ? hpPct : 0}%`
    hpBar.className = hpPct < 35 ? 'crit' : hpPct < 60 ? 'warn' : ''
    $('vitals-panel').classList.toggle('danger', active && hpPct < 42)

    if (active && hpVal > lastHudHp && hpVal < maxHp && performance.now() > deltaLockUntil) {
      showHealthDelta('Regenerating', 'regen', 450)
    }
    lastHudHp = hpVal

    // Persistent pulsing low-health warning vignette, alert banner & rhythmic pulse SFX!
    const lowVig = $('low-hp-vignette')
    const lowAlert = $('low-hp-alert')
    if (active && hpPct < 45) {
      const severity = Math.min(1, (45 - hpPct) / 40)
      lowVig.style.opacity = (0.28 + severity * 0.68).toFixed(2)
      lowVig.classList.add('critical')
      lowAlert.hidden = false
      const nowMs = performance.now()
      if (nowMs - lastLowHpPulseAt > 1150) {
        lastLowHpPulseAt = nowMs
        audio.playLowHealthPulse()
      }
    } else {
      lowVig.style.opacity = '0'
      lowVig.classList.remove('critical')
      lowAlert.hidden = true
    }

    // Spawn protection shield badge
    const spPill = $('spawn-shield-pill')
    if (active && me.invulnTimer > 0.35) {
      spPill.hidden = false
      $('spawn-shield-text').textContent = `Spawn shield ${me.invulnTimer.toFixed(1)}s`
    } else {
      spPill.hidden = true
    }

    const stanceEl = $('hud-stance')
    const stanceMode = me.stance === 'prone' ? 'prone' : me.stance === 'crouch' ? 'crouch' : me.sprinting ? 'sprint' : 'stand'
    stanceEl.textContent =
      stanceMode === 'prone'
        ? 'Prone'
        : stanceMode === 'crouch'
          ? 'Crouching'
          : stanceMode === 'sprint'
            ? 'Sprinting'
            : 'Standing'
    stanceEl.className = `stance-pill ${stanceMode}`

    // Unmistakable Eliminated Overlay with killer class/weapon & live countdown progress!
    $('disabled-banner').hidden = active
    if (!active) {
      const killer = me.lastKilledByName ?? 'Rival'
      const role = me.lastKilledByRole ? ` (${me.lastKilledByRole.toLowerCase()})` : ''
      const wName = me.lastKilledByWeapon ? ` with ${WEAPONS[me.lastKilledByWeapon].name}` : ''
      $('eliminated-by').textContent = `Tagged by ${killer}${role}${wName}`
      $('disabled-timer-text').textContent = `Respawning in ${Math.max(0.1, me.disabledTimer).toFixed(1)}s`
      $('elim-progress-bar').style.width = `${Math.max(0, Math.min(100, (me.disabledTimer / VEST_DISABLED_SEC) * 100)).toFixed(1)}%`
    }

    // Crystal-Clear Sniper Scope vs Holographic Reflex ADS Optic vs High-Contrast Crosshair!
    const wdef = WEAPONS[me.weapon]
    const scoped = me.ads && wdef.hasScope && active
    const reflexAds = me.ads && !wdef.hasScope && active
    $('sniper-scope').hidden = !scoped
    $('holo-sight').hidden = !reflexAds
    if (scoped) {
      $('scope-label').textContent = `${wdef.name} ${wdef.id === 'rail-lance' ? '3.6x' : '2.2x'}`
    }
    if (reflexAds) {
      $('holo-label').textContent = `${wdef.name} reflex`
    }
    const ch = $('crosshair')
    ch.hidden = scoped || reflexAds || !active
    ch.className = me.stance === 'prone' ? 'prone' : me.stance === 'crouch' ? 'crouch' : ''

    $('hud-weapon-name').textContent = wdef.name
    $('hud-reload-hint').textContent = me.reloadTimer > 0 ? 'Reloading' : me.overdriveTimer > 0 ? 'Overdrive' : ''
    $('hud-ammo').innerHTML = `${me.ammo} <small>/ ${wdef.magSize}</small>`

    const dots = $('hud-loadout-dots').children
    for (let i = 0; i < 3; i++) {
      dots[i]?.classList.toggle('active', me.loadoutSlot === i)
      if (dots[i]) dots[i].textContent = `${i + 1} ${WEAPONS[me.loadoutWeapons[i]].name.split(' ')[0]}`
    }
    if (loadoutSlot === 3) loadoutSlot = 0

    // Abilities
    $('ab-q-name').textContent = ABILITIES[me.abilityQ].name
    $('ab-q-cd').textContent = me.cooldownQ > 0 ? `${me.cooldownQ.toFixed(1)}s` : 'Ready'
    $('ab-q-card').classList.toggle('cooling', me.cooldownQ > 0)

    $('ab-e-name').textContent = ABILITIES[me.abilityE].name
    $('ab-e-cd').textContent = me.cooldownE > 0 ? `${me.cooldownE.toFixed(1)}s` : 'Ready'
    $('ab-e-card').classList.toggle('cooling', me.cooldownE > 0)
    if (isTouch) {
      // Phones hide the ability cards: the touch buttons carry the equipped ability and its cooldown.
      for (const [id, ab, cd] of [
        ['touch-q', me.abilityQ, me.cooldownQ],
        ['touch-e', me.abilityE, me.cooldownE],
      ] as const) {
        const label = cd > 0 ? `${Math.ceil(cd)}s` : TOUCH_ABILITY_LABEL[ab]
        const btn = $(id)
        if (btn.textContent !== label) btn.textContent = label
        btn.classList.toggle('cooling', cd > 0)
      }
    }

    // Tab scoreboard
    if (tabDown && !paused) {
      $('scoreboard-modal').hidden = false
      $('sb-mode-label').textContent = `${snap.mode.toUpperCase()} room ${activeRoom.toUpperCase()}`
      $('sb-map-title').textContent = ARENA_MAPS[snap.mapId].name
      $('sb-cyan').textContent = String(snap.scoreCyan)
      $('sb-magenta').textContent = String(snap.scoreMagenta)
      const renderRows = (team: 'cyan' | 'magenta') =>
        snap.players
          .filter((p) => p.team === team)
          .sort((a, b) => b.stats.tags - a.stats.tags)
          .map(
            (p) =>
              `<tr class="${p.id === localPlayerId ? 'me' : ''}"><td>${esc(p.name)}</td><td>${p.stats.tags}</td><td>${p.stats.tagged}</td><td>${p.stats.bankshots}</td><td>${Math.round(p.stats.objectiveScore)}</td></tr>`,
          )
          .join('')
      $('sb-cyan-rows').innerHTML = renderRows('cyan')
      $('sb-magenta-rows').innerHTML = renderRows('magenta')
    } else if (!paused) {
      $('scoreboard-modal').hidden = true
    }
  }

  // ==================== MODALS: ARMORY, LEADERBOARD, SETTINGS ====================
  function openArmory(): void {
    $('gm-title').textContent = 'Armory'
    const body = $('gm-body')
    const render = () => {
      body.innerHTML = `
        <div class="section-label">Blasters (${profile.unlockedWeapons.length} of ${WEAPON_LIST.length} unlocked, ${profile.xp} XP)</div>
        <div class="armory-grid">
          ${WEAPON_LIST.map((w) => {
            const unlocked = profile.unlockedWeapons.includes(w.id)
            const slotIdx = profile.equippedLoadout.indexOf(w.id)
            return `<div class="weapon-card ${unlocked ? '' : 'locked'}">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                <h4>${esc(w.name)}</h4>
                <span style="font-size:11px;font-weight:500;color:${unlocked ? 'var(--brand)' : 'var(--faint)'};">${unlocked ? (slotIdx >= 0 ? `Slot ${slotIdx + 1}` : 'Unlocked') : esc(w.unlockHint)}</span>
              </div>
              <p>${esc(w.tagline)}</p>
              <div class="seg-track" style="margin-top:4px;">
                ${[0, 1, 2]
                  .map(
                    (s) =>
                      `<button data-equip-w="${w.id}" data-slot="${s}" ${unlocked ? '' : 'disabled'} class="${profile.equippedLoadout[s] === w.id ? 'pill-active' : ''}" style="height:26px;font-size:11px;">Slot ${s + 1}</button>`,
                  )
                  .join('')}
              </div>
            </div>`
          }).join('')}
        </div>
        <div class="section-label" style="margin-top:6px;">Primary ability (Q)</div>
        <div class="seg-track">
          ${ABILITY_LIST.map(
            (ab) => `<button data-ab-q="${ab.id}" class="${profile.equippedAbilityQ === ab.id ? 'pill-active' : ''}">${esc(ab.name)}</button>`,
          ).join('')}
        </div>
        <div class="section-label" style="margin-top:6px;">Tactical ability (E)</div>
        <div class="seg-track">
          ${ABILITY_LIST.map(
            (ab) => `<button data-ab-e="${ab.id}" class="${profile.equippedAbilityE === ab.id ? 'pill-active' : ''}">${esc(ab.name)}</button>`,
          ).join('')}
        </div>
        <div class="section-label" style="margin-top:6px;">Finish and vest color</div>
        <div class="pill-grid">
          ${BLASTER_SKINS.map((sk) => {
            const owned = profile.unlockedSkins.includes(sk.id)
            return `<button data-skin="${sk.id}" ${owned ? '' : 'disabled'} class="${profile.equippedSkin === sk.id ? 'pill-active' : ''}">${esc(sk.name)}${owned ? '' : ` (${sk.unlockHint})`}</button>`
          }).join('')}
          ${VEST_COLORS.map(
            (v) =>
              `<button data-vest="${v.hex}" class="${profile.equippedVestColor === v.hex ? 'pill-active' : ''}">${esc(v.name)}</button>`,
          ).join('')}
        </div>
      `
      body.querySelectorAll<HTMLButtonElement>('button[data-equip-w]').forEach((b) => {
        b.onclick = () => {
          const w = b.dataset.equipW as WeaponId
          const slot = Number(b.dataset.slot) as 0 | 1 | 2
          profile.equippedLoadout[slot] = w
          saveProgress()
          render()
        }
      })
      body.querySelectorAll<HTMLButtonElement>('button[data-ab-q]').forEach((b) => {
        b.onclick = () => {
          profile.equippedAbilityQ = b.dataset.abQ as AbilityId
          saveProgress()
          render()
        }
      })
      body.querySelectorAll<HTMLButtonElement>('button[data-ab-e]').forEach((b) => {
        b.onclick = () => {
          profile.equippedAbilityE = b.dataset.abE as AbilityId
          saveProgress()
          render()
        }
      })
      body.querySelectorAll<HTMLButtonElement>('button[data-skin]').forEach((b) => {
        b.onclick = () => {
          profile.equippedSkin = b.dataset.skin!
          saveProgress()
          render()
        }
      })
      body.querySelectorAll<HTMLButtonElement>('button[data-vest]').forEach((b) => {
        b.onclick = () => {
          profile.equippedVestColor = Number(b.dataset.vest)
          saveProgress()
          render()
        }
      })
    }
    render()
    $('generic-modal').hidden = false
  }

  function openSettings(): void {
    $('gm-title').textContent = 'Settings'
    const body = $('gm-body')
    body.innerHTML = `
      <div style="display:flex;flex-direction:column;gap:14px;">
        <label style="display:flex;justify-content:space-between;align-items:center;font-size:13px;">
          <span>Mouse sensitivity (<strong id="set-sens-v" class="mono">${profile.settings.sensitivity.toFixed(2)}</strong>)</span>
          <input id="set-sens" type="range" min="0.3" max="2.4" step="0.05" value="${profile.settings.sensitivity}" />
        </label>
        <label style="display:flex;justify-content:space-between;align-items:center;font-size:13px;">
          <span>Field of view (<strong id="set-fov-v" class="mono">${profile.settings.fov}°</strong>)</span>
          <input id="set-fov" type="range" min="70" max="102" step="1" value="${profile.settings.fov}" />
        </label>
        <label style="display:flex;justify-content:space-between;align-items:center;font-size:13px;">
          <span>Audio volume (<strong id="set-vol-v" class="mono">${Math.round(profile.settings.volume * 100)}%</strong>)</span>
          <input id="set-vol" type="range" min="0" max="1" step="0.05" value="${profile.settings.volume}" />
        </label>
        <div style="display:flex;justify-content:space-between;align-items:center;font-size:13px;">
          <span>Arena music</span>
          <button id="set-music" class="btn ${profile.settings.music ? 'btn-primary' : ''}">${profile.settings.music ? 'On' : 'Off'}</button>
        </div>
        <div class="control-group">
          <div class="section-label">Graphics quality</div>
          <div class="seg-track" id="set-quality">
            <button data-q="high" class="${profile.settings.quality === 'high' ? 'pill-active' : ''}">High</button>
            <button data-q="balanced" class="${profile.settings.quality === 'balanced' ? 'pill-active' : ''}">Balanced</button>
            <button data-q="performance" class="${profile.settings.quality === 'performance' ? 'pill-active' : ''}">Performance</button>
          </div>
        </div>
      </div>
    `
    $<HTMLInputElement>('set-sens').oninput = (e) => {
      profile.settings.sensitivity = Number((e.target as HTMLInputElement).value)
      $('set-sens-v').textContent = profile.settings.sensitivity.toFixed(2)
      saveProgress()
    }
    $<HTMLInputElement>('set-fov').oninput = (e) => {
      profile.settings.fov = Number((e.target as HTMLInputElement).value)
      $('set-fov-v').textContent = `${profile.settings.fov}°`
      scene.setFov(profile.settings.fov)
      saveProgress()
    }
    $<HTMLInputElement>('set-vol').oninput = (e) => {
      profile.settings.volume = Number((e.target as HTMLInputElement).value)
      $('set-vol-v').textContent = `${Math.round(profile.settings.volume * 100)}%`
      audio.setVolume(profile.settings.volume)
      saveProgress()
    }
    $('set-music').onclick = () => {
      profile.settings.music = !profile.settings.music
      audio.setMusicEnabled(profile.settings.music)
      $('set-music').textContent = profile.settings.music ? 'On' : 'Off'
      $('set-music').classList.toggle('btn-primary', profile.settings.music)
      saveProgress()
    }
    $('set-quality')
      .querySelectorAll<HTMLButtonElement>('button[data-q]')
      .forEach((b) => {
        b.onclick = () => {
          const q = b.dataset.q as QualityTier
          profile.settings.quality = q
          scene.setQuality(q)
          $('set-quality')
            .querySelectorAll('button')
            .forEach((x) => x.classList.toggle('pill-active', x === b))
          saveProgress()
        }
      })
    $('generic-modal').hidden = false
  }

  // ==================== WIRE BUTTON & INPUT LISTENERS ====================
  $('tab-mode-mp').onclick = () => {
    audio.playUiClick()
    setLobbyTab('mp')
  }
  $('tab-mode-campaign').onclick = () => {
    audio.playUiClick()
    setLobbyTab('campaign')
  }
  $('lobby-difficulty-track')
    .querySelectorAll<HTMLButtonElement>('button[data-diff]')
    .forEach((b) => {
      b.onclick = () => {
        audio.playUiClick()
        setSelectedDifficulty(b.dataset.diff as CampaignDifficulty)
      }
    })
  $('cm-difficulty-track')
    .querySelectorAll<HTMLButtonElement>('button[data-diff]')
    .forEach((b) => {
      b.onclick = () => {
        audio.playUiClick()
        setSelectedDifficulty(b.dataset.diff as CampaignDifficulty)
      }
    })
  $('btn-launch-mission').onclick = () => startStoryMission(selectedMissionId, selectedDifficulty)
  $('btn-open-missions').onclick = openCampaignModal
  $('btn-cm-launch').onclick = () => startStoryMission(selectedMissionId, selectedDifficulty)
  $('cm-close').onclick = () => {
    $('campaign-modal').hidden = true
  }
  $('btn-cd-lobby').onclick = () => {
    returnToLobby()
    setLobbyTab('campaign')
  }
  $('btn-cd-missions').onclick = () => {
    $('campaign-debrief-modal').hidden = true
    openCampaignModal()
  }
  $('btn-cd-replay').onclick = () => {
    const id = storyDirector?.mission.id ?? selectedMissionId
    startStoryMission(id, selectedDifficulty)
  }
  $('btn-cd-next').onclick = () => {
    const cur = storyDirector
    if (cur && cur.missionOutcome === 'victory') {
      const next = getNextStoryMission(cur.mission.id)
      startStoryMission(next ? next.id : STORY_MISSIONS[0].id, selectedDifficulty)
    } else {
      startStoryMission(cur?.mission.id ?? selectedMissionId, selectedDifficulty)
    }
  }

  if (import.meta.env.DEV) {
    // Dev-only hooks for headless screenshots and playtests (stripped from production builds).
    ;(window as unknown as { __neon: unknown }).__neon = {
      startMission: (id: string, diff: CampaignDifficulty) => startStoryMission(id, diff),
      engine: () => soloEngine,
      look: (y: number, p: number) => {
        yaw = y
        pitch = p
      },
      localId: () => localPlayerId,
      freezeBots: (on: boolean) => {
        debugFreezeBots = on
      },
      renderInfo: () => {
        // One world render with fresh counters (the viewmodel pass would overwrite them otherwise).
        const r = scene.renderer
        r.info.autoReset = false
        r.info.reset()
        r.render(scene.scene, scene.camera)
        const out = { ...r.info.render }
        r.info.autoReset = true
        return out
      },
    }
  }

  $('btn-play-now').onclick = () => startMatch({ room: isPrivateRoom ? activeRoom : 'public-1', tryRealtime: true })

  $('btn-create-private').onclick = async () => {
    const code = randomRoomCode()
    activeRoom = `room-${code}`
    isPrivateRoom = true
    $<HTMLInputElement>('join-code-input').value = code
    refreshLobbyUI()
    const res = await sdk.copyInviteLink(currentInviteParams())
    toast(res.ok ? `Private room ${code} created — invite link copied` : `Private room ${code} ready`)
    startMatch({ room: activeRoom, tryRealtime: true })
  }

  $('btn-join-code').onclick = () => {
    const raw = $<HTMLInputElement>('join-code-input').value.trim().toUpperCase().replace(/[^A-Z0-9]/g, '')
    if (raw.length < 4) {
      toast('Enter a 4–8 character room code')
      return
    }
    activeRoom = `room-${raw.slice(0, 8)}`
    isPrivateRoom = true
    sdk.trackEvent('invite_joined', { room: activeRoom })
    startMatch({ room: activeRoom, tryRealtime: true })
  }

  const copyInviteHandler = async () => {
    const res = await sdk.copyInviteLink(currentInviteParams())
    toast(res.ok ? `Invite link copied: ${res.url}` : `Share link: ${res.url}`)
  }
  $('btn-copy-invite-lobby').onclick = copyInviteHandler
  $('btn-copy-invite-pause').onclick = copyInviteHandler

  $('btn-armory').onclick = openArmory
  $('btn-pause-armory').onclick = openArmory
  $('btn-pm-loadout').onclick = openArmory
  $('btn-settings').onclick = openSettings
  $('btn-pause-settings').onclick = openSettings
  $('gm-close').onclick = () => {
    $('generic-modal').hidden = true
  }

  const toggleRoster = () => {
    refreshRosterDrawer()
    $('roster-drawer').hidden = !$('roster-drawer').hidden
  }
  $('btn-online-lobby').onclick = toggleRoster
  $('btn-online-hud').onclick = toggleRoster
  $('btn-close-roster').onclick = () => {
    $('roster-drawer').hidden = true
  }

  $('btn-fullscreen-lobby').onclick = () => sdk.requestFullscreen('inline')
  $('btn-fs-hud').onclick = () => sdk.requestFullscreen('inline')
  $('btn-mute').onclick = () => {
    audio.unlock()
    audio.setMuted(!audio.isMuted())
    $('btn-mute').innerHTML = audio.isMuted()
      ? '<svg class="lucide" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="22" y1="9" x2="16" y2="15"/><line x1="16" y1="9" x2="22" y2="15"/></svg>'
      : '<svg class="lucide" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>'
  }

  $('btn-resume').onclick = () => resumeMatch(true)
  $('btn-resume-free').onclick = () => resumeMatch(false)
  $('btn-leave-match').onclick = returnToLobby
  $('btn-pm-lobby').onclick = returnToLobby
  $('btn-next-match').onclick = () => {
    if (relay?.isJoiner()) return
    launchNextVotedRound()
  }

  // Live Chat handlers
  function sendChatLine(text: string): void {
    const clean = text.trim()
    if (!clean) return
    if (relay) {
      relay.sendChat(clean, 'cyan')
    } else {
      appendChat({
        id: `local-${Date.now()}`,
        at: Date.now(),
        senderId: localPlayerId,
        senderName: profile.displayName,
        team: 'cyan',
        text: clean.slice(0, 140),
      })
    }
  }
  $('btn-chat-send').onclick = () => {
    const inp = $<HTMLInputElement>('chat-input')
    sendChatLine(inp.value)
    inp.value = ''
    inp.blur()
  }
  document.querySelectorAll<HTMLButtonElement>('.chat-quick button[data-quick]').forEach((b) => {
    b.onclick = () => sendChatLine(b.dataset.quick || '')
  })
  $<HTMLInputElement>('chat-input').onfocus = () => {
    chatFocused = true
    keys.clear()
  }
  $<HTMLInputElement>('chat-input').onblur = () => {
    chatFocused = false
  }
  $<HTMLInputElement>('chat-input').onkeydown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      $('btn-chat-send').click()
    } else if (e.key === 'Escape') {
      $<HTMLInputElement>('chat-input').blur()
    }
  }

  // Keyboard & Pointer controls
  window.addEventListener('keydown', (e) => {
    if (chatFocused) return
    if (document.activeElement && ['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) return

    if (e.code === 'Escape') {
      if (!$('campaign-modal').hidden) {
        $('campaign-modal').hidden = true
        return
      }
      if (!$('generic-modal').hidden) {
        $('generic-modal').hidden = true
        return
      }
      if (!$('roster-drawer').hidden) {
        $('roster-drawer').hidden = true
        return
      }
    }
    if (e.code === 'KeyF' && !e.metaKey && !e.ctrlKey) {
      e.preventDefault()
      sdk.requestFullscreen('inline')
      return
    }
    if (!inMatch) return
    if (e.code === 'Escape') {
      if (paused) resumeMatch(true)
      else pauseMatch()
      return
    }
    if ((e.code === 'KeyT' || e.code === 'Enter') && !storyDirector) {
      e.preventDefault()
      if (document.pointerLockElement) document.exitPointerLock()
      $<HTMLInputElement>('chat-input').focus()
      return
    }
    if (e.code === 'Tab') {
      e.preventDefault()
      tabDown = true
      return
    }
    if (paused) return

    keys.add(e.code)
    if (e.code === 'Space') {
      e.preventDefault()
      if (stance !== 'stand') stance = 'stand'
      jumpPressed = true
    } else if (e.code === 'KeyR') {
      reloadPressed = true
    } else if (e.code === 'KeyQ') {
      useQPressed = true
    } else if (e.code === 'KeyE') {
      useEPressed = true
    } else if (e.code === 'KeyC' || e.code === 'ControlLeft') {
      if (keys.has('ShiftLeft') || keys.has('ShiftRight')) {
        slidePressed = true
        stance = 'crouch'
      } else {
        stance = stance === 'crouch' ? 'stand' : 'crouch'
      }
    } else if (e.code === 'KeyZ' || e.code === 'KeyX') {
      stance = stance === 'prone' ? 'stand' : 'prone'
    } else if (e.code === 'Digit1') {
      loadoutSlot = 0
    } else if (e.code === 'Digit2') {
      loadoutSlot = 1
    } else if (e.code === 'Digit3') {
      loadoutSlot = 2
    } else if (e.code === 'Digit4') {
      const snap = getActiveSnapshot()
      if (snap && getLocalPlayer(snap)?.pickupWeapon) loadoutSlot = 3
    }
  })

  window.addEventListener('keyup', (e) => {
    if (e.code === 'Tab') tabDown = false
    keys.delete(e.code)
  })

  document.addEventListener('pointerlockchange', () => {
    const locked = document.pointerLockElement === canvas
    if (inMatch && !locked && !freeLook && !paused && !chatFocused && !matchCompletedHandled) {
      pauseMatch()
    }
  })

  canvas.addEventListener('mousedown', (e) => {
    if (!inMatch || paused || chatFocused) return
    audio.unlock()
    if (!document.pointerLockElement && !freeLook && !isTouch) {
      requestPointerCapture()
    }
    if (e.button === 0) fireDown = true
    if (e.button === 2) adsDown = true
  })

  window.addEventListener('mouseup', (e) => {
    if (e.button === 0) fireDown = false
    if (e.button === 2) adsDown = false
  })

  canvas.addEventListener('contextmenu', (e) => e.preventDefault())

  window.addEventListener('mousemove', (e) => {
    if (!inMatch || paused || chatFocused) return
    if (document.pointerLockElement !== canvas && !freeLook) return
    // Guard against browser pointer-lock warp spikes (>160px single-event glitch)
    if (Math.abs(e.movementX) > 160 || Math.abs(e.movementY) > 160) return
    const snap = getActiveSnapshot()
    const me = snap ? getLocalPlayer(snap) : null
    const scopeMul = adsDown && me && WEAPONS[me.weapon].hasScope ? 0.34 : adsDown ? 0.62 : 1.0
    const sens = 0.0019 * profile.settings.sensitivity * scopeMul
    yaw -= e.movementX * sens
    pitch = Math.max(-1.42, Math.min(1.42, pitch - e.movementY * sens))
  })

  window.addEventListener('wheel', (e) => {
    if (!inMatch || paused || chatFocused) return
    const snap = getActiveSnapshot()
    const hasPickup = Boolean(snap && getLocalPlayer(snap)?.pickupWeapon)
    const maxSlots = hasPickup ? 4 : 3
    const dir = e.deltaY > 0 ? 1 : -1
    loadoutSlot = (((loadoutSlot + dir) % maxSlots) + maxSlots) % maxSlots as 0 | 1 | 2 | 3
  })

  // Mobile dual-zone touch controls
  if (isTouch) {
    const stickZone = $('touch-stick-zone')
    const stickKnob = $('touch-stick-knob')
    stickZone.addEventListener('touchstart', (e) => {
      e.preventDefault()
      audio.unlock()
      const t = e.changedTouches[0]
      touchStickId = t.identifier
    })
    stickZone.addEventListener('touchmove', (e) => {
      e.preventDefault()
      for (const t of Array.from(e.changedTouches)) {
        if (t.identifier !== touchStickId) continue
        const r = stickZone.getBoundingClientRect()
        const dx = (t.clientX - (r.left + r.width / 2)) / (r.width / 2)
        const dy = (t.clientY - (r.top + r.height / 2)) / (r.height / 2)
        const mag = Math.min(1, Math.hypot(dx, dy))
        const ang = Math.atan2(dy, dx)
        touchMoveX = Math.cos(ang) * mag
        touchMoveY = -Math.sin(ang) * mag
        stickKnob.style.transform = `translate(${touchMoveX * 42}px, ${-touchMoveY * 42}px)`
      }
    })
    const endStick = (e: TouchEvent) => {
      for (const t of Array.from(e.changedTouches)) {
        if (t.identifier === touchStickId) {
          touchStickId = null
          touchMoveX = touchMoveY = 0
          stickKnob.style.transform = 'translate(0, 0)'
        }
      }
    }
    stickZone.addEventListener('touchend', endStick)
    stickZone.addEventListener('touchcancel', endStick)

    const lookZone = $('touch-look-zone')
    lookZone.addEventListener('touchstart', (e) => {
      const t = e.changedTouches[0]
      touchLookId = t.identifier
      touchLookLastX = t.clientX
      touchLookLastY = t.clientY
    })
    lookZone.addEventListener('touchmove', (e) => {
      for (const t of Array.from(e.changedTouches)) {
        if (t.identifier !== touchLookId) continue
        const dx = t.clientX - touchLookLastX
        const dy = t.clientY - touchLookLastY
        touchLookLastX = t.clientX
        touchLookLastY = t.clientY
        yaw -= dx * 0.0055 * profile.settings.sensitivity
        pitch = Math.max(-1.42, Math.min(1.42, pitch - dy * 0.0045 * profile.settings.sensitivity))
      }
    })
    lookZone.addEventListener('touchend', () => {
      touchLookId = null
    })

    $('touch-fire').addEventListener('touchstart', (e) => {
      e.preventDefault()
      touchFireHeld = true
    })
    $('touch-fire').addEventListener('touchend', () => {
      touchFireHeld = false
    })
    $('touch-jump').onclick = () => {
      if (stance !== 'stand') stance = 'stand'
      jumpPressed = true
    }
    $('touch-crouch').onclick = () => {
      stance = stance === 'crouch' ? 'stand' : 'crouch'
    }
    $('touch-prone').onclick = () => {
      stance = stance === 'prone' ? 'stand' : 'prone'
    }
    $('touch-q').onclick = () => {
      useQPressed = true
    }
    $('touch-e').onclick = () => {
      useEPressed = true
    }
    $('touch-swap').onclick = () => {
      loadoutSlot = ((loadoutSlot + 1) % 3) as 0 | 1 | 2
    }
    $('touch-autofire').onclick = () => {
      profile.settings.autoFireTouch = !profile.settings.autoFireTouch
      $('touch-autofire').textContent = profile.settings.autoFireTouch ? 'Auto on' : 'Auto off'
      saveProgress()
    }
  }

  function sampleLocalInput(snap: MatchSnapshot | null): PlayerInput {
    const inp = createIdleInput()
    if (!inMatch || paused || chatFocused) return inp

    const fwd = (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0) + touchMoveY
    const str = (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0) + touchMoveX
    inp.forward = Math.max(-1, Math.min(1, fwd))
    inp.strafe = Math.max(-1, Math.min(1, str))
    inp.yaw = yaw
    inp.pitch = pitch
    inp.sprint = keys.has('ShiftLeft') || keys.has('ShiftRight') || touchMoveY > 0.78
    if (inp.sprint && inp.forward > 0.35 && stance !== 'stand') stance = 'stand'
    inp.stance = stance
    inp.jump = jumpPressed
    inp.slide = slidePressed
    inp.reload = reloadPressed
    inp.useQ = useQPressed
    inp.useE = useEPressed
    inp.ads = adsDown
    inp.loadoutSlot = loadoutSlot

    let wantFire = fireDown || touchFireHeld
    // Touch auto-fire assist when crosshair aligns with a live enemy!
    if (isTouch && profile.settings.autoFireTouch && !wantFire && snap && soloEngine) {
      const me = getLocalPlayer(snap)
      if (me && me.vestState === 'active') {
        const dir = lookDir(yaw, pitch)
        const tr = soloEngine.physics.castLaser([me.x, me.y + STANCE_DIMS[me.stance].eye, me.z], dir, 52, {
          shooterId: me.id,
          shooterTeam: me.team,
          maxBounces: 0,
        })
        if (tr.hit?.kind === 'player') wantFire = true
      }
    }
    inp.fire = wantFire

    jumpPressed = false
    slidePressed = false
    reloadPressed = false
    useQPressed = false
    useEPressed = false
    return inp
  }

  // ==================== START LIVE SPECTATOR WORLD IMMEDIATELY ====================
  refreshLobbyUI()
  renderBoardTabs()
  renderBoard()
  void refreshHomeBoard()
  startSpectatorPreview(selectedMap, selectedMode)

  // ==================== IDENTITY & PROGRESS HYDRATION ====================
  // Signed in through Community: the Worker-verified Freebuff identity (fb:<sub>), shown by its handle.
  // Signed out or opened directly: this browser's resumed guest. Each identity keeps its own progress;
  // a guest's progress reaches an account only through the one-time claim.
  let hydratingFor: string | null = null
  let hydratedAsGuest = true // the boot profile is this browser's guest copy
  let inviteToastShown = false

  function applyIdentity(): void {
    profile.playerId = sdk.player.userId
    const input = $<HTMLInputElement>('callsign-input')
    if (sdk.player.authenticated) {
      profile.handle = sdk.player.handle
      profile.displayName = sdk.player.handle
      input.readOnly = true
      input.title = 'Your Freebuff name'
      $('bridge-status-text').textContent = `Signed in as @${sdk.player.handle}`
    } else {
      input.readOnly = false
      input.title = ''
      $('bridge-status-text').textContent = `Guest ${profile.displayName}`
    }
  }

  async function hydrateIdentity(): Promise<void> {
    const who = sdk.player.userId
    if (hydratingFor === who) return
    hydratingFor = who
    const authed = sdk.player.authenticated
    let server = await sdk.loadServerProfile()
    let claimNote = ''
    if (authed) {
      const claim = await sdk.claimGuestProgress()
      if (claim?.profile) server = claim.profile
      if (claim?.claimed) {
        claimNote = `Guest progress${claim.boardsMoved > 0 ? ' and best scores' : ''} moved to @${sdk.player.handle}`
      }
    }
    if (sdk.player.userId !== who) return // a newer identity arrived meanwhile; its own hydration wins
    // A guest keeps what is in memory (unsaved changes included); an account starts from its own copies.
    const local = !authed && hydratedAsGuest ? profile : sdk.loadLocalProfile()
    profile = normalizeProfile(mergeProfiles(freshProfile(), local, server))
    hydratedAsGuest = !authed
    applyIdentity()
    if (!inMatch) {
      if (profile.preferredDifficulty && profile.preferredDifficulty in CAMPAIGN_DIFFICULTIES) {
        selectedDifficulty = profile.preferredDifficulty
      }
      selectedMissionId = getRecommendedMission(profile).id
    }
    scene.setFov(profile.settings.fov)
    scene.setQuality(profile.settings.quality)
    audio.setVolume(profile.settings.volume)
    audio.setMusicEnabled(profile.settings.music)
    $('touch-autofire').textContent = profile.settings.autoFireTouch ? 'Auto on' : 'Auto off'
    refreshLobbyUI()
    refreshRosterDrawer()

    // Push the merged copy so the server holds this browser's progress too.
    saveProgressNow()
    boardCache.clear()
    void refreshHomeBoard(true)
    if (claimNote) toast(claimNote)

    // If opened directly from a friend invite link (`?room=XXXX`), toast & prefill!
    if (isPrivateRoom && !inviteToastShown && !claimNote) {
      inviteToastShown = true
      toast(`Friend invite for room ${activeRoom.replace(/^room-/, '').toUpperCase()}: press Play to join`)
    }
  }

  // Background bridge handshake and session (never blocks the lobby).
  sdk.onSessionChange(() => void hydrateIdentity())
  void sdk.init().then(() => {
    // Offline or Vite-only: no Worker session, but the local copy still applies.
    if (hydratingFor === null) void hydrateIdentity()
  })

  // ==================== MAIN 60 FPS FIXED-TIMESTEP LOOP ====================
  let lastFrame = performance.now()
  let accumulator = 0
  let modelerTick = 0
  let lastVisibleEnemy = false
  const soloInputs = new Map<string, PlayerInput>()

  // Persistent GPU-accelerated marker node pools (eliminates 60 Hz innerHTML DOM thrashing!)
  const objNodePool = new Map<string, { el: HTMLDivElement; lastText: string; lastColor: string }>()
  interface PlayerMarkerNode {
    el: HTMLDivElement
    head: HTMLDivElement
    role: HTMLSpanElement
    name: HTMLSpanElement
    dist: HTMLSpanElement
    bars: HTMLDivElement
    hpFill: HTMLElement
    lastClass: string
    lastHeadHidden: boolean
    lastBarsHidden: boolean
    lastRole: string
    lastName: string
    lastDist: string
    lastHp: number
  }
  const pmNodePool = new Map<string, PlayerMarkerNode>()
  const activeObjIds = new Set<string>()
  const activePmIds = new Set<string>()

  function getOrCreatePmNode(id: string): PlayerMarkerNode {
    let n = pmNodePool.get(id)
    if (n) return n
    const el = document.createElement('div')
    el.className = 'pm-tag'
    const head = document.createElement('div')
    head.className = 'pm-head'
    const role = document.createElement('span')
    role.className = 'pm-role'
    const name = document.createElement('span')
    name.className = 'pm-name'
    const dist = document.createElement('span')
    dist.className = 'pm-dist'
    head.append(role, name, dist)

    const bars = document.createElement('div')
    bars.className = 'pm-bars'
    const hpWrap = document.createElement('div')
    hpWrap.className = 'pm-bar-hp'
    const hpFill = document.createElement('i')
    hpWrap.appendChild(hpFill)
    bars.appendChild(hpWrap)

    const arrow = document.createElement('div')
    arrow.className = 'pm-arrow'
    el.append(head, bars, arrow)
    $('player-markers').appendChild(el)

    n = {
      el,
      head,
      role,
      name,
      dist,
      bars,
      hpFill,
      lastClass: 'pm-tag',
      lastHeadHidden: false,
      lastBarsHidden: false,
      lastRole: '',
      lastName: '',
      lastDist: '',
      lastHp: -1,
    }
    pmNodePool.set(id, n)
    return n
  }

  function loop(now: number): void {
    requestAnimationFrame(loop)
    const rawDt = Math.min(0.05, Math.max(0.001, (now - lastFrame) / 1000))
    lastFrame = now
    accumulator += rawDt

    // FPS tracking & auto-quality scaling
    frameCounter++
    fpsTimer += rawDt
    if (fpsTimer >= 0.5) {
      currentFps = Math.round(frameCounter / fpsTimer)
      frameCounter = 0
      fpsTimer = 0
      $('hud-fps').textContent = `${currentFps} FPS`
      const downgraded = scene.autoScaleCheck(currentFps, 0.5)
      if (downgraded) toast(`Graphics auto-scaled to ${downgraded.toUpperCase()} for smooth FPS`)
    }

    // Fixed 60 Hz simulation steps with pre-step capture for buttery sub-frame interpolation
    let steps = 0
    while (accumulator >= DT && steps < 3) {
      accumulator -= DT
      steps++
      const snapBefore = getActiveSnapshot()
      if (inMatch && snapBefore) {
        const meBefore = getLocalPlayer(snapBefore)
        if (meBefore) prevLocalPos = [meBefore.x, meBefore.y, meBefore.z]
      }
      const localInp = sampleLocalInput(snapBefore)

      const relayLive = Boolean(relay && relay.getSnapshot())
      if (relayLive && relay) {
        if (soloEngine) {
          soloEngine.free()
          soloEngine = null
          soloBots = null
        }
        relay.setLocalInput(localInp)
        relay.stepSimulation()
      } else {
        if (relay) relay.setLocalInput(localInp)
        if (soloEngine && soloBots) {
          soloInputs.clear()
          if (!debugFreezeBots) soloBots.computeInputs(soloInputs)
          if (inMatch) soloInputs.set(localPlayerId, localInp)
          soloEngine.step(soloInputs)
          if (storyDirector) {
            storyDirector.step()
            cachedSoloSnap = null
            for (const cue of storyDirector.drainAudioCues()) {
              if (cue === 'comms') audio.playCommsChime()
              else if (cue === 'checkpoint') audio.playCheckpoint()
              else if (cue === 'boss') audio.playBossAlert()
              else if (cue === 'stage_clear') audio.playObjective(true)
            }
          }
          const evs = soloEngine.drainEvents()
          if (evs.length > 0) handleMatchEvents(evs)
        }
      }

      if (inMatch && !paused && snapBefore) {
        const me = getLocalPlayer(snapBefore)
        if (me) {
          // Sample enemy LoS for play-style modeler at 10 Hz (every 6 ticks) instead of 60 Hz!
          if (++modelerTick % 6 === 0) {
            const eng = relay?.getEngine() ?? soloEngine
            lastVisibleEnemy = false
            if (eng) {
              const eye: Vec3 = [me.x, me.y + STANCE_DIMS[me.stance].eye, me.z]
              for (const other of snapBefore.players) {
                if (other.team !== me.team && other.vestState === 'active') {
                  if (eng.physics.hasLineOfSight(eye, [other.x, other.y + 1.15, other.z], me.team)) {
                    lastVisibleEnemy = true
                    break
                  }
                }
              }
            }
          }
          modeler.recordTick(me, localInp, lastVisibleEnemy, now)
        }
      }
    }

    const snap = getActiveSnapshot()
    if (snap) {
      const me = inMatch ? getLocalPlayer(snap) : null
      let interpPos: Vec3 | null = null
      if (me && prevLocalPos) {
        const jumpDist = Math.hypot(me.x - prevLocalPos[0], me.y - prevLocalPos[1], me.z - prevLocalPos[2])
        const alpha = jumpDist < 2.2 ? Math.max(0, Math.min(1, accumulator / DT)) : 1
        interpPos = [
          prevLocalPos[0] + (me.x - prevLocalPos[0]) * alpha,
          prevLocalPos[1] + (me.y - prevLocalPos[1]) * alpha,
          prevLocalPos[2] + (me.z - prevLocalPos[2]) * alpha,
        ]
      }
      scene.render(snap, me, !inMatch, rawDt, interpPos)

      if (inMatch && me) {
        // Pooled GPU-accelerated objective markers (ZERO per-frame innerHTML!)
        activeObjIds.clear()
        const objContainer = $('obj-markers')
        const markers = scene.projectObjectives(snap)
        for (const m of markers) {
          if (!m.visible) continue
          activeObjIds.add(m.id)
          let node = objNodePool.get(m.id)
          if (!node) {
            const el = document.createElement('div')
            el.className = 'obj-tag'
            objContainer.appendChild(el)
            node = { el, lastText: '', lastColor: '' }
            objNodePool.set(m.id, node)
          }
          node.el.hidden = false
          node.el.style.transform = `translate3d(${m.x.toFixed(1)}px,${m.y.toFixed(1)}px,0) translate(-50%,-100%)`
          const txt = `${m.label} ${m.dist}m`
          if (node.lastText !== txt) {
            node.el.textContent = txt
            node.lastText = txt
          }
          if (node.lastColor !== m.color) {
            node.el.style.color = m.color
            node.lastColor = m.color
          }
        }
        for (const [id, node] of objNodePool) {
          if (!activeObjIds.has(id)) node.el.hidden = true
        }

        // Pooled GPU-accelerated player plates (LoS-checked on allies & enemies, clamped vertical stack!)
        activePmIds.clear()
        const eng = relay?.getEngine() ?? soloEngine
        const pMarkers = scene.projectPlayerMarkers(
          snap,
          me,
          eng ? (from, to) => eng.physics.hasLineOfSight(from, to, me.team) : undefined,
        )
        pMarkers.sort((a, b) => a.dist - b.dist)
        const cx = window.innerWidth * 0.5
        const cy = window.innerHeight * 0.5
        const placed: Array<{ x: number; y: number }> = []
        const isScoped = me.ads && WEAPONS[me.weapon].hasScope

        for (const pm of pMarkers) {
          activePmIds.add(pm.id)
          const nearAim = Math.hypot(pm.x - cx, pm.y - cy) < 110
          const showFull = pm.isEnemy && (pm.dist <= 34 || nearAim || isScoped)
          let py = pm.y
          for (const prev of placed) {
            if (Math.abs(pm.x - prev.x) < (showFull ? 110 : 52) && Math.abs(py - prev.y) < (showFull ? 30 : 18)) {
              py = prev.y - (showFull ? 32 : 18)
            }
          }
          // Cap vertical de-overlap shift so tags stay anchored to the player and never float into roofs!
          py = Math.max(pm.y - 34, py)
          placed.push({ x: pm.x, y: py })

          const node = getOrCreatePmNode(pm.id)
          node.el.hidden = false
          node.el.style.transform = `translate3d(${pm.x.toFixed(1)}px,${py.toFixed(1)}px,0) translate(-50%,-100%)`

          const isCompactAlly = !pm.isEnemy && pm.dist > 36 && !nearAim
          const cls = pm.isEnemy
            ? showFull
              ? 'pm-tag pm-enemy'
              : 'pm-tag pm-enemy compact'
            : isCompactAlly
              ? 'pm-tag pm-ally compact'
              : 'pm-tag pm-ally'
          if (node.lastClass !== cls) {
            node.el.className = cls
            node.lastClass = cls
          }

          const headHidden = pm.isEnemy ? !showFull : isCompactAlly
          if (node.lastHeadHidden !== headHidden) {
            node.head.hidden = headHidden
            node.lastHeadHidden = headHidden
          }

          const barsHidden = !pm.isEnemy
          if (node.lastBarsHidden !== barsHidden) {
            node.bars.hidden = barsHidden
            node.lastBarsHidden = barsHidden
          }

          if (!headHidden) {
            const roleTxt = pm.isEnemy ? pm.roleLabel : pm.roleLabel === 'FIRETEAM' ? 'FIRETEAM' : 'ALLY'
            if (node.lastRole !== roleTxt) {
              node.role.textContent = roleTxt
              node.lastRole = roleTxt
            }
            if (node.lastName !== pm.name) {
              node.name.textContent = pm.name
              node.lastName = pm.name
            }
            const distTxt = pm.isEnemy ? `${pm.dist}m` : ''
            if (node.lastDist !== distTxt) {
              node.dist.textContent = distTxt
              node.lastDist = distTxt
            }
          }

          if (!barsHidden && node.lastHp !== pm.hpPct) {
            node.hpFill.style.width = `${pm.hpPct}%`
            node.lastHp = pm.hpPct
          }
        }
        for (const [id, node] of pmNodePool) {
          if (!activePmIds.has(id)) node.el.hidden = true
        }
      } else {
        for (const node of objNodePool.values()) node.el.hidden = true
        for (const node of pmNodePool.values()) node.el.hidden = true
      }

      if (inMatch && now - lastHudSync >= 50) {
        lastHudSync = now
        updateHud(snap, me)
      }
      if (inMatch && snap.finished && !matchCompletedHandled) {
        handleMatchFinished(snap)
      }
    }
  }

  requestAnimationFrame(loop)
}

void boot()
