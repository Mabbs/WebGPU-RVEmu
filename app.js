/* global Terminal, RV32Machine */
'use strict';
const $ = id => document.getElementById(id);
const icons = {
  gpu:'M3 5h18v13H3zM7 9v5m3-5v5M1 3v17m6 1v-3m4 3v-3m7 3v-3 M18 11.5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0Z',
  book:'M2 5q5-2 10 1v14q-5-3-10-1ZM22 5q-5-2-10 1v14q5-3 10-1Z',
  pause:'M6 4h3v16H6zM15 4h3v16h-3z', play:'M6 4l13 8-13 8Z',
  step:'M5 5l10 7-10 7zM19 5v14', restart:'M3 11a9 9 0 1 1 2 7M3 4v7h7',
  left:'m15 6-6 6 6 6',right:'m9 6 6 6-6 6',down:'m6 9 6 6 6-6',
  bolt:'m14 2-11 12h8l-1 8 11-12h-8z',power:'M12 2v10M6 5a9 9 0 1 0 12 0',
  terminal:'m4 5 7 7-7 7m9 0h8', copy:'M9 9h12v12H9zM15 6V3H3v12h3',
  clear:'m20 3-9 9m-3-1 5 5m-6-4 3-3 5 5-5 7H2l2-6Z',
  expand:'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6',
  collapse:'M9 3v6H3m18 0h-6V3m0 18v-6h6M3 15h6v6',
  activity:'M2 12h5l3-9 4 18 3-9h5',close:'m6 6 12 12M18 6 6 18',
  chip:'M5 5h14v14H5zM9 9h6v6H9zM9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3',
  keyboard:'M2 5h20v14H2zM6 9h.1m3.9 0h.1m3.9 0h.1m3.9 0h.1M6 12h.1m3.9 0h.1m3.9 0h.1m3.9 0h.1M8 15h8',
};
function icon(el, name) {
  const fill = ['pause','play'].includes(name) ? 'fill="currentColor"' : '';
  el.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path ${fill} d="${icons[name]}"/></svg>`;
}
document.querySelectorAll('[data-icon]').forEach(el => icon(el, el.dataset.icon));

const term = new Terminal({
  fontFamily:'Jet, Consolas, monospace', fontSize:14, lineHeight:1.32, fontWeight:450,
  cursorBlink:true, cursorStyle:'block', scrollback:6000, allowTransparency:false,
  theme:{background:'#0a0b0e',foreground:'#e0e3e9',cursor:'#ff9658',cursorAccent:'#0a0b0e',
    selectionBackground:'#485267',black:'#252931',red:'#ef7977',green:'#70d6a3',yellow:'#f3c271',
    blue:'#73aaff',magenta:'#bc92f5',cyan:'#72d9e4',white:'#e3e6ed',brightGreen:'#76e6ae',brightBlue:'#87b7ff'},
});
const abi = 'zero ra sp gp tp t0 t1 t2 s0 s1 a0 a1 a2 a3 a4 a5 a6 a7 s2 s3 s4 s5 s6 s7 s8 s9 s10 s11 t3 t4 t5 t6'.split(' ');
const hex = n => n.toString(16).padStart(8,'0');
const retired = h => h[44] + h[45] * 0x100000000;
let machine, cpu = new Uint32Array(64), paused = false, inFlight = null, timer, phase = 'loading';
let ready, loggedIn, cold, tail, decoder, batch, sampleTime, lastCount, elapsed, regPage = 0;
let samples = [], notice;
const commands = Array.from($('commands').querySelectorAll('button'));

function toast(message) {
  clearTimeout(notice);
  $('toast').textContent = message;
  $('toast').hidden = false;
  notice = setTimeout(() => $('toast').hidden = true, 2400);
}

function fit() {
  const el = $('terminal');
  const fontSize = el.clientWidth < 490 ? 11 : el.clientWidth < 730 ? 12 : el.clientWidth < 930 ? 14 : 15;
  if (term.options.fontSize !== fontSize) term.options.fontSize = fontSize;
  const box = el.querySelector('.xterm-screen')?.getBoundingClientRect();
  if (!box?.width || !box.height) return;
  const cols = Math.max(20, Math.floor((el.clientWidth - 12) * term.cols / box.width));
  const rows = Math.max(4, Math.floor(el.clientHeight * term.rows / box.height));
  term.resize(cols,rows);
  $('geometry').textContent = `${cols} × ${rows}`;
}

function updateControls() {
  const active = phase === 'running' || phase === 'booting';
  const state = active && paused ? 'paused' : phase;
  const names = {running:'运行中',paused:'已暂停',booting:cold?'引导中':'恢复中',loading:'准备中',off:'已关机',error:'运行异常'};
  $('status').dataset.phase = state;
  $('status').textContent = names[state];
  $('toggle').disabled = !active;
  $('toggle').querySelector('span').textContent = paused ? '继续' : '暂停';
  icon($('toggle').querySelector('i'),paused?'play':'pause');
  $('step').disabled = !active || !paused || !!inFlight;
  $('restart').disabled = !machine || phase === 'loading';
  for (const btn of commands) btn.disabled = !ready || !active || paused;
}

function registers(reset = false) {
  if (reset) {
    $('page').textContent = `${regPage+1} / 2`;
    $('regs').replaceChildren();
    for (let r = 16 * regPage; r < 16 * (regPage+1); r++) {
      const cell = document.createElement('div');
      cell.append(abi[r],document.createElement('strong'));
      $('regs').append(cell);
    }
  }
  Array.from($('regs').children).forEach((cell,i) => {
    const r = regPage*16+i, value = hex(cpu[r]);
    cell.classList.toggle('changed',!reset && cell.lastChild.textContent !== value);
    cell.lastChild.textContent = value;
    cell.title = `x${r} · ${abi[r]}  /  ${cpu[r]} (u32)  /  ${cpu[r]|0} (i32)`;
  });
}

function plot() {
  const peak = Math.max(0.12,...samples.map(s=>s.speed)) * 1.1;
  const span = Math.min(30000, Math.max(2000, Math.ceil(elapsed / 2000)*2000));
  const ticks = document.querySelector('.ticks');
  ticks.firstElementChild.textContent = `−${span/1000} s`;
  ticks.children[1].textContent = `−${span/2000} s`;
  const points = samples.map(({t,speed}) => [Math.max(0,318-(elapsed-t)*318/span),63-speed/peak*58]);
  const [x,y] = points.at(-1) || [318,63];
  const line = points.map(([a,b],i) => `${i?'L':'M'}${a.toFixed(2)} ${b.toFixed(2)}`).join('');
  $('trace').setAttribute('d',line);
  $('area').setAttribute('d',line ? `${line} L${x} 65 H${points[0][0]} Z` : '');
  $('tip').setAttribute('cy',y);
}

function render(sample = false) {
  const now = performance.now(), count = retired(cpu);
  if (sample) {
    const dt = now - sampleTime;
    if (dt > 0) {
      elapsed += dt;
      const speed = (count-lastCount) / (dt*1000);
      samples.push({t:elapsed,speed});
      while (samples.length>1 && samples[0].t < elapsed-30000) samples.shift();
      $('rate').textContent = speed.toFixed(2);
      plot();
    }
    sampleTime = now; lastCount = count;
  }
  const seconds = Math.floor(elapsed/1000);
  $('duration').textContent = [Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60].map(v=>String(v).padStart(2,'0')).join(':');
  $('count').textContent = count.toLocaleString('en-US');
  $('pc').textContent = '0x'+hex(cpu[32]);
  $('priv').textContent = cpu[33] === 3 ? 'M · Machine' : 'U · User';
  registers();
}

function fail(error) {
  clearTimeout(timer);
  phase = 'error'; paused = false;
  $('loading').hidden = false;
  $('loading').querySelector('.loader').hidden = true;
  $('loading').querySelector('span').textContent = error.message || String(error);
  $('boot-source').textContent = '模拟器已停止';
  updateControls();
  console.error(error);
}

function serial(bytes) {
  const text = decoder.decode(bytes,{stream:true});
  term.write(text);
  tail = (tail + text).slice(-512);
  if (cold && !loggedIn && tail.endsWith('buildroot login: ')) {
    loggedIn = true;
    machine.send('root\r');
  }
  if (!ready && loggedIn && tail.endsWith('# ')) {
    ready = true; phase = 'running'; updateControls();
  }
}

// Avoid executing a long uninterruptible shader on slow adapters. Stop after
// each WFI and let the GPU jump to the next timer event in the next dispatch.
async function tick(single = false) {
  if (inFlight || (paused && !single) || !['running','booting'].includes(phase)) return;
  clearTimeout(timer);
  const start = performance.now();
  try {
    inFlight = machine.step(single ? 1 : batch);
    if (single) updateControls();
    const result = await inFlight;
    inFlight = null;
    if (phase === 'loading' || phase === 'error') return;
    cpu = result.cpu;
    if (result.output.length) serial(result.output);
    const end = performance.now();
    if (!single && !cpu[50]) {
      const factor = Math.max(.5, Math.min(1.5, 160 / Math.max(.1, end - start)));
      batch = Math.max(16384, Math.min(65536, Math.round(batch * (.5 + factor * .5))));
    }
    if (cpu[51]) {
      if (cpu[51] === 0x7777) { await boot(true); return; }
      if (cpu[51] !== 0x5555) throw new Error(`未处理的异常：mcause=${cpu[39]}，mepc=0x${hex(cpu[38])}，mtval=0x${hex(cpu[40])}`);
      phase = 'off'; paused = false; updateControls(); render(); $('rate').textContent='0.00'; return;
    }
    if (paused) { render(); updateControls(); return; }
    if (end-sampleTime >= 250) render(true);
    if (cpu[50] && !machine.pending.length) timer = setTimeout(tick, 9);
    else void tick();
  } catch (error) { inFlight = null; fail(error); }
}

async function boot(fromKernel) {
  clearTimeout(timer);
  cold = fromKernel; ready = false; paused = false; loggedIn = !cold;
  phase = 'loading'; tail = ''; decoder = new TextDecoder(); batch = 32768;
  updateControls();
  $('loading').hidden = false;
  $('loading').querySelector('.loader').hidden = false;
  $('loading').querySelector('span').textContent = cold ? '正在加载 Linux 内核…' : '正在恢复 GPU 内存快照…';
  try {
    if (inFlight) await inFlight;
    cpu = cold ? await machine.boot() : await machine.restore();
    term.reset(); term.clear();
    fit();
    $('loading').hidden = true;
    $('boot-source').textContent = cold ? '内核冷启动 · 自动登录 root' : '快速启动 · 已恢复 Shell 快照';
    icon($('boot-icon'),cold?'power':'bolt');
    if (!cold) machine.send(term.cols >= 49 ? '\x0crvinfo\r' : '\x0cuname -srm\r');
    elapsed = 0; lastCount = retired(cpu); sampleTime = performance.now();
    samples = [{t:0,speed:0}]; $('rate').textContent = '0.00';
    regPage = 0; registers(true); render(); plot();
    phase = 'booting'; updateControls();
    if (matchMedia('(pointer:fine)').matches) term.focus();
    void tick();
  } catch (error) { fail(error); }
}

function send(data) {
  if (!machine || !['running','booting'].includes(phase)) return;
  if (paused) { toast('请先继续运行虚拟机'); return; }
  if (!ready && data !== '\x03') { toast('正在启动，请等待 Shell 提示符'); return; }
  machine.send(data);
  term.scrollToBottom();
  void tick();
}
term.onData(send);
for (const btn of commands) btn.onclick = () => { send(btn.textContent+'\r');term.focus(); };
$('toggle').onclick = () => {
  paused = !paused;
  if (paused) {
    clearTimeout(timer);
    render(true); $('rate').textContent = '0.00';
  } else {
    sampleTime = performance.now(); lastCount = retired(cpu);
    term.focus(); void tick();
  }
  updateControls();
};
$('step').onclick = () => tick(true);
$('prev').onclick = $('next').onclick = () => { regPage ^= 1; registers(true); };
function menu(show) {
  $('choices').hidden = !show;
  $('restart').setAttribute('aria-expanded',String(show));
}
$('restart').onclick = () => menu($('choices').hidden);
document.querySelectorAll('[data-boot]').forEach(btn=>btn.onclick=()=>{
  menu(false); void boot(btn.dataset.boot === 'cold');
});
document.addEventListener('click',e=>{ if(!e.target.closest('.restart-box')) menu(false); });
$('help').onclick = () => $('guide').showModal();
$('close').onclick = () => $('guide').close();
$('guide').onclick = e => { if(e.target === $('guide')) $('guide').close(); };
$('guide').onclose = () => term.focus();
$('copy').onclick = async () => {
  const b = term.buffer.active;
  const text = term.getSelection() || Array.from({length:b.length},(_,i)=>b.getLine(i).translateToString(true)).join('\n').trimEnd();
  try { await navigator.clipboard.writeText(text); toast('终端内容已复制'); }
  catch { toast('无法访问剪贴板，请检查浏览器的剪贴板权限'); }
};
$('clear').onclick = () => { term.clear();term.focus(); };
$('expand').onclick = () => {
  const expanded = $('console').classList.toggle('expanded');
  icon($('expand').querySelector('i'),expanded?'collapse':'expand');
  $('expand').title = expanded ? '退出展开 (Esc)' : '展开终端';
  $('expand').setAttribute('aria-label',$('expand').title);
  term.focus();
};
document.addEventListener('keydown',e=>{
  if (e.key !== 'Escape' || $('guide').open) return;
  if (!$('choices').hidden) {menu(false);$('restart').focus();}
  else if ($('console').classList.contains('expanded')) {e.preventDefault(); e.stopPropagation();$('expand').click();}
},true);
term.attachCustomKeyEventHandler(e=>{
  if (e.ctrlKey && e.shiftKey && e.code === 'KeyC') {
    if(e.type === 'keydown') $('copy').click();
    return false;
  }
  return true;
});

async function start() {
  registers(true);
  await document.fonts.load('450 14px Jet');
  term.open($('terminal')); fit();
  new ResizeObserver(fit).observe($('terminal'));
  machine = await RV32Machine.create(fail);
  const {vendor,architecture,isFallbackAdapter} = machine.info;
  const vendors = {nvidia:'NVIDIA',amd:'AMD',intel:'Intel',apple:'Apple',qualcomm:'Qualcomm'};
  $('adapter').textContent = [vendors[vendor] || vendor, architecture?.replace(/^./,s=>s.toUpperCase()),isFallbackAdapter?'软件适配器':''].filter(Boolean).join(' ');
  await boot(new URLSearchParams(location.search).get('boot') === 'cold');
}
start().catch(fail);
