// Radio panel: transcript, readback choices, pilot requests, typed / spoken replies, quick tuning,
// plus ATC / pilot voices (Web Speech API) with a squelch click (Web Audio). Everything is spoken in Mandarin
// (mandarin.js turns the FAA English into Chinese radio wording); the log shows the Mandarin line with the
// standard English wording under it, so the real phraseology is still there to learn from.
import { freqText, checkReadback } from './phrase.js';
import { toMandarin, pickZhVoices, stationZh } from './mandarin.js';

export class Radio {
  constructor(atc) {
    this.atc = atc; this.g = atc.g;
    this.el = document.getElementById('radio');
    this.queue = []; this.busy = false; this.voiceOn = localStorage.getItem('cleared.voice') !== '0'; this.pilotVoiceOn = true;
    this.sel = 0;
    this.build();
    this.pickVoices();
    if (window.speechSynthesis) speechSynthesis.onvoiceschanged = () => this.pickVoices();
  }
  build() {
    const el = this.el;
    el.innerHTML = `
      <div class="rd-head"><span class="rd-freq">---</span><span class="rd-st"></span>
        <button class="rd-btn rd-voice" title="语音开/关">🔊</button><button class="rd-btn rd-close" title="关闭（空格）">×</button></div>
      <div class="rd-hint"></div>
      <div class="rd-log"></div>
      <div class="rd-opts"></div>
      <div class="rd-input"><input type="text" placeholder="也可以直接输入英文复诵 / 呼叫，回车发送"><button class="rd-btn rd-mic" title="按住说话（英文）">🎤</button><button class="rd-btn rd-send">发送</button></div>
      <div class="rd-tune"></div>`;
    this.$ = s => el.querySelector(s);
    this.$('.rd-close').onclick = () => this.show(false);
    this.$('.rd-voice').onclick = () => { this.voiceOn = !this.voiceOn; localStorage.setItem('cleared.voice', this.voiceOn ? '1' : '0'); this.$('.rd-voice').textContent = this.voiceOn ? '🔊' : '🔇'; if (!this.voiceOn) speechSynthesis?.cancel(); };
    this.$('.rd-voice').textContent = this.voiceOn ? '🔊' : '🔇';
    const inp = this.$('.rd-input input');
    inp.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter' && inp.value.trim()) { this.atc.pilotFreeText(inp.value.trim()); inp.value = ''; } if (e.key === 'Escape') inp.blur(); });
    this.$('.rd-send').onclick = () => { if (inp.value.trim()) { this.atc.pilotFreeText(inp.value.trim()); inp.value = ''; } };
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    const mic = this.$('.rd-mic');
    if (!SR) mic.style.display = 'none';
    else {
      mic.onpointerdown = () => {
        try {
          const r = this.rec = new SR(); r.lang = 'en-US'; r.interimResults = false; r.maxAlternatives = 3;
          r.onresult = ev => { const alts = [...ev.results[0]].map(x => x.transcript); this.atc.pilotFreeText(alts[0], alts); };
          r.onerror = ev => this.g.hud.toast('语音识别：' + ev.error, 'warn');
          r.start(); mic.classList.add('on');
        } catch (e) { this.g.hud.toast('语音识别不可用：' + e.message, 'warn'); }
      };
      const stop = () => { mic.classList.remove('on'); try { this.rec?.stop(); } catch (e) { /* ignore */ } };
      mic.onpointerup = stop; mic.onpointerleave = stop;
    }
    this.el.addEventListener('pointerdown', e => e.stopPropagation());
    this.el.addEventListener('wheel', e => e.stopPropagation());
  }
  show(v = !this.el.classList.contains('show')) { this.el.classList.toggle('show', v); this.shown = v; if (v) this.refresh(); }
  get open() { return this.el.classList.contains('show'); }

  pickVoices() {
    const v = pickZhVoices();
    this.atcVoice = v.atc; this.pilotVoice = v.pilot; this.zhVoice = v.has;
  }
  click(kind) {
    try {
      this.actx ||= new (window.AudioContext || window.webkitAudioContext)();
      const a = this.actx; if (a.state === 'suspended') a.resume();
      const len = kind === 'end' ? 0.16 : 0.07, buf = a.createBuffer(1, Math.floor(a.sampleRate * len), a.sampleRate), d = buf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length) * 0.5;
      const src = a.createBufferSource(); src.buffer = buf;
      const bp = a.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1800; bp.Q.value = 0.8;
      const gn = a.createGain(); gn.gain.value = kind === 'end' ? 0.22 : 0.12;
      src.connect(bp).connect(gn).connect(a.destination); src.start();
    } catch (e) { /* audio not available */ }
  }

  // ---------------------------------------------------------------- transmissions
  // m: {who: 'atc'|'me'|'ai'|'aiatc'|'gnd'|'sys', station, f (freq), en, zh, say, cb, heard}
  tx(m) { if (m.who !== 'sys' && m.en) m.zhTx = this.zh(m.en); this.queue.push(m); this.pump(); }
  zh(en) { return toMandarin(en, { aptZh: this.atc.aptZh }); }
  pump() {
    if (this.busy || !this.queue.length) return;
    const m = this.queue.shift();
    this.busy = true;
    const heard = m.who === 'sys' || m.who === 'me' || m.f == null || Math.abs((this.atc.s.com1.act || 0) - m.f) < 0.004 || this.atc.controllerOnly;
    m.heard = heard;
    this.atc.log.push({ ...m, t: this.g.simT });
    if (this.atc.log.length > 120) this.atc.log.shift();
    this.refresh();
    const done = () => { this.busy = false; clearTimeout(this.to); m.cb?.(heard); setTimeout(() => this.pump(), this.fast ? 20 : 350); };
    const text = m.zhTx?.[1] || m.say || m.en;
    const isPilot = m.who === 'me' || m.who === 'ai';
    const speak = !this.fast && heard && this.voiceOn && window.speechSynthesis && text && m.who !== 'sys' && (!isPilot || this.pilotVoiceOn) && (m.who !== 'ai' || this.queue.length < 3);
    const est = (900 + (text || '').replace(/[\u4e00-\u9fff]/g, '').length * 62 + ((text || '').match(/[\u4e00-\u9fff]/g) || []).length * 190) * (this.fast ? 0.03 : 1);
    if (speak && !this.zhVoice && !this.warnedVoice && speechSynthesis.getVoices().length) { this.warnedVoice = true; this.g.hud.toast('这台电脑的浏览器里没有找到普通话语音，无线电可能读不出来。可以在系统设置 → 辅助功能 → 朗读内容 里添加“中文（中国大陆）”语音。', 'warn', 9000); }
    if (speak) {
      try {
        const u = new SpeechSynthesisUtterance(text);
        const v = isPilot ? this.pilotVoice : this.atcVoice, same = this.pilotVoice === this.atcVoice;
        u.lang = 'zh-CN'; u.rate = isPilot ? 1.05 : 1.12; u.pitch = isPilot ? (m.who === 'ai' ? 0.8 : same ? 0.88 : 1.0) : 1.0; u.volume = 0.95;
        if (v) u.voice = v;
        u.onend = () => { this.click('end'); done(); }; u.onerror = () => done();
        this.click('start'); speechSynthesis.speak(u);
        this.to = setTimeout(done, est * 2 + 4000);
      } catch (e) { this.to = setTimeout(done, est); }
    } else this.to = setTimeout(done, m.who === 'sys' ? 50 : heard ? est * 0.7 : this.fast ? 10 : 200);
  }
  clearQueue() { this.queue = []; try { speechSynthesis?.cancel(); } catch (e) { /* ignore */ } this.busy = false; }

  // ---------------------------------------------------------------- panel content
  refresh() {
    if (!this.open && !this.atc.controllerOnly) return;
    const atc = this.atc, s = atc.s;
    const st = atc.stationAt(s.com1.act);
    // only touch the DOM when something changed (rebuilding buttons under the mouse would eat clicks)
    this.cache ||= {};
    const set = (sel, html, after) => { if (this.cache[sel] === html) return false; this.cache[sel] = html; this.$(sel).innerHTML = html; after?.(); return true; };
    set('.rd-freq', freqText(s.com1.act));
    set('.rd-st', st ? `${st.name}<small>${st.zh}</small>` : '<small>（此频率无人值守）</small>');
    const hint = atc.hint();
    set('.rd-hint', hint ? `<div class="rd-hint-t">${hint}</div>` : '');
    // log (last 14)
    const log = atc.log.filter(m => !(m.who === 'ai' || m.who === 'aiatc') || m.heard).slice(-14);
    const logHtml = log.map(m => {
      const cls = m.who === 'me' ? 'me' : m.who === 'sys' ? 'sys' : (m.who === 'ai' || m.who === 'aiatc') ? 'ai' : 'atc';
      const who = m.who === 'me' ? '我' : m.who === 'sys' ? '' : m.who === 'ai' ? (m.call ? this.zh(m.call)[0] : '') : (m.station ? stationZh(m.station) : 'ATC');
      const main = m.zhTx?.[0] || m.en || '', en = m.zhTx && m.en && m.zhTx[0] !== m.en ? `<small>${m.en}</small>` : '';
      return `<div class="rd-m ${cls}${m.heard === false ? ' missed' : ''}">${who ? `<b>${who}</b> ` : ''}${main}${en}${m.zh ? `<i>${m.zh}</i>` : ''}${m.heard === false ? '<i class="warn">（你不在这个频率上，没有听到）</i>' : ''}</div>`;
    }).join('');
    set('.rd-log', logHtml, () => { const lg = this.$('.rd-log'); lg.scrollTop = lg.scrollHeight; });
    // options: readback choices first, then requests
    const opts = atc.options();
    this.opts = opts;
    if (this.sel >= opts.length) this.sel = 0;
    // beginner lessons: the right readback is marked and picked in advance
    const coach = !!this.g.coach?.on, okI = opts.findIndex(o => o.kind === 'rb' && o.ok);
    const sig = opts.map(o => o.label + o.en).join('|');
    if (coach && okI >= 0 && this.optSig !== sig) this.sel = okI;
    this.optSig = sig;
    set('.rd-opts', opts.length ? opts.map((o, i) => `<button class="rd-opt${i === this.sel ? ' sel' : ''} k-${o.kind}${coach && i === okI ? ' right' : ''}" data-i="${i}"><span>${o.label}${coach && i === okI ? '<b class="rd-ok">✓ 正确答案</b>' : ''}</span>${o.en ? `<em>${this.zh(o.en)[0]}</em><small>${o.en}</small>` : ''}</button>`).join('') : '<div class="rd-none">（现在没有需要说的。等待管制员，或按提示操作。）</div>',
      () => this.$('.rd-opts').querySelectorAll('.rd-opt').forEach(b => { b.onclick = () => this.choose(+b.dataset.i); }));
    // quick tune
    const sts = atc.stationList();
    const tuned = set('.rd-tune', '<span>调备用频率：</span>' + sts.map(x => `<button class="rd-tn${Math.abs(x.f - s.com1.act) < 0.004 ? ' act' : Math.abs(x.f - s.com1.stby) < 0.004 ? ' stby' : ''}" data-f="${x.f}" title="${x.name}">${x.short} ${freqText(x.f)}</button>`).join('') + '<button class="rd-tn swap" title="交换使用/备用频率（驾驶舱 ⇆ 按钮）">⇆</button>');
    if (tuned) this.$('.rd-tune').querySelectorAll('.rd-tn').forEach(b => {
      b.onclick = () => {
        if (b.classList.contains('swap')) { const t = s.com1.act; s.com1.act = s.com1.stby; s.com1.stby = t; atc.onTune('com1', s.com1.act); }
        else { s.com1.stby = +b.dataset.f; this.g.hud.toast('备用频率 ' + freqText(s.com1.stby) + '，按 ⇆ 切换为使用频率', '', 2200); }
        this.refresh();
      };
    });
  }
  choose(i) {
    const o = this.opts?.[i]; if (!o) return;
    this.sel = 0;
    o.act();
    this.refresh();
  }
  key(ev) {
    if (!this.open) return false;
    if (ev.code === 'Tab') { this.sel = (this.sel + 1) % Math.max(1, this.opts?.length || 1); this.refresh(); return true; }
    if (ev.code === 'Enter' || ev.code === 'NumpadEnter') { this.choose(this.sel); return true; }
    return false;
  }
}
export { checkReadback };
