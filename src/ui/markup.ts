const ICON = {
  crosshair:
    '<svg class="lucide" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><line x1="22" y1="12" x2="18" y2="12"/><line x1="6" y1="12" x2="2" y2="12"/><line x1="12" y1="6" x2="12" y2="2"/><line x1="12" y1="22" x2="12" y2="18"/></svg>',
  play: '<svg class="lucide" viewBox="0 0 24 24" width="15" height="15" fill="currentColor" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="6 4 20 12 6 20 6 4"/></svg>',
  link: '<svg class="lucide" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 17H7A5 5 0 0 1 7 7h2"/><path d="M15 7h2a5 5 0 1 1 0 10h-2"/><line x1="8" y1="12" x2="16" y2="12"/></svg>',
  users:
    '<svg class="lucide" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>',
  sliders:
    '<svg class="lucide" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="21" y1="4" x2="14" y2="4"/><line x1="10" y1="4" x2="3" y2="4"/><line x1="21" y1="12" x2="12" y2="12"/><line x1="8" y1="12" x2="3" y2="12"/><line x1="21" y1="20" x2="16" y2="20"/><line x1="12" y1="20" x2="3" y2="20"/><line x1="14" y1="2" x2="14" y2="6"/><line x1="8" y1="10" x2="8" y2="14"/><line x1="16" y1="18" x2="16" y2="22"/></svg>',
  trophy:
    '<svg class="lucide" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/></svg>',
  shield:
    '<svg class="lucide" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/></svg>',
  volume:
    '<svg class="lucide" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>',
  maximize:
    '<svg class="lucide" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>',
  x: '<svg class="lucide" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>',
  thumbsUp:
    '<svg class="lucide" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 10v12"/><path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z"/></svg>',
  thumbsDown:
    '<svg class="lucide" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 14V2"/><path d="M9 18.12 10 14H4.17a2 2 0 0 1-1.92-2.56l2.33-8A2 2 0 0 1 6.5 2H20a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-2.76a2 2 0 0 0-1.79 1.11L12 22a3.13 3.13 0 0 1-3-3.88Z"/></svg>',
  bell: '<svg class="lucide" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg>',
  alert:
    '<svg class="lucide" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>',
  chevronDown:
    '<svg class="lucide" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>',
  send: '<svg class="lucide" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/></svg>',
  compass:
    '<svg class="lucide" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/></svg>',
  radio:
    '<svg class="lucide" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.9 19.1C1 15.2 1 8.8 4.9 4.9"/><path d="M7.8 16.2c-2.3-2.3-2.3-6.1 0-8.5"/><circle cx="12" cy="12" r="2"/><path d="M16.2 7.8c2.3 2.3 2.3 6.1 0 8.5"/><path d="M19.1 4.9C23 8.8 23 15.1 19.1 19"/></svg>',
  star: '<svg class="lucide" viewBox="0 0 24 24" width="14" height="14" fill="currentColor" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>',
  flag: '<svg class="lucide" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" y1="22" x2="4" y2="15"/></svg>',
  list: '<svg class="lucide" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>',
}

export const APP_MARKUP = `
<div id="lobby">
  <header class="top-bar">
    <div class="brand-cluster">
      <h1 class="title-lockup" aria-label="Lasertag Simulator"><span class="tl-1" aria-hidden="true">Lasertag</span><span class="tl-2" aria-hidden="true">Simulator</span></h1>
      <div class="title-meta">
        <span class="title-tag fb-round">Laser tag arena · Bounce your shots</span>
        <span class="fb-badge mono" id="lobby-level-rank">Lv 1 Bronze I</span>
      </div>
    </div>

    <div class="top-actions">
      <div class="fb-dock">
        <button id="btn-online-lobby" class="dock-btn"><span class="live-dot fb-round"></span><span>Online <span id="online-count-lobby">1</span></span></button>
        <span class="fb-dock-sep" aria-hidden="true"></span>
        <button id="btn-armory" class="dock-btn">${ICON.shield}<span>Loadout</span></button>
        <span class="fb-dock-sep" aria-hidden="true"></span>
        <button id="btn-settings" class="dock-btn">${ICON.sliders}<span>Settings</span></button>
        <span class="fb-dock-sep" aria-hidden="true"></span>
        <button id="btn-fullscreen-lobby" class="dock-btn icon-only" aria-label="Fullscreen" title="Fullscreen (F)">${ICON.maximize}</button>
      </div>
    </div>
  </header>

  <main class="lobby-body">
    <section class="lobby-card krunker-card">
      <div class="seg-track lobby-mode-switch" role="tablist" aria-label="Game mode">
        <button id="tab-mode-mp" class="pill-active" role="tab" aria-selected="true">Multiplayer</button>
        <button id="tab-mode-campaign" role="tab" aria-selected="false">Campaign <span id="tab-campaign-count" class="mono">0/6</span></button>
      </div>

      <div id="lobby-mp-pane" class="lobby-pane">
        <div class="lobby-card-head">
          <div class="live-tag"><span class="live-dot fb-round"></span><span>Live lobby</span></div>
          <span id="lobby-active-round" class="fb-badge accent">Cyber Maze TDM</span>
        </div>

        <div class="lobby-intro">
          <h2 class="lobby-headline">Enter the arena</h2>
          <p class="lobby-sub">One shared lobby with live rounds and map voting</p>
        </div>

        <div class="field-group">
          <label class="field-label" for="callsign-input">Callsign</label>
          <input id="callsign-input" class="text-input callsign-input" maxlength="20" placeholder="Enter callsign" autocomplete="off" spellcheck="false" />
        </div>

        <button id="btn-play-now" class="btn btn-primary play-hero">${ICON.play}<span>Play</span></button>

        <details class="private-drawer" id="private-drawer">
          <summary class="private-summary">
            <span class="private-summary-label">${ICON.users}<span>Private room</span></span>
            <span class="private-chevron">${ICON.chevronDown}</span>
          </summary>
          <div class="private-body">
            <div class="private-actions">
              <button id="btn-create-private" class="btn">Create room</button>
              <button id="btn-copy-invite-lobby" class="btn" title="Copy invite link">${ICON.link}<span>Invite</span></button>
            </div>
            <div class="friends-bar">
              <input id="join-code-input" class="text-input mono" maxlength="8" placeholder="Room code" autocomplete="off" spellcheck="false" />
              <button id="btn-join-code" class="btn">Join</button>
            </div>
            <div id="room-status-hint" class="room-hint">Public lobby</div>
          </div>
        </details>
      </div>

      <div id="lobby-story-pane" class="lobby-pane" hidden>
        <div class="lobby-card-head">
          <div class="live-tag">${ICON.compass}<span>Operation: Prism Eclipse</span></div>
          <span id="lobby-story-cleared" class="fb-badge accent mono">0 / 6</span>
        </div>

        <div class="story-spotlight">
          <div class="story-spot-top">
            <span id="story-spot-chapter" class="story-kicker">Chapter I · First Contact</span>
            <span id="story-spot-map" class="fb-badge">Cyber Maze</span>
          </div>
          <h2 id="story-spot-title" class="story-spot-title">01 · Pillar of Neon</h2>
          <p id="story-spot-desc" class="story-spot-desc">Breach Sector 01, hijack the Skybridge uplink, and eliminate Warden Kael.</p>
          <div class="story-spot-meta">
            <span id="story-spot-reward" class="story-meta-reward">Reward: Arc SMG</span>
            <span id="story-spot-medals" class="story-medals"></span>
          </div>
        </div>

        <div class="field-group">
          <span class="field-label">Difficulty</span>
          <div class="seg-track" id="lobby-difficulty-track">
            <button data-diff="normal" class="pill-active">Normal</button>
            <button data-diff="heroic">Heroic</button>
            <button data-diff="legendary">Legendary</button>
          </div>
          <div id="lobby-diff-hint" class="story-diff-hint">Unlimited checkpoint respawns · 1.0x XP</div>
        </div>

        <button id="btn-launch-mission" class="btn btn-primary play-hero">${ICON.play}<span>Launch mission</span></button>
        <button id="btn-open-missions" class="btn">${ICON.list}<span>Mission select (6 chapters)</span></button>
      </div>
    </section>

    <div class="lobby-side">
      <section class="board-card" id="home-boards" aria-label="Leaderboards">
        <div class="board-head">
          <div class="board-title">${ICON.trophy}<span>Leaderboards</span></div>
          <span id="board-total" class="board-total mono"></span>
        </div>
        <div class="seg-track board-groups" id="board-groups" role="tablist" aria-label="Leaderboard group"></div>
        <div class="board-chips" id="board-chips" role="tablist" aria-label="Leaderboard"></div>
        <div class="board-sub">
          <strong id="board-label">Team Deathmatch</strong>
          <span id="board-metric">Best round</span>
        </div>
        <ol id="board-rows" class="board-rows" aria-live="polite"></ol>
        <div id="board-me" class="board-me"></div>
      </section>
      <aside class="spectator-caption">
        <strong id="spec-map-title">Cyber Maze</strong>
        <span id="spec-map-desc">Expanded 105x94m arena with twin sniper towers, crouch gates, and 6 mirrors</span>
      </aside>
    </div>
  </main>

  <footer class="lobby-footer">
    <div class="footer-keys">
      <span><kbd>WASD</kbd> Move</span>
      <span><kbd>Shift</kbd> Sprint</span>
      <span><kbd>C</kbd> Crouch</span>
      <span><kbd>Z</kbd> Prone</span>
      <span><kbd>RMB</kbd> Sight</span>
      <span><kbd>Q</kbd> Dash</span>
      <span><kbd>E</kbd> Heal</span>
      <span><kbd>1-3</kbd> Weapons</span>
    </div>
    <span id="bridge-status-text" class="fb-badge">Ready</span>
  </footer>
</div>

<aside id="roster-drawer" hidden>
  <div class="roster-header">
    <div class="live-tag"><span class="live-dot fb-round"></span><span>Active roster</span></div>
    <button id="btn-close-roster" class="icon-btn quiet" aria-label="Close roster">${ICON.x}</button>
  </div>
  <div id="roster-list"></div>
</aside>

<div id="hud" hidden>
  <div class="hud-top" id="hud-mp-top">
    <div class="team-score cyan"><span class="team-label">Cyan</span><span id="score-cyan">0</span></div>
    <span class="fb-dock-sep" aria-hidden="true"></span>
    <div class="hud-clock-col">
      <div id="hud-clock">5:00</div>
      <div id="hud-objective">TDM to 40</div>
    </div>
    <span class="fb-dock-sep" aria-hidden="true"></span>
    <div class="team-score magenta"><span id="score-magenta">0</span><span class="team-label">Crimson</span></div>
  </div>

  <!-- Story Campaign Top Objective & Boss HUD (hidden in Multiplayer) -->
  <div id="story-hud-wrap" hidden>
    <div class="story-hud-card">
      <div class="story-hud-meta">
        <span id="story-hud-badge" class="story-hud-badge mono">M01 · Normal</span>
        <div id="story-stage-pips" class="story-stage-pips" aria-label="Mission progress"></div>
        <div class="story-hud-stats mono">
          <span id="story-hud-fireteam">Fireteam 2/2</span>
          <span id="story-hud-lives" hidden>Lives 5/5</span>
          <span id="story-hud-clock">0:00</span>
        </div>
      </div>
      <div class="story-hud-main">
        <div class="story-hud-titles">
          <strong id="story-obj-title">Breach North Labyrinth</strong>
          <span id="story-obj-detail">Advance to the forward nav point</span>
        </div>
        <span id="story-obj-metric" class="story-obj-metric mono">34m away</span>
      </div>
      <div class="story-prog-track"><div id="story-obj-bar" class="story-prog-fill"></div></div>
      <div id="story-integrity" class="story-integrity" hidden>
        <span id="story-integrity-label" class="mono">UPLINK</span>
        <div class="story-prog-track"><div id="story-integrity-fill" class="story-prog-fill crimson"></div></div>
        <span id="story-integrity-num" class="mono">100</span>
      </div>
    </div>

    <div id="story-boss-card" class="story-boss-card" hidden>
      <div class="story-boss-head">
        <div class="story-boss-id">
          <strong id="story-boss-name">WARDEN KAEL</strong>
          <span id="story-boss-title">Obsidian Captain</span>
          <span id="story-boss-phase" class="story-phase-pill" hidden>Phase II</span>
        </div>
        <span id="story-boss-nums" class="mono">SHD 160 · HP 340</span>
      </div>
      <div class="story-boss-bars">
        <div class="story-boss-shield-track"><div id="story-boss-shield-fill"></div></div>
        <div class="story-boss-hp-track"><div id="story-boss-hp-fill"></div></div>
      </div>
    </div>
  </div>

  <div id="story-comms" class="story-comms" hidden>
    <div class="story-comms-head">
      <div class="comms-wave" aria-hidden="true"><i></i><i></i><i></i><i></i></div>
      <strong id="story-comms-speaker">VEGA</strong>
      <span id="story-comms-role">Tactical AI</span>
    </div>
    <p id="story-comms-text"></p>
  </div>

  <div id="suppress-vignette" class="suppress-vignette" aria-hidden="true"></div>
  <div id="story-checkpoint-pill" class="story-checkpoint-pill" hidden>${ICON.flag}<span>Checkpoint reached</span></div>

  <div class="hud-top-right">
    <div class="fb-dock hud-mini-bar">
      <button id="btn-online-hud" class="dock-btn"><span class="live-dot fb-round"></span><span>Online <span id="online-count-hud">1</span></span></button>
      <span class="fb-dock-sep" aria-hidden="true"></span>
      <span id="hud-fps" class="dock-stat mono">60 FPS</span>
      <span class="fb-dock-sep" aria-hidden="true"></span>
      <button id="btn-mute" class="dock-btn icon-only" aria-label="Toggle sound" title="Toggle sound">${ICON.volume}</button>
      <span class="fb-dock-sep" aria-hidden="true"></span>
      <button id="btn-fs-hud" class="dock-btn icon-only" aria-label="Fullscreen" title="Fullscreen (F)">${ICON.maximize}</button>
    </div>
    <div id="killfeed"></div>
  </div>

  <div id="obj-markers"></div>
  <div id="player-markers"></div>
  <div id="damage-numbers"></div>

  <div id="holo-sight" hidden>
    <div class="holo-ring fb-round">
      <i class="holo-t"></i><i class="holo-b"></i><i class="holo-l"></i><i class="holo-r"></i>
      <span class="holo-dot fb-round"></span>
      <span id="holo-label">Reflex</span>
    </div>
  </div>

  <div id="sniper-scope" hidden>
    <div class="scope-ring fb-round">
      <i class="scope-h"></i>
      <i class="scope-v"></i>
      <span class="scope-dot fb-round"></span>
      <span id="scope-label">Rail Lance 3.6x</span>
    </div>
  </div>
  <div id="crosshair"><i></i><i></i><i></i><i></i><b class="fb-round"></b></div>
  <div id="hitmarker"></div>
  <div id="damage-dir"><span class="fb-round"></span></div>
  <div id="damage-vignette"></div>
  <div id="low-hp-vignette"></div>
  <div id="low-hp-alert" hidden>${ICON.alert}<span>Low health — take cover or press <kbd>E</kbd> to heal</span></div>
  <div id="spawn-shield-pill" hidden>${ICON.shield}<span id="spawn-shield-text">Spawn shield active</span></div>
  <div id="event-banner"></div>

  <div id="disabled-banner" hidden>
    <div class="elim-card">
      <div class="elim-eyebrow">Eliminated</div>
      <h3>Vest offline</h3>
      <div id="eliminated-by">Tagged by rival</div>
      <div class="elim-progress-track"><div id="elim-progress-bar"></div></div>
      <div id="disabled-timer-text">Respawning in 3.0s</div>
      <div class="elim-tip">Crouch with <kbd>C</kbd> or go prone with <kbd>Z</kbd> behind cover, or press <kbd>E</kbd> for Med-Stim</div>
    </div>
  </div>

  <div class="hud-bottom-left">
    <div class="chat-box">
      <div id="chat-log"></div>
      <div class="chat-quick">
        <button data-quick="Defend flag">Defend flag</button>
        <button data-quick="Push mid">Push mid</button>
        <button data-quick="Nice shot">Nice shot</button>
        <button data-quick="GG">GG</button>
      </div>
      <div class="chat-input-row">
        <input id="chat-input" class="text-input" maxlength="140" placeholder="Press T to chat" autocomplete="off" />
        <button id="btn-chat-send" class="btn icon-only" aria-label="Send message">${ICON.send}</button>
      </div>
    </div>
  </div>

  <div class="hud-bottom-center" id="vitals-panel">
    <div class="stance-header">
      <span id="hud-stance" class="stance-pill">Standing</span>
      <span id="health-delta" class="health-delta"></span>
    </div>
    <div class="vest-row" id="health-row">
      <span class="health-label">Health</span>
      <span id="vest-pct" class="mono health-value">200 <small>/ 200</small></span>
    </div>
    <div class="bar-track health-track">
      <div id="health-trail" class="bar-trail"></div>
      <div id="vest-bar"></div>
    </div>
  </div>

  <div class="hud-bottom-right">
    <div class="abilities-row">
      <div class="ability-card" id="ab-q-card"><kbd>Q</kbd><strong id="ab-q-name">Dash</strong><span id="ab-q-cd" class="mono">Ready</span></div>
      <div class="ability-card" id="ab-e-card"><kbd>E</kbd><strong id="ab-e-name">Med-Stim</strong><span id="ab-e-cd" class="mono">Ready</span></div>
    </div>
    <div class="weapon-panel">
      <div class="weapon-head">
        <span id="hud-weapon-name">Pulse Carbine</span>
        <span id="hud-reload-hint" class="reload-hint"></span>
      </div>
      <div id="hud-ammo" class="mono">28 <small>/ 28</small></div>
      <div class="loadout-dots" id="hud-loadout-dots">
        <span class="loadout-dot active">1 Pulse</span>
        <span class="loadout-dot">2 Helios</span>
        <span class="loadout-dot">3 Rail</span>
      </div>
    </div>
  </div>

  <div id="touch-controls" hidden>
    <div id="touch-stick-zone" class="fb-round"><div id="touch-stick-knob" class="fb-round"></div></div>
    <div id="touch-look-zone"></div>
    <div class="touch-btns">
      <button id="touch-fire" class="btn btn-primary">Fire</button>
      <button id="touch-jump" class="btn">Jump</button>
      <button id="touch-crouch" class="btn">Crouch</button>
      <button id="touch-prone" class="btn">Prone</button>
      <button id="touch-q" class="btn">Dash</button>
      <button id="touch-e" class="btn">Heal</button>
      <button id="touch-swap" class="btn">Swap</button>
      <button id="touch-autofire" class="btn">Auto on</button>
    </div>
  </div>
</div>

<!-- Pause Overlay -->
<div id="pause-modal" class="scrim" hidden>
  <section class="dialog compact">
    <div class="dialog-head">
      <h2>Match paused</h2>
      <span id="pause-room-label" class="fb-badge mono">PUBLIC-1</span>
    </div>
    <div class="dialog-stack">
      <button id="btn-resume" class="btn btn-primary">Resume match</button>
      <button id="btn-resume-free" class="btn" hidden>Play without mouse lock</button>
      <button id="btn-copy-invite-pause" class="btn">${ICON.link}<span>Copy invite link</span></button>
      <button id="btn-pause-armory" class="btn">${ICON.shield}<span>Armory and loadouts</span></button>
      <button id="btn-pause-settings" class="btn">${ICON.sliders}<span>Settings</span></button>
      <button id="btn-leave-match" class="btn btn-danger">Leave match</button>
    </div>
  </section>
</div>

<!-- Tab Scoreboard -->
<div id="scoreboard-modal" class="scrim" hidden>
  <section class="dialog">
    <div class="dialog-head">
      <div>
        <div class="dialog-kicker" id="sb-mode-label">Team Deathmatch</div>
        <h2 id="sb-map-title">Cyber Maze</h2>
      </div>
      <div class="sb-total mono">
        <span class="cyan-txt" id="sb-cyan">0</span>
        <span class="faint-txt">:</span>
        <span class="crimson-txt" id="sb-magenta">0</span>
      </div>
    </div>
    <div class="score-grid">
      <div class="score-col">
        <h4 class="cyan-txt">Cyan squad</h4>
        <table class="score-table">
          <thead><tr><th>Player</th><th>Tags</th><th>Down</th><th>Bank</th><th>Obj</th></tr></thead>
          <tbody id="sb-cyan-rows"></tbody>
        </table>
      </div>
      <div class="score-col">
        <h4 class="crimson-txt">Crimson squad</h4>
        <table class="score-table">
          <thead><tr><th>Player</th><th>Tags</th><th>Down</th><th>Bank</th><th>Obj</th></tr></thead>
          <tbody id="sb-magenta-rows"></tbody>
        </table>
      </div>
    </div>
  </section>
</div>

<!-- End-of-Round Leaderboard, Progression & Next-Round Map/Mode Voting -->
<div id="postmatch-modal" class="scrim" hidden>
  <section class="dialog round-dialog">
    <div class="dialog-head">
      <div>
        <div id="pm-result-eyebrow" class="dialog-kicker">Round complete</div>
        <h2 id="pm-title">Victory</h2>
      </div>
      <div id="pm-score-pill" class="fb-badge mono sb-total">30 - 24</div>
    </div>

    <div class="stat-tiles">
      <div class="stat-tile">
        <span class="tile-kicker">Top kills</span>
        <strong id="pm-top-kills-val" class="mono">0</strong>
        <span id="pm-top-kills-name" class="tile-sub">-</span>
      </div>
      <div class="stat-tile">
        <span class="tile-kicker">Top deaths</span>
        <strong id="pm-top-deaths-val" class="mono">0</strong>
        <span id="pm-top-deaths-name" class="tile-sub">-</span>
      </div>
      <div class="stat-tile">
        <span class="tile-kicker">Top points</span>
        <strong id="pm-top-pts-val" class="mono">0</strong>
        <span id="pm-top-pts-name" class="tile-sub">-</span>
      </div>
      <div class="stat-tile highlight">
        <span class="tile-kicker">Your points</span>
        <strong id="pm-my-pts" class="mono">0</strong>
        <span id="pm-my-kd" class="tile-sub">0K / 0D</span>
      </div>
    </div>

    <div class="round-lb-wrap">
      <table class="score-table">
        <thead>
          <tr><th>#</th><th>Player</th><th>Team</th><th>Kills</th><th>Deaths</th><th>K/D</th><th>Points</th></tr>
        </thead>
        <tbody id="pm-leaderboard-rows"></tbody>
      </table>
    </div>

    <div class="prog-grid">
      <div class="prog-card">
        <div class="prog-head">
          <span id="pm-level-title">Level 1</span>
          <span id="pm-xp-delta" class="mono positive-txt">+0 XP</span>
        </div>
        <div class="prog-track"><div id="pm-level-bar" class="prog-fill"></div></div>
        <div id="pm-level-sub" class="prog-sub mono">0 / 200 XP to level 2</div>
      </div>
      <div class="prog-card">
        <div class="prog-head">
          <span id="pm-rank-title">Bronze I</span>
          <span id="pm-elo-delta" class="mono">+0 Elo</span>
        </div>
        <div class="prog-track"><div id="pm-rank-bar" class="prog-fill rank-fill"></div></div>
        <div id="pm-rank-sub" class="prog-sub mono">200 XP to Silver II</div>
      </div>
    </div>

    <div id="pm-unlocks-line" class="notice-row positive" hidden></div>

    <div class="vote-section">
      <div class="vote-section-head">
        <span class="section-label">Vote next map and mode</span>
        <span id="pm-vote-status" class="vote-hint">Click a map to cast your vote</span>
      </div>
      <div class="vote-grid" id="pm-vote-grid"></div>
    </div>

    <div class="pm-actions">
      <button id="btn-pm-lobby" class="btn">Lobby</button>
      <button id="btn-pm-loadout" class="btn">${ICON.shield}<span>Loadout</span></button>
      <button id="btn-next-match" class="btn btn-primary" style="margin-left:auto;"><span><span id="pm-next-label">Next round</span> (<span id="pm-countdown">12</span>s)</span></button>
    </div>
  </section>
</div>

<!-- Campaign Mission Select Modal -->
<div id="campaign-modal" class="scrim" hidden>
  <section class="dialog story-dialog">
    <div class="dialog-head">
      <div>
        <div class="dialog-kicker">Story campaign · 6 operations</div>
        <h2>Operation: Prism Eclipse</h2>
      </div>
      <button id="cm-close" class="icon-btn quiet" aria-label="Close mission select">${ICON.x}</button>
    </div>

    <div class="story-modal-grid">
      <div id="cm-mission-list" class="story-mission-list"></div>
      <div class="story-brief-pane">
        <div class="story-brief-head">
          <span id="cm-brief-chapter" class="story-kicker">Chapter I · First Contact</span>
          <div class="story-brief-tags">
            <span id="cm-brief-map" class="fb-badge accent">Cyber Maze</span>
            <span id="cm-brief-par" class="fb-badge mono">Par 3:05</span>
          </div>
        </div>
        <h3 id="cm-brief-title" class="story-brief-title">01 · Pillar of Neon</h3>
        <p id="cm-brief-desc" class="story-brief-desc"></p>

        <div class="story-intel-box">
          <div class="story-intel-row">
            <span class="story-intel-label">Enemy intel</span>
            <span id="cm-brief-intel"></span>
          </div>
          <div class="story-intel-row">
            <span class="story-intel-label">Completion reward</span>
            <span id="cm-brief-reward" class="positive-txt"></span>
          </div>
          <div class="story-intel-row">
            <span class="story-intel-label">Stars</span>
            <span id="cm-brief-stars" class="mono"></span>
          </div>
          <div class="story-intel-row">
            <span class="story-intel-label">Best record</span>
            <span id="cm-brief-record" class="mono">Not yet cleared</span>
          </div>
        </div>

        <div class="field-group">
          <span class="field-label">Mission stages</span>
          <div id="cm-brief-stages" class="story-stage-chips"></div>
        </div>

        <div class="field-group">
          <span class="field-label">Select difficulty</span>
          <div class="seg-track" id="cm-difficulty-track">
            <button data-diff="normal" class="pill-active">Normal</button>
            <button data-diff="heroic">Heroic</button>
            <button data-diff="legendary">Legendary</button>
          </div>
          <div id="cm-diff-hint" class="story-diff-hint">Unlimited checkpoint respawns · 1.0x XP</div>
        </div>

        <div class="story-brief-actions">
          <button id="btn-cm-launch" class="btn btn-primary play-hero">${ICON.play}<span>Launch mission</span></button>
        </div>
      </div>
    </div>
  </section>
</div>

<!-- Campaign Mission Debrief Modal -->
<div id="campaign-debrief-modal" class="scrim" hidden>
  <section class="dialog round-dialog">
    <div class="dialog-head">
      <div>
        <div id="cd-eyebrow" class="dialog-kicker">Mission complete</div>
        <h2 id="cd-title">01 · Pillar of Neon</h2>
      </div>
      <div class="story-debrief-badges">
        <span id="cd-diff-badge" class="fb-badge accent">Normal</span>
        <div id="cd-medals" class="story-medals large"></div>
      </div>
    </div>

    <div class="stat-tiles">
      <div class="stat-tile">
        <span class="tile-kicker">Mission time</span>
        <strong id="cd-time-val" class="mono">0:00</strong>
        <span id="cd-time-par" class="tile-sub">Par 3:05</span>
      </div>
      <div class="stat-tile">
        <span class="tile-kicker">Eliminations</span>
        <strong id="cd-kills-val" class="mono">0</strong>
        <span id="cd-bank-sub" class="tile-sub">0 bankshots</span>
      </div>
      <div class="stat-tile">
        <span class="tile-kicker">Deaths</span>
        <strong id="cd-deaths-val" class="mono">0</strong>
        <span id="cd-lives-sub" class="tile-sub">Fireteam intact</span>
      </div>
      <div class="stat-tile highlight">
        <span class="tile-kicker">Mission score</span>
        <strong id="cd-score-val" class="mono">0</strong>
        <span id="cd-xp-sub" class="tile-sub positive-txt">+0 XP</span>
      </div>
    </div>

    <div id="cd-epilogue" class="story-epilogue-box">
      <div class="story-comms-head">
        <strong id="cd-epi-speaker">VEGA</strong>
        <span id="cd-epi-role">Tactical AI</span>
      </div>
      <p id="cd-epi-text"></p>
    </div>

    <div class="prog-grid">
      <div class="prog-card">
        <div class="prog-head">
          <span id="cd-level-title">Level 1</span>
          <span id="cd-xp-delta" class="mono positive-txt">+0 XP</span>
        </div>
        <div class="prog-track"><div id="cd-level-bar" class="prog-fill"></div></div>
        <div id="cd-level-sub" class="prog-sub mono">0 / 200 XP to level 2</div>
      </div>
      <div class="prog-card">
        <div class="prog-head">
          <span id="cd-rank-title">Bronze I</span>
          <span id="cd-campaign-pct" class="mono">1 / 6 cleared</span>
        </div>
        <div class="prog-track"><div id="cd-rank-bar" class="prog-fill rank-fill"></div></div>
        <div id="cd-rank-sub" class="prog-sub mono">200 XP to Silver II</div>
      </div>
    </div>

    <div id="cd-unlocks-line" class="notice-row positive" hidden></div>

    <div class="pm-actions">
      <button id="btn-cd-lobby" class="btn">Lobby</button>
      <button id="btn-cd-missions" class="btn">${ICON.list}<span>Missions</span></button>
      <button id="btn-cd-replay" class="btn">Replay</button>
      <button id="btn-cd-next" class="btn btn-primary" style="margin-left:auto;">${ICON.play}<span id="btn-cd-next-label">Next mission</span></button>
    </div>
  </section>
</div>

<!-- Generic Modal (Armory / Leaderboard / Settings) -->
<div id="generic-modal" class="scrim" hidden>
  <section class="dialog">
    <div class="dialog-head">
      <h2 id="gm-title">Armory</h2>
      <button id="gm-close" class="icon-btn quiet" aria-label="Close">${ICON.x}</button>
    </div>
    <div id="gm-body"></div>
  </section>
</div>

<!-- Auto Fullscreen Gesture Banner (when popped out via #fs=1) -->
<div id="fs-gesture-banner" hidden>
  <div class="lobby-card" style="text-align:center;max-width:400px;align-items:center;">
    <h2 class="title-lockup small" aria-label="Lasertag Simulator"><span class="tl-1" aria-hidden="true">Lasertag</span><span class="tl-2" aria-hidden="true">Simulator</span></h2>
    <p style="margin:0;color:var(--muted);font-size:13px;">Click anywhere to enter fullscreen and start audio</p>
    <button class="btn btn-primary">Enter fullscreen</button>
  </div>
</div>

<div id="toast" role="status" hidden></div>
`
