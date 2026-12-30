# RVLab · WebGPU RISC-V 模拟器

一个完全在浏览器本地运行的单核 RV32IMA 虚拟机。WGSL 计算着色器负责取指、译码、执行、异常、中断和外设；Linux 本身是 RISC-V 机器码，不是把 Linux 编译成 WebAssembly，也没有用 JavaScript 替代 CPU。页面无需服务端算力或联网。

## 直接使用

网页需要 `navigator.gpu`、可用的 WebGPU 适配器及 `DecompressionStream`，不支持时会显示错误，不会用录制输出冒充模拟。

- **快速启动**（默认）：从一次完整的 WebGPU 引导和自动登录中保存的干净状态恢复。随后页面通过串口发送 `rvinfo`，这是快照里定义的 BusyBox Shell 函数。它打印制作快照时由 `uname` 和 `/proc/cpuinfo` 读取的固定系统信息；很窄的屏幕改为直接执行 `uname -srm`。CPU 会继续在着色器中执行，终端内容不在快照中。
- **内核冷启动**：选择「重启 → 内核冷启动」，或在 URL 后加 `?boot=cold`。这条路径只读内核和设备树，不读 Shell 快照。初始 PC 为 `0x80000000`，`a0 = 0`、`a1 = 0x80fff000`。观察 `Linux version 6.1.14` → `Run /init as init process` → `Welcome to Buildroot`。页面检测登录提示后自动发送 `root`，出现 `~ #` 后即可输入。`rvinfo` 是快照专用，冷启动时请用标准 Linux 命令。
- 点终端输入命令，或点击快捷命令。复制按钮优先复制选区。展开终端后按 Esc 返回。按 Ctrl+C 中断来宾程序。文件都在虚拟机 RAM 里，刷新或重启后不保留。
- 暂停后单步运行可观察寄存器，箭头切换 x0–x15 和 x16–x31。单步指一个执行步骤，可能只进入中断或异常，未必有指令退休。PC 是下一条指令的地址。MIPS 为浏览器实际时间内每秒完成的百万条指令，显示最多 30 秒的数据。累计指令含快照前的部分；运行时长从本次启动计，不含暂停。空闲时在 `WFI` 等待，PC 重复或速率降低是正常现象。

试试以下命令，验证 Shell、内核及可写 RAM 文件系统：

```sh
uname -a
cat /proc/cpuinfo
free
ps
cat /proc/uptime
echo $((777*333))
echo hello >/tmp/test
cat /tmp/test
```

## 从源码运行和测试

在本目录启动任意静态服务器，无需 npm 安装或构建前端。例如使用 Python 3：

```sh
python -m http.server 8080 --bind 127.0.0.1
```

- 主页面：<http://127.0.0.1:8080/>。只有源码版需要服务器获取本地资源，不要双击源码中的 `index.html`。部署到非 loopback 主机时须使用 HTTPS。`*.gz` 应当按原始文件提供，不可额外标记为 HTTP `Content-Encoding: gzip`。
- 指令回归测试：<http://127.0.0.1:8080/tests/>。14 组小型程序在与网页相同的 WebGPU 管线上运行，校验 81 个寄存器结果和每组步数。包括乘除法边界、访存、跳转、原子操作、CSR、异常与 MRET。这不是官方完整的架构一致性测试。
- 快照生成器：<http://127.0.0.1:8080/scripts/snapshot.html>。点击按钮，从完整冷启动开始，经串口登录、读取内核信息、定义提示符与 `rvinfo`，等到空闲再读取 GPU 状态，并在验证 `rvinfo` 成功后下载 `shell.gz`。用下载的文件替换 `assets/shell.gz`，然后重新打包。引导过程需数十秒至数分钟，取决于显卡与浏览器。
- `python scripts/bundle.py`：从现有源码和资源在父目录生成 `RVLab.html`。也可以用 `python scripts/bundle.py out.html` 指定输出。仅用 Python 标准库，离线可运行。
- `python scripts/prepare.py`（可选，联网）：下载、验证、解包上游内核并调整设备树。也可传入一个包含 `image.zip` 和 `source.dtb` 的本地目录。页面已随附全部运行资源，正常使用无需执行此脚本。

## 执行模型

| 部件 | 实现 |
| --- | --- |
| `core.wgsl` | 一个 `@workgroup_size(1)` 调用顺序执行一个 hart，含 RV32I 整数、M 乘除、A 原子指令、必要的 Zicsr / FENCE / FENCE.I、M/U 模式、ECALL、MRET、WFI、CLINT 与 UART。CPU 单线程有真实数据依赖，这不是用 GPU 同时执行很多条无关指令。 |
| `machine.js` | 建立 WebGPU 计算管线、持久 RAM、邮箱和只读回传缓冲区。正常执行每批只回传 CPU 与串口邮箱，不来回复制整个 16 MiB RAM。串口只移除来宾已经读走的输入字节。 |
| `app.js` | 目标约 12 ms 一批，根据实际速度调节指令预算。串口数据交给本地 xterm.js。没有 JS 指令解释器，设备丢失时停止运行并报告。 |
| `assets/linux.gz` | Linux 6.1.14 RV32 NOMMU Image（含 Buildroot 用户空间），保留上游二进制原文，仅重新 gzip。解压后 3,476,752 字节，SHA-256 `5f596134705d5aa8e7c8c406695a560d08faaff4a86bc715659e53cbebba6c7e`。 |
| `assets/virt.dtb` | 上游 64 MiB DTB，将大端 `/memory/reg` 的容量修改为 16 MiB 减去末尾存放 DTB 的 4 KiB。 |
| `assets/shell.gz` | 256 字节 CPU 状态（小端 64 个 u32，布局见 `Hart`）接 16 MiB 物理 RAM 的 gzip。当前随附快照是在完成 55,622,540 条指令后生成的。更换内核、设备布局或状态格式时请重新制作。 |

地址映射：RAM `0x80000000`，8250 兼容轮询串口 `0x10000000`，CLINT `0x11000000`，SYSCON `0x11100000`。设备树的时基为 1 MHz；运行中每 8 个执行步骤推进一次虚拟计时器，WFI 可跳到下一个计时中断。来宾时间与现实时间并非一比一。

**范围**：适配这个 M-mode NOMMU 内核的教学机，不是通用 QEMU virt。没有 S-mode、MMU、压缩指令、浮点、多核、图形桌面、块设备、网络或持久化磁盘。CSR、PMP 与外设只实现需要的子集；部分不存在的寄存器读零、写入忽略。不能直接替换为需要 OpenSBI、分页或 RV64 的通用发行版。没有硬件加速时，某些浏览器可能提供软件 WebGPU 适配器；如浏览器公开了该标记，顶部会显示。

## 来源与许可

- 设计参考：[RISKY-V](https://github.com/Vogtinator/risky-v) 的 GPU 上单核 M/U 与 NOMMU 路线；[ShaderEmu](https://github.com/MichaelMoroz/ShaderEmu) 的着色器内机器状态思路。这里的 CPU 是另写的 WGSL 实现，没有将模拟器代码直接嵌入页面。
- 设备树、内存映射和可启动示例来自 [CNLohr / mini-rv32ima](https://github.com/cnlohr/mini-rv32ima)（MIT，见 `vendor/mini-rv32ima.LICENSE.txt`）。[原始设备树](https://github.com/cnlohr/mini-rv32ima/blob/master/mini-rv32ima/sixtyfourmb.dts) 和 [内核镜像仓库](https://github.com/cnlohr/mini-rv32ima-images/tree/master/images)；确切下载地址及散列见 `scripts/prepare.py`。
- 内核和根文件系统仍分别遵守上游许可，快照也包含这些软件。参考 [Linux 6.1.14 源码](https://cdn.kernel.org/pub/linux/kernel/v6.x/linux-6.1.14.tar.xz)、[构建配置](https://github.com/cnlohr/mini-rv32ima/tree/master/configs)、[Buildroot 分支](https://github.com/cnlohr/buildroot) 及 [BusyBox 源码](https://busybox.net/downloads/)。GPLv2 与 Linux syscall note 位于 `vendor/`。此包不是完整的来宾软件对应源码归档；若要公开再分发镜像、快照或单文件版本，请先确认对应版本的源码提供义务及其他组件许可。
- xterm.js 5.5.0（MIT）、Inter 和 JetBrains Mono（OFL 1.1）的版本、校验值、上游链接及许可文本在 `vendor/`。单文件版在「使用指南」中内嵌许可说明。
