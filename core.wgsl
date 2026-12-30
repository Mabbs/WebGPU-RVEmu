// One invocation = one sequential hart. The RAM buffer stays on the device.
// Scalar fields occupy words 32..63 of the host-visible mailbox (see machine.js).
struct Hart {
    x: array<u32, 32>,
    pc: u32, mode: u32, status: u32, ie: u32,
    tvec: u32, scratch: u32, epc: u32, cause: u32,
    tval: u32, reservation: u32, cycles: u32, cyclesHi: u32,
    retired: u32, retiredHi: u32, time: u32, timeHi: u32,
    cmp: u32, cmpHi: u32, sleeping: u32, stop: u32,
    lcr: u32, ier: u32, dll: u32, dlm: u32,
    budget: u32, txCount: u32, rxPos: u32, rxCount: u32,
    last: u32, msip: u32, traps: u32, reserved: u32,
}
struct Mailbox {
    cpu: Hart,
    rx: array<u32, 256>,
    tx: array<u32, 4096>,
}
@group(0) @binding(0) var<storage, read_write> io: Mailbox;
@group(0) @binding(1) var<storage, read_write> ram: array<u32>;
var<private> h: Hart;
const BASE = 0x80000000u;
const NO_TRAP = 0xffffffffu;
const UART = 0x10000000u;

fn pending() -> u32 {
    let expired = h.timeHi > h.cmpHi || (h.timeHi == h.cmpHi && h.time >= h.cmp);
    return (h.msip << 3u) | select(0u, 128u, expired);
}

fn trap(code: u32, value: u32) {
    h.cause = code;
    h.epc = h.pc;
    h.tval = value;
    h.status = ((h.status & 8u) << 4u) | (h.mode << 11u);
    h.mode = 3u;
    h.pc = h.tvec & ~3u;
    if ((h.tvec & 3u) == 1u && (code & BASE) != 0u) { h.pc += code << 2u; }
    h.traps++;
    if (h.pc == 0u) { h.stop = 1u; }
}

// 32x32 -> high word without floating point or a 64-bit shader extension.
fn mulhi(a: u32, b: u32, op: u32) -> u32 {
    let al = a & 65535u; let ah = a >> 16u;
    let bl = b & 65535u; let bh = b >> 16u;
    let t = ah * bl + ((al * bl) >> 16u);
    let p = al * bh + (t & 65535u);
    var v = ah * bh + (t >> 16u) + (p >> 16u);
    if (op != 3u && i32(a) < 0) { v -= b; }
    if (op == 1u && i32(b) < 0) { v -= a; }
    return v;
}

fn muldiv(a: u32, b: u32, op: u32) -> u32 {
    switch op {
        case 0u: { return a * b; }
        case 1u, 2u, 3u: { return mulhi(a, b, op); }
        case 4u: {
            if (b == 0u) { return 0xffffffffu; }
            if (a == BASE && b == 0xffffffffu) { return BASE; }
            return u32(i32(a) / i32(b));
        }
        case 5u: { return select(a / b, 0xffffffffu, b == 0u); }
        case 6u: {
            if (b == 0u) { return a; }
            if (a == BASE && b == 0xffffffffu) { return 0u; }
            return u32(i32(a) % i32(b));
        }
        default: { return select(a % b, a, b == 0u); }
    }
}

fn csrRead(k: u32) -> u32 {
    switch k {
        case 0x300u: { return h.status; }
        case 0x301u: { return 0x40101101u; } // RV32, U, M, I, A
        case 0x304u: { return h.ie; }
        case 0x305u: { return h.tvec; }
        case 0x340u: { return h.scratch; }
        case 0x341u: { return h.epc; }
        case 0x342u: { return h.cause; }
        case 0x343u: { return h.tval; }
        case 0x344u: { return pending(); }
        case 0xb00u, 0xc00u: { return h.cycles; }
        case 0xb80u, 0xc80u: { return h.cyclesHi; }
        case 0xc01u: { return h.time; }
        case 0xc81u: { return h.timeHi; }
        case 0xb02u, 0xc02u: { return h.retired; }
        case 0xb82u, 0xc82u: { return h.retiredHi; }
        // Single hart; no PMP restrictions, delegation or optional extensions.
        default: { return 0u; }
    }
}

fn csrWrite(k: u32, v: u32) {
    switch k {
        case 0x300u: { h.status = v & 0x1888u; }
        case 0x304u: { h.ie = v & 0x88u; }
        case 0x305u: { h.tvec = v & ~2u; }
        case 0x340u: { h.scratch = v; }
        case 0x341u: { h.epc = v & ~3u; }
        case 0x342u: { h.cause = v; }
        case 0x343u: { h.tval = v; }
        case 0xb00u: { h.cycles = v; }
        case 0xb80u: { h.cyclesHi = v; }
        case 0xb02u: { h.retired = v; }
        case 0xb82u: { h.retiredHi = v; }
        default: {}
    }
}

fn mmio(addr: u32, store: bool, v: u32) -> u32 {
    switch addr {
        case UART: {
            if ((h.lcr & 128u) != 0u) {
                if (store) { h.dll = v; }
                return h.dll;
            }
            if (store) {
                io.tx[h.txCount] = v & 255u;
                h.txCount++;
            } else if (h.rxPos < h.rxCount) {
                let ch = io.rx[h.rxPos];
                h.rxPos++;
                return ch;
            }
        }
        case 0x10000001u: {
            if ((h.lcr & 128u) != 0u) {
                if (store) { h.dlm = v; }
                return h.dlm;
            }
            if (store) { h.ier = v & 15u; }
            return h.ier;
        }
        case 0x10000002u: {
            // No external IRQ line in this FDT: Linux polls IIR, then LSR/RBR.
            if (h.rxPos < h.rxCount && (h.ier & 1u) != 0u) { return 4u; }
            if ((h.ier & 2u) != 0u) { return 2u; }
            return 1u;
        }
        case 0x10000003u: { if (store) { h.lcr = v; } return h.lcr; }
        case 0x10000005u: { return 0x60u | u32(h.rxPos < h.rxCount); }
        case 0x10000006u: { return 0xb0u; }
        case 0x11000000u: { if (store) { h.msip = v & 1u; } return h.msip; }
        case 0x11004000u: { if (store) { h.cmp = v; } return h.cmp; }
        case 0x11004004u: { if (store) { h.cmpHi = v; } return h.cmpHi; }
        case 0x1100bff8u: { if (store) { h.time = v; } return h.time; }
        case 0x1100bffcu: { if (store) { h.timeHi = v; } return h.timeHi; }
        case 0x11100000u: { if (store && (v == 0x5555u || v == 0x7777u)) { h.stop = v; } }
        default: {}
    }
    return 0u;
}

@compute @workgroup_size(1)
fn run() {
    h = io.cpu;
    let bytes = arrayLength(&ram) * 4u;
    h.txCount = 0u;
    h.rxPos = 0u;
    // A sleeping hart can skip directly to the next virtual CLINT deadline.
    if (h.sleeping != 0u && (h.ie & 128u) != 0u && (pending() & 128u) == 0u) {
        h.time = h.cmp;
        h.timeHi = h.cmpHi;
    }
    h.sleeping = 0u;
    for (var n = 0u; n < h.budget; n++) {
        if (h.stop != 0u || h.txCount >= 4096u || h.sleeping != 0u) { break; }
        h.cycles++;
        if (h.cycles == 0u) { h.cyclesHi++; }
        if ((h.cycles & 7u) == 0u) {
            h.time++;
            if (h.time == 0u) { h.timeHi++; }
        }
        if ((h.cycles & 31u) == 0u || n == 0u) {
            let irq = h.ie & pending();
            if (irq != 0u && (h.mode == 0u || (h.status & 8u) != 0u)) {
                trap(select(0x80000007u, 0x80000003u, (irq & 8u) != 0u), 0u);
                continue;
            }
        }
        let pc = h.pc;
        if (pc - BASE >= bytes || (pc & 3u) != 0u) {
            trap(select(1u, 0u, (pc & 3u) != 0u), pc);
            continue;
        }
        let ins = ram[(pc - BASE) >> 2u];
        h.last = ins;
        let op = ins & 127u;
        let f = (ins >> 12u) & 7u;
        let top = ins >> 25u;
        var rd = (ins >> 7u) & 31u;
        let rs = (ins >> 15u) & 31u;
        let a = h.x[rs];
        let b = h.x[(ins >> 20u) & 31u];
        let imm = u32(i32(ins) >> 20u);
        var dest = pc + 4u;
        var result = 0u;
        var fault = NO_TRAP;
        var val = ins;
        switch op {
            case 0x37u: { result = ins & 0xfffff000u; }
            case 0x17u: { result = pc + (ins & 0xfffff000u); }
            case 0x6fu: {
                result = dest;
                dest = pc + ((imm & 0xfff00000u) | (ins & 0xff000u) | ((ins >> 9u) & 0x800u) | (imm & 0x7feu));
            }
            case 0x67u: {
                if (f != 0u) { fault = 2u; }
                result = dest; dest = (a + imm) & ~1u;
            }
            case 0x63u: {
                var take = false;
                switch f {
                    case 0u: { take = a == b; }
                    case 1u: { take = a != b; }
                    case 4u: { take = i32(a) < i32(b); }
                    case 5u: { take = i32(a) >= i32(b); }
                    case 6u: { take = a < b; }
                    case 7u: { take = a >= b; }
                    default: { fault = 2u; }
                }
                if (take) { dest = pc + ((imm & 0xfffff000u) | ((rd & 1u) << 11u) | (imm & 0x7e0u) | (rd & 30u)); }
                rd = 0u;
            }
            case 0x13u, 0x33u: {
                let rhs = select(b, imm, op == 0x13u);
                let sh = rhs & 31u;
                if (op == 0x33u && top == 1u) {
                    result = muldiv(a, b, f);
                } else {
                    if ((op == 0x33u || f == 1u || f == 5u) && top != 0u && !(top == 32u && (f == 5u || (op == 0x33u && f == 0u)))) { fault = 2u; }
                    switch f {
                        case 0u: { result = select(a + rhs, a - rhs, top == 32u && op == 0x33u); }
                        case 1u: { result = a << sh; }
                        case 2u: { result = u32(i32(a) < i32(rhs)); }
                        case 3u: { result = u32(a < rhs); }
                        case 4u: { result = a ^ rhs; }
                        case 5u: { result = select(a >> sh, u32(i32(a) >> sh), top == 32u); }
                        case 6u: { result = a | rhs; }
                        default: { result = a & rhs; }
                    }
                }
            }
            case 0x03u, 0x23u: {
                let store = op == 0x23u;
                let addr = a + select(imm, (imm & ~31u) | rd, store);
                let word = (addr - BASE) >> 2u;
                let shift = (addr & 3u) * 8u;
                let width = 1u << (f & 3u);
                let mask = 0xffffffffu >> (32u - width * 8u);
                if (store) { rd = 0u; }
                if (f > 5u || f == 3u || (store && f > 2u)) { fault = 2u; }
                else if ((addr & (width - 1u)) != 0u) { fault = select(4u, 6u, store); val = addr; }
                else {
                    var raw = 0u;
                    if (addr - BASE < bytes) {
                        if (store) {
                            if (width == 4u) { ram[word] = b; }
                            else { ram[word] = (ram[word] & ~(mask << shift)) | ((b & mask) << shift); }
                            if (h.reservation == (addr & ~3u)) { h.reservation = 0u; }
                        } else { raw = ram[word] >> shift; }
                    } else if (addr >= UART && addr < 0x12000000u) {
                        raw = mmio(addr, store, b & mask);
                    } else { fault = select(5u, 7u, store); val = addr; }
                    let sign = (mask >> 1u) + 1u;
                    result = select(((raw & mask) ^ sign) - sign, raw & mask, f >= 4u);
                }
            }
            case 0x2fu: {
                let kind = ins >> 27u;
                if (f != 2u || (kind == 2u && ((ins >> 20u) & 31u) != 0u)) { fault = 2u; }
                else if ((a & 3u) != 0u) { fault = select(6u, 4u, kind == 2u); val = a; }
                else if (a - BASE >= bytes) { fault = select(7u, 5u, kind == 2u); val = a; }
                else {
                    // Only this hart accesses RAM, so AMOs are indivisible by construction.
                    let w = (a - BASE) >> 2u;
                    let old = ram[w];
                    result = old;
                    var next = b;
                    var write = true;
                    switch kind {
                        case 0u: { next = old + b; }
                        case 1u: {}
                        case 2u: { h.reservation = a; write = false; }
                        case 3u: { write = h.reservation == a; result = u32(!write); h.reservation = 0u; }
                        case 4u: { next = old ^ b; }
                        case 8u: { next = old | b; }
                        case 12u: { next = old & b; }
                        case 16u: { next = u32(min(i32(old), i32(b))); }
                        case 20u: { next = u32(max(i32(old), i32(b))); }
                        case 24u: { next = min(old, b); }
                        case 28u: { next = max(old, b); }
                        default: { fault = 2u; write = false; }
                    }
                    if (write) { ram[w] = next; if (h.reservation == a) { h.reservation = 0u; } }
                }
            }
            case 0x0fu: { if (f > 1u) { fault = 2u; } } // FENCE / FENCE.I
            case 0x73u: {
                let k = ins >> 20u;
                let action = f & 3u;
                let update = action == 1u || rs != 0u;
                if (f == 0u) {
                    if (ins == 0x00000073u) { fault = 8u + h.mode; val = 0u; }
                    else if (ins == 0x00100073u) { fault = 3u; val = pc; }
                    else if (ins == 0x10500073u && h.mode == 3u) { h.sleeping = 1u; }
                    else if (ins == 0x30200073u && h.mode == 3u) {
                        dest = h.epc;
                        h.mode = (h.status >> 11u) & 3u;
                        h.status = 128u | ((h.status & 128u) >> 4u);
                    } else { fault = 2u; }
                } else if (action == 0u || ((k >> 8u) & 3u) > h.mode || (k >= 0xc00u && update)) { fault = 2u; }
                else {
                    result = csrRead(k);
                    if (update) {
                        var v = select(a, rs, f >= 5u);
                        if (action == 2u) { v |= result; }
                        if (action == 3u) { v = result & ~v; }
                        csrWrite(k, v);
                    }
                }
            }
            default: { fault = 2u; }
        }
        if (fault != NO_TRAP) { trap(fault, val); }
        else if ((dest & 3u) != 0u) { trap(0u, dest); }
        else {
            if (rd != 0u) { h.x[rd] = result; }
            h.pc = dest;
            h.retired++;
            if (h.retired == 0u) { h.retiredHi++; }
        }
    }
    io.cpu = h;
}
