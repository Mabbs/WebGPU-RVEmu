// RV32IMA, little endian. Each case starts at BASE with zeroed registers.
// Encode only the instructions used below; expected values are independent.
const BASE = 0x80000000;
const reg = (f3, f7 = 0) => (rd, a, b) =>
  (f7 << 25 | b << 20 | a << 15 | f3 << 12 | rd << 7 | 0x33) >>> 0;
const imm = (f3, op = 0x13) => (rd, a, n) =>
  (n << 20 | a << 15 | f3 << 12 | rd << 7 | op) >>> 0;
const lui = (rd, n) => (n << 12 | rd << 7 | 0x37) >>> 0;
const auipc = rd => rd << 7 | 0x17; // upper immediate = 0
const store = f3 => (b, a, n) =>
  ((n & 0xfe0) << 20 | b << 20 | a << 15 | f3 << 12 | (n & 31) << 7 | 0x23) >>> 0;
const branch = f3 => (a, b, n) => (
  (n & 0x1000) << 19 | (n & 0x7e0) << 20 | b << 20 | a << 15 | f3 << 12 |
  (n & 0x1e) << 7 | (n & 0x800) >> 4 | 0x63
) >>> 0;
const jal = (rd, n) => (
  (n & 0x100000) << 11 | (n & 0x7fe) << 20 | (n & 0x800) << 9 | (n & 0xff000) | rd << 7 | 0x6f
) >>> 0;
const atomic = f5 => (rd, a, b, aqrl = 0) =>
  (f5 << 27 | aqrl << 25 | b << 20 | a << 15 | 2 << 12 | rd << 7 | 0x2f) >>> 0;
const csr = f3 => (rd, number, src) => imm(f3, 0x73)(rd, src, number);

const [add, sll, slt, sltu, xor, srl, or, and] = [0,1,2,3,4,5,6,7].map(f => reg(f));
const sub = reg(0, 0x20), sra = reg(5, 0x20);
const [addi, slli, slti, sltiu, xori, srli, ori, andi] = [0,1,2,3,4,5,6,7].map(f => imm(f));
const srai = (rd, a, n) => srli(rd, a, n | 0x400);
const [mul, mulh, mulhsu, mulhu, div, divu, rem, remu] = [0,1,2,3,4,5,6,7].map(f => reg(f, 1));
const [lb, lh, lw, lbu, lhu] = [0,1,2,4,5].map(f => imm(f, 3));
const [sb, sh, sw] = [0,1,2].map(store);
const [beq, bne, blt, bge, bltu, bgeu] = [0,1,4,5,6,7].map(branch);
const jalr = imm(0, 0x67);
const [lr, sc, swap, amoadd, amoxor, amoand, amoor, min, max, minu, maxu] =
  [2,3,1,0,4,12,8,16,20,24,28].map(atomic);
const [csrrw, csrrs, csrrc, csrrwi, csrrsi, csrrci] = [1,2,3,5,6,7].map(csr);

// Count execution attempts, including synchronous exceptions, not instret.
const test = (name, words, expect, steps = words.length) => ({ name, words, steps, expect });
const trap = (name, fault, cause) => test(name, [
  auipc(1), addi(1, 1, 24), csrrw(0, 0x305, 1), // mtvec = BASE + 24
  fault, addi(2, 0, 42), addi(2, 0, -1),        // one extra attempt would clobber x2
  csrrs(3, 0x342, 0), csrrs(4, 0x341, 0),       // mcause, mepc
  addi(5, 4, 4), csrrw(0, 0x341, 5), 0x30200073, // mret
], { x2: 42, x3: cause, x4: BASE + 12, x5: BASE + 16 }, 10);

export const vectors = [
  test('I: register ALU, x0 and masked shifts', [
    addi(0, 0, 1), lui(1, 0x80000), addi(2, 1, -1), add(3, 2, 2), sub(4, 1, 2),
    slt(5, 1, 2), sltu(6, 1, 2), addi(7, 0, 33), sll(8, 4, 7), srl(9, 1, 7),
    sra(10, 1, 7), xor(11, 1, 2), and(12, 3, 2), or(13, 1, 8),
  ], {
    x0: 0, x2: 0x7fffffff, x3: 0xfffffffe, x4: 1, x5: 1, x6: 0, x7: 33, x8: 2,
    x9: 0x40000000, x10: 0xc0000000, x11: 0xffffffff, x12: 0x7ffffffe, x13: 0x80000002,
  }),
  test('I: immediate ALU and sign extension', [
    addi(1, 0, -2048), slti(2, 1, -1), sltiu(3, 0, -1), xori(4, 1, -1), ori(5, 1, 90),
    andi(6, 5, 255), slli(7, 6, 24), srli(8, 1, 28), srai(9, 1, 8),
  ], { x1: 0xfffff800, x2: 1, x3: 1, x4: 2047, x5: 0xfffff85a, x6: 90, x7: 0x5a000000, x8: 15, x9: 0xfffffff8 }),
  test('I: little-endian loads and partial stores', [
    auipc(1), addi(1, 1, 0x104), lui(2, 0x80ff8), addi(2, 2, -128), sw(2, 1, -4),
    lb(3, 1, -4), lbu(4, 1, -1), lh(5, 1, -2), lhu(6, 1, -2),
    sb(0, 1, -3), sh(2, 1, -2), lw(7, 1, -4),
  ], { x3: 0xffffff80, x4: 128, x5: 0xffff80ff, x6: 0x80ff, x7: 0x7f800080 }),
  test('I: backward loop and signed/unsigned branches', [
    addi(1, 0, 3), addi(2, 2, 1), blt(2, 1, -4), // loop three times
    beq(1, 2, 8), ori(4, 4, 1), addi(3, 0, -1),
    bne(1, 3, 8), ori(4, 4, 2), bge(1, 3, 8), ori(4, 4, 4),
    bltu(1, 3, 8), ori(4, 4, 8), bgeu(3, 1, 8), ori(4, 4, 16), addi(5, 0, 1),
  ], { x2: 3, x3: 0xffffffff, x4: 0, x5: 1 }, 14),
  test('I: JAL link and JALR clears bit 0', [
    jal(1, 8), addi(2, 0, 1), jalr(3, 1, 13), addi(2, 0, 2), auipc(4),
  ], { x1: BASE + 4, x2: 0, x3: BASE + 12, x4: BASE + 16 }, 3),
  test('M: low and high products with mixed signs', [
    addi(1, 0, -3), lui(2, 0x80000), addi(2, 2, 1),
    mul(3, 1, 2), mulh(4, 1, 2), mulhsu(5, 1, 2), mulhu(6, 1, 2),
  ], { x3: 0x7ffffffd, x4: 1, x5: 0xfffffffe, x6: 0x7fffffff }),
  test('M: quotient truncates toward zero', [
    addi(1, 0, -17), addi(2, 0, 5), div(3, 1, 2), rem(4, 1, 2), divu(5, 1, 2), remu(6, 1, 2),
  ], { x3: 0xfffffffd, x4: 0xfffffffe, x5: 0x3333332f, x6: 4 }),
  test('M: INT_MIN / -1 and zero divisors', [
    lui(1, 0x80000), addi(2, 0, -1), div(3, 1, 2), rem(4, 1, 2),
    div(5, 1, 0), divu(6, 1, 0), rem(7, 1, 0), remu(8, 1, 0),
  ], { x3: 0x80000000, x4: 0, x5: 0xffffffff, x6: 0xffffffff, x7: 0x80000000, x8: 0x80000000 }),
  test('A: LR.aq / SC.rl consumes reservation', [
    auipc(1), addi(1, 1, 0x100), addi(2, 0, 7), sw(2, 1, 0), lr(3, 1, 0, 2),
    addi(4, 3, 1), sc(5, 1, 4, 1), sc(6, 1, 2), sltu(6, 0, 6), lw(7, 1, 0),
  ], { x3: 7, x5: 0, x6: 1, x7: 8 }), // any nonzero SC failure code is valid
  test('A: AMOs return the previous word', [
    auipc(1), addi(1, 1, 0x100), addi(2, 0, -3), addi(3, 0, 5), sw(2, 1, 0),
    amoadd(4, 1, 3), swap(5, 1, 2), amoxor(6, 1, 3), amoand(7, 1, 3), amoor(8, 1, 3),
    min(9, 1, 2), max(10, 1, 3), maxu(11, 1, 2), minu(12, 1, 3), lw(13, 1, 0),
  ], { x4: 0xfffffffd, x5: 2, x6: 0xfffffffd, x7: 0xfffffff8, x8: 0, x9: 5, x10: 0xfffffffd, x11: 5, x12: 0xfffffffd, x13: 5 }),
  test('Zicsr: register and immediate forms on mscratch', [
    addi(1, 0, 5), addi(2, 0, 3), csrrw(0, 0x340, 1), csrrs(3, 0x340, 2), csrrc(4, 0x340, 2),
    csrrwi(5, 0x340, 9), csrrsi(6, 0x340, 2), csrrci(7, 0x340, 1), csrrs(8, 0x340, 0),
  ], { x3: 5, x4: 7, x5: 4, x6: 9, x7: 11, x8: 10 }),
  trap('M-mode: ECALL and MRET', 0x00000073, 11),
  trap('M-mode: EBREAK and MRET', 0x00100073, 3),
  trap('M-mode: illegal instruction and MRET', 0x00000000, 2),
];
