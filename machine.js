// WebGPU owns all architectural state. The host only seeds RAM, schedules work,
// copies the mailbox and transports bytes to/from the serial terminal.
'use strict';
const RAM_BYTES = 16 * 1024 * 1024;
const RAM_BASE = 0x80000000;
const DTB_OFFSET = RAM_BYTES - 4096;
const RX = 64, TX = RX + 256, MAIL_SIZE = (TX + 4096) * 4;

async function asset(name) {
  if (window.localFiles?.[name]) {
    const b64 = window.localFiles[name];
    return Uint8Array.fromBase64 ? Uint8Array.fromBase64(b64) : Uint8Array.from(atob(b64), c => c.charCodeAt(0));
  }
  const response = await fetch(name);
  if (!response.ok) throw new Error(`${name}: HTTP ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

async function inflate(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

class RV32Machine {
  static async create(onError = console.error) {
    if (!navigator.gpu) throw new Error('需要 WebGPU。请使用新版 Chrome 或 Edge，并通过本机文件、localhost 或 HTTPS 打开。');
    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter) throw new Error('找不到可用的 WebGPU 适配器，请开启浏览器硬件加速并更新显卡驱动。');
    const device = await adapter.requestDevice();
    device.addEventListener('uncapturederror', e => onError(e.error));
    device.lost.then(info => {
      if (info.reason !== 'destroyed') onError(new Error('GPU 连接已断开，请重新加载页面。' + info.message));
    });
    const code = new TextDecoder().decode(await asset('core.wgsl'));
    const module = device.createShaderModule({label:'RV32IMA + CLINT + UART', code});
    const errors = (await module.getCompilationInfo()).messages.filter(m => m.type === 'error');
    if (errors.length) throw new Error(errors.map(m => `WGSL ${m.lineNum}:${m.linePos} ${m.message}`).join('\n'));
    const pipeline = await device.createComputePipelineAsync({layout:'auto', compute:{module,entryPoint:'run'}});
    return new RV32Machine(device, pipeline, adapter.info || {});
  }

  constructor(device, pipeline, info) {
    this.device = device;
    this.info = info;
    this.pipeline = pipeline;
    this.pending = [];
    const storage = (size, label) => device.createBuffer({label, size,
      usage:GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST});
    this.mail = storage(MAIL_SIZE, 'Hart & serial FIFOs');
    this.ram = storage(RAM_BYTES, 'Guest RAM');
    this.readback = device.createBuffer({size: MAIL_SIZE, usage:GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ});
    this.bind = device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[
      {binding:0, resource:{buffer:this.mail}}, {binding:1, resource:{buffer:this.ram}},
    ]});
  }

  reset(image, dtb, state) {
    if (image.byteLength > (dtb ? DTB_OFFSET : RAM_BYTES) || image.byteLength % 4) throw new Error('镜像尺寸不正确');
    this.pending = [];
    const h = state || new Uint32Array(64);
    if (!state) {
      h[32] = RAM_BASE;
      h[33] = 3; // M-mode. a0 = hart 0, a1 = physical address of the FDT.
      if (dtb) h[11] = RAM_BASE + DTB_OFFSET;
      h[48] = h[49] = 0xffffffff;
    }
    const encoder = this.device.createCommandEncoder();
    encoder.clearBuffer(this.ram);
    encoder.clearBuffer(this.mail);
    const q = this.device.queue;
    q.submit([encoder.finish()]);
    q.writeBuffer(this.mail, 0, h);
    q.writeBuffer(this.ram, 0, image);
    if (dtb) q.writeBuffer(this.ram, DTB_OFFSET, dtb);
    return h;
  }

  async boot() {
    const [image, dtb] = await Promise.all([asset('assets/linux.gz').then(inflate),asset('assets/virt.dtb')]);
    if (new DataView(dtb.buffer).getUint32(0) !== 0xd00dfeed || new DataView(image.buffer).getUint32(48,true) !== 0x43534952) {
      throw new Error('Linux 镜像或设备树损坏');
    }
    return this.reset(image, dtb);
  }

  async restore() {
    const data = await inflate(await asset('assets/shell.gz'));
    if (data.length !== RAM_BYTES + 256) throw new Error('快照大小不符，请从内核冷启动。');
    const h = new Uint32Array(data.buffer, 0, 64);
    if (h[0] || h[32] < RAM_BASE || h[32] >= RAM_BASE + RAM_BYTES || h[51]) throw new Error('无效快照');
    return this.reset(data.subarray(256), null, h);
  }

  async snapshot(cpu) {
    const buffer = this.device.createBuffer({size:RAM_BYTES, usage:GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ});
    const enc = this.device.createCommandEncoder();
    enc.copyBufferToBuffer(this.ram, 0, buffer, 0, RAM_BYTES);
    this.device.queue.submit([enc.finish()]);
    try {
      await buffer.mapAsync(GPUMapMode.READ);
      const stream = new Blob([cpu, buffer.getMappedRange()]).stream().pipeThrough(new CompressionStream('gzip'));
      return await new Response(stream).blob();
    } finally { buffer.destroy(); }
  }

  send(text) {
    const bytes = new TextEncoder().encode(text);
    for (const b of bytes) {
      if (this.pending.length >= 65536) break;
      this.pending.push(b);
    }
  }

  // One outstanding dispatch at a time; retain bytes until the guest reads RBR.
  async step(count) {
    const q = this.device.queue;
    const rx = this.pending.slice(0, 256);
    q.writeBuffer(this.mail, 56 * 4, new Uint32Array([count, 0, 0, rx.length]));
    if (rx.length) q.writeBuffer(this.mail, RX * 4, Uint32Array.from(rx));
    const encoder = this.device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, this.bind);
    pass.dispatchWorkgroups(1);
    pass.end();
    encoder.copyBufferToBuffer(this.mail, 0, this.readback, 0, MAIL_SIZE);
    q.submit([encoder.finish()]);
    await this.readback.mapAsync(GPUMapMode.READ);
    const data = new Uint32Array(this.readback.getMappedRange());
    const cpu = data.slice(0, 64);
    const output = Uint8Array.from(data.subarray(TX, TX + cpu[57]));
    this.readback.unmap();
    if (cpu[58]) this.pending.splice(0, cpu[58]);
    return {cpu, output};
  }
}
