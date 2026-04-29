/* ═══════════════════════════════════════════════════════════════
   ESP32 CONTROL PANEL — JavaScript
   Add this to the bottom of hydratrack.js  (or include separately)

   Functions:
     openESP32Modal()         — opens the control panel
     closeESP32Modal()        — closes it
     esp32ShowTab(tab)        — switches Camera/Preview/Schedule/Log
     esp32PanelRefresh()      — pings device, refreshes IP + status
     esp32ApplyCamera()       — sends all camera params to ESP32
     esp32ResetCamera()       — resets sliders to defaults
     esp32ManualCapture()     — takes a snapshot NOW
     esp32StartStream()       — starts MJPEG live stream
     esp32StopStream()        — stops stream
     esp32Reboot()            — sends reboot command
     esp32BuildSchedule()     — renders today's 12-capture timeline
     _esp32Log(msg, type)     — appends to activity log
   ═══════════════════════════════════════════════════════════════ */

/* ── State ── */
let _esp32 = {
  ip:      null,
  online:  false,
  tab:     'camera',
  lastBlob: null,
};

/* ── Open / Close ── */
function openESP32Modal() {
  document.getElementById('esp32Modal').style.display = 'flex';
  esp32ShowTab('camera');
  esp32PanelRefresh();
  esp32BuildSchedule();
  _esp32Log('Panel opened', 'inf');
}
function closeESP32Modal() {
  esp32StopStream();
  document.getElementById('esp32Modal').style.display = 'none';
}

/* ── Tab switching ── */
function esp32ShowTab(tab) {
  ['camera','preview','schedule','log'].forEach(t => {
    const content = document.getElementById('esp32TabContent-' + t);
    const btn     = document.getElementById('esp32Tab' + t.charAt(0).toUpperCase() + t.slice(1));
    if (!content || !btn) return;
    const active = (t === tab);
    content.style.display = active ? 'block' : 'none';
    btn.style.borderBottomColor  = active ? 'var(--cyan,#38bdf8)' : 'transparent';
    btn.style.color              = active ? 'var(--cyan,#38bdf8)' : 'var(--text-muted,#64748b)';
  });
  _esp32.tab = tab;
  // Auto-start live stream when switching to Preview tab if device is online
  if (tab === 'preview' && _esp32.online && _esp32.ip) {
    const img = document.getElementById('esp32PreviewImg');
    const isStreaming = img && img.src && img.src.includes('/stream');
    if (!isStreaming) {
      setTimeout(() => esp32StartStream(), 300);
    }
  }
  // Reset stream status when leaving preview
  if (tab !== 'preview') {
    esp32StopStream();
  }
}

/* ── Logging ── */
function _esp32Log(msg, type = 'inf') {
  const box  = document.getElementById('esp32ActivityLog');
  const cam  = document.getElementById('esp32CamLog');
  const ts   = new Date().toLocaleTimeString('en-PH', {
    timeZone: 'Asia/Manila', hour12: false
  });
  const colors = { ok:'#4ade80', err:'#f87171', inf:'#38bdf8', warn:'#fbbf24' };
  const line = `<span style="color:${colors[type]||'#64748b'}">[${ts}] ${msg}\n</span>`;
  if (box) { box.innerHTML += line; box.scrollTop = box.scrollHeight; }
  if (cam && ['ok','err','warn'].includes(type)) {
    cam.innerHTML += line; cam.scrollTop = cam.scrollHeight;
  }
}

/* ── Refresh: use IP from Device Settings field (direct IP-based, no AI storage) ── */
async function esp32PanelRefresh() {
  const ipEl  = document.getElementById('esp32ModalIp');
  const stEl  = document.getElementById('esp32ModalStatus');
  if (ipEl) ipEl.textContent = '…';
  if (stEl) { stEl.textContent = 'Checking…'; stEl.style.color = ''; }

  // Priority 1: Use IP already configured in buildingIPs (from Device Settings)
  let ip = buildingIPs['A'] || '';

  // Priority 2: Read from Device Settings input field directly
  if (!ip) {
    const inp = document.getElementById('esp32IpInputA');
    if (inp && inp.value.trim()) ip = inp.value.trim();
  }

  // Priority 3: Ask Railway DB (fallback only)
  if (!ip) {
    try {
      const res = await apiFetch('/api/esp32/current-ip?submeter_id=1');
      if (res.ok) {
        const d = await res.json();
        if (d.ip) ip = d.ip;
      }
    } catch (e) { /* ignore */ }
  }

  if (!ip) {
    if (ipEl) ipEl.textContent = '—';
    if (stEl) { stEl.textContent = '⚠ No IP — set it in Device Settings'; stEl.style.color = 'var(--gold,#fbbf24)'; }
    _esp32Log('No IP configured. Go to Device Settings and enter the ESP32 IP address.', 'warn');
    return;
  }

  // Update state and display
  _esp32.ip = ip;
  buildingIPs['A'] = ip;
  if (ipEl) ipEl.textContent = ip;

  // Ping device via Railway proxy
  try {
    const res2 = await apiFetch(`/api/esp32/device-status?submeter_id=1`);
    if (res2.ok) {
      const d2 = await res2.json();
      _esp32.online = d2.online;
      if (stEl) {
        stEl.textContent = d2.online
          ? '🟢 Online' + (d2.meter_value ? '  |  Meter: ' + d2.meter_value : '')
          : '🔴 Offline';
        stEl.style.color = d2.online ? 'var(--green,#4ade80)' : 'var(--red,#f87171)';
      }
      _esp32Log(d2.online ? `Device online at ${ip} ✓` : `Device offline at ${ip}`,
                d2.online ? 'ok' : 'warn');
    }
  } catch (e) {
    if (stEl) { stEl.textContent = '🔴 Offline'; stEl.style.color = 'var(--red,#f87171)'; }
    _esp32Log('Status check failed: ' + e.message, 'err');
  }
}

/* ── Apply camera settings ── */
async function esp32ApplyCamera() {
  if (!_esp32.ip) {
    await esp32PanelRefresh();
    if (!_esp32.ip) { _esp32Log('No ESP32 IP — device not registered', 'err'); return; }
  }

  const params = {
    quality:        document.getElementById('camQ').value,
    brightness:     document.getElementById('camBr').value,
    contrast:       document.getElementById('camCo').value,
    saturation:     document.getElementById('camSa').value,
    sharpness:      document.getElementById('camSh').value,
    gainceiling:    document.getElementById('camGain').value,
    wb_mode:        document.getElementById('camWB').value,
    special_effect: document.getElementById('camFX').value,
    framesize:      document.getElementById('camFS').value,
    led_intensity:  document.getElementById('camLed').value,
    aec:            document.getElementById('camAEC').checked ? 1 : 0,
    agc:            document.getElementById('camAGC').checked ? 1 : 0,
    hmirror:        document.getElementById('camHM').checked  ? 1 : 0,
    vflip:          document.getElementById('camVF').checked  ? 1 : 0,
    awb:            document.getElementById('camAWB').checked ? 1 : 0,
    aec2:           document.getElementById('camAEC2').checked ? 1 : 0,
  };

  _esp32Log(`Sending ${Object.keys(params).length} camera params to ${_esp32.ip}…`, 'inf');

  try {
    // Use the Railway batch proxy so it works from any network
    const res = await apiFetch('/api/proxy/cam/batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ip: _esp32.ip, params }),
    });
    const d = await res.json();
    if (res.ok || res.status === 207) {
      _esp32Log(
        `Applied: ${d.ok_count}/${d.total} params OK${d.failed && Object.keys(d.failed).length ? '  Failed: '+Object.keys(d.failed).join(', ') : ''}`,
        d.failed && Object.keys(d.failed).length ? 'warn' : 'ok'
      );
    } else {
      _esp32Log('Apply failed: ' + (d.error || res.status), 'err');
    }
  } catch (e) {
    _esp32Log('Apply error: ' + e.message, 'err');
  }
}

/* ── Reset camera to defaults ── */
function esp32ResetCamera() {
  const defs = {
    camQ:10, camBr:0, camCo:0, camSa:0, camSh:0, camLed:0,
  };
  Object.entries(defs).forEach(([id, v]) => {
    const el = document.getElementById(id);
    if (el) { el.value = v; }
    const vEl = document.getElementById(id + 'V');
    if (vEl) vEl.textContent = v;
  });
  document.getElementById('camFS').value   = '6';
  document.getElementById('camGain').value = '2';
  document.getElementById('camWB').value   = '0';
  document.getElementById('camFX').value   = '0';
  document.getElementById('camAEC').checked  = true;
  document.getElementById('camAGC').checked  = true;
  document.getElementById('camHM').checked   = false;
  document.getElementById('camVF').checked   = false;
  document.getElementById('camAWB').checked  = true;
  document.getElementById('camAEC2').checked = true;
  _esp32Log('Camera settings reset to defaults', 'warn');
}

/* ── Manual Capture ── */
async function esp32ManualCapture() {
  if (!_esp32.ip) {
    await esp32PanelRefresh();
    if (!_esp32.ip) { _esp32Log('No ESP32 IP', 'err'); return; }
  }
  _esp32Log('Taking snapshot…', 'inf');
  try {
    const url = `/api/proxy/capture?ip=${_esp32.ip}&t=${Date.now()}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(12000) });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    _esp32.lastBlob = await res.blob();
    const burl = URL.createObjectURL(_esp32.lastBlob);

    // Show in preview tab
    const img = document.getElementById('esp32PreviewImg');
    const ph  = document.getElementById('esp32PreviewPh');
    if (img) { img.src = burl; img.style.display = 'block'; }
    if (ph)  { ph.style.display = 'none'; }
    const ts = document.getElementById('esp32PreviewTs');
    if (ts) ts.textContent = new Date().toLocaleTimeString('en-PH', { timeZone:'Asia/Manila' });

    // Also update main dashboard capture image
    const mainImg = document.getElementById('captureImg');
    const mainPh  = document.getElementById('capturePlaceholder');
    if (mainImg) { mainImg.src = burl; mainImg.style.display = 'block'; }
    if (mainPh)  { mainPh.style.display = 'none'; }

    _esp32Log(`Snapshot OK — ${(_esp32.lastBlob.size/1024).toFixed(1)} KB`, 'ok');
    setTimeout(() => URL.revokeObjectURL(burl), 120000);
  } catch (e) {
    _esp32Log('Snapshot failed: ' + e.message, 'err');
  }
}

/* ── Stream ── */
function _esp32SetStreamStatus(state) {
  // state: 'idle' | 'connecting' | 'live' | 'error'
  const dot  = document.getElementById('esp32StreamDot');
  const txt  = document.getElementById('esp32StreamStatusTxt');
  const badge = document.getElementById('esp32LiveBadge');
  const btn  = document.getElementById('esp32BtnStream');
  const configs = {
    idle:       { color:'#64748b', label:'Idle — press Live Stream to start',          badge:false },
    connecting: { color:'#fbbf24', label:'Connecting to ESP32…',                        badge:false },
    live:       { color:'#4ade80', label:'🟢 Live stream active',                       badge:true  },
    error:      { color:'#f87171', label:'⚠ Stream unavailable — check device network', badge:false },
  };
  const cfg = configs[state] || configs.idle;
  if (dot)   dot.style.background = cfg.color;
  if (txt)   { txt.textContent = cfg.label; txt.style.color = cfg.color; }
  if (badge) badge.style.display = cfg.badge ? 'block' : 'none';
  if (btn)   btn.style.opacity = (state === 'live') ? '0.5' : '1';
}

function esp32StartStream() {
  if (!_esp32.ip) { _esp32Log('No IP — open Device Settings and enter the ESP32 IP first', 'err'); return; }
  const img = document.getElementById('esp32PreviewImg');
  const ph  = document.getElementById('esp32PreviewPh');
  _esp32SetStreamStatus('connecting');
  // Use port 81 for MJPEG stream (AI-on-the-Edge default)
  const streamUrl = `/api/proxy/stream?ip=${_esp32.ip}&port=81&t=${Date.now()}`;
  if (img) {
    img.onload = () => {
      _esp32SetStreamStatus('live');
      _esp32Log('Stream live ✓', 'ok');
    };
    img.onerror = () => {
      _esp32Log('Proxy stream failed — trying direct connection…', 'warn');
      _esp32SetStreamStatus('connecting');
      img.onerror = () => {
        _esp32SetStreamStatus('error');
        _esp32Log('Stream unavailable — ESP32 offline or different network', 'err');
        img.style.display = 'none';
        if (ph) { ph.style.display = 'flex'; document.getElementById('esp32PreviewPhText').innerHTML = '⚠ Stream unavailable<br><span style="font-size:10px;opacity:.7;">ESP32 may be on a different network</span>'; }
      };
      img.src = `http://${_esp32.ip}:81/stream?t=${Date.now()}`;
    };
    img.src = streamUrl;
    img.style.display = 'block';
  }
  if (ph) ph.style.display = 'none';
  _esp32Log(`Stream → ${streamUrl}`, 'inf');
}

function esp32StopStream() {
  const img = document.getElementById('esp32PreviewImg');
  if (img) {
    img.onload = null; img.onerror = null;
    if (img.src && img.src.includes('/stream')) {
      img.src = '';
      img.style.display = 'none';
      const ph = document.getElementById('esp32PreviewPh');
      if (ph) { ph.style.display = 'flex'; document.getElementById('esp32PreviewPhText').innerHTML = 'Press <strong style="color:var(--cyan,#38bdf8);">Live Stream</strong> to start viewing'; }
      _esp32Log('Stream stopped', 'warn');
    }
  }
  _esp32SetStreamStatus('idle');
}

/* ── Reboot ── */
async function esp32Reboot() {
  if (!_esp32.ip) { _esp32Log('No IP', 'err'); return; }
  if (!confirm('Reboot the ESP32? It will be offline for ~30 seconds.')) return;
  try {
    await fetch(`/api/proxy/edge/reboot?ip=${_esp32.ip}`, { signal: AbortSignal.timeout(5000) });
    _esp32Log('Reboot command sent — device will reconnect in ~30s', 'warn');
    const stEl = document.getElementById('esp32ModalStatus');
    if (stEl) { stEl.textContent = '🟡 Rebooting…'; stEl.style.color='var(--gold,#fbbf24)'; }
    setTimeout(esp32PanelRefresh, 35000);
  } catch (e) {
    _esp32Log('Reboot error: ' + e.message, 'err');
  }
}

/* ── Schedule builder ── */
function esp32BuildSchedule() {
  const list = document.getElementById('esp32ScheduleList');
  if (!list) return;
  list.innerHTML = '';

  const now    = new Date();
  const phNow  = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Manila' }));
  const phHour = phNow.getHours();

  // Captures at hh:05 for each hour 12–23 (noon to 11 PM)
  for (let h = 12; h <= 23; h++) {
    const isPast   = h < phHour;
    const isCurrent = h === phHour;
    const isNext   = !isPast && !isCurrent && h === phHour + 1;

    // Build a Date for this capture slot
    const capDate = new Date(phNow);
    capDate.setHours(h, 5, 0, 0);
    const timeStr = capDate.toLocaleTimeString('en-PH', {
      timeZone: 'Asia/Manila', hour: '2-digit', minute: '2-digit', hour12: true
    });

    const card = document.createElement('div');
    card.style.cssText = [
      'padding:8px 10px;border-radius:8px;font-family:var(--font-mono,monospace)',
      'border:1px solid ' + (isCurrent ? 'rgba(56,189,248,0.4)' : isPast ? 'rgba(74,222,128,0.2)' : 'rgba(255,255,255,0.06)'),
      'background:' + (isCurrent ? 'rgba(56,189,248,0.08)' : isPast ? 'rgba(74,222,128,0.05)' : 'rgba(255,255,255,0.02)'),
    ].join(';');

    card.innerHTML = `
      <div style="font-size:9px;color:var(--text-muted,#64748b);margin-bottom:2px;">#${h-11} of 12</div>
      <div style="font-size:11px;font-weight:700;color:${isCurrent?'var(--cyan,#38bdf8)':isPast?'var(--green,#4ade80)':'var(--text,#e2e8f0)'};">
        ${timeStr}
      </div>
      <div style="font-size:9px;margin-top:2px;color:${isCurrent?'var(--cyan,#38bdf8)':isPast?'var(--green,#4ade80)':'var(--text-muted,#64748b)'};">
        ${isCurrent ? '⬤ Now' : isPast ? '✓ Done' : isNext ? '→ Next' : '—'}
      </div>`;
    list.appendChild(card);
  }
}

/* ── Auto-load IP at dashboard init ── */
(async function _autoLoadESP32IP() {
  // Step 1: Try Railway DB (only if Device Settings field is empty)
  try {
    const inpA = document.getElementById('esp32IpInputA');
    const existingIp = (inpA && inpA.value.trim()) ? inpA.value.trim() : '';
    if (!existingIp) {
      const res = await apiFetch('/api/esp32/current-ip?submeter_id=1');
      if (res.ok) {
        const d = await res.json();
        if (d.ip) {
          buildingIPs['A'] = d.ip;
          _esp32.ip = d.ip;
          if (inpA) inpA.value = d.ip;
          console.log('[ESP32] Auto-loaded IP from server:', d.ip);
        }
      }
    } else {
      // Use what's already in the Device Settings field
      buildingIPs['A'] = existingIp;
      _esp32.ip = existingIp;
      console.log('[ESP32] Using IP from Device Settings:', existingIp);
    }
  } catch (e) { /* silently skip */ }
})();
