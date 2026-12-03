import { spawn } from 'child_process'
import os from 'os'
import path from 'path'
import fs from 'fs'

/**
 * PCL 风格的内存优化（在「启动游戏」流程中执行，而不是启动启动器时）：
 *   1) 清空启动器自身进程的工作集（EmptyWorkingSet），释放启动器占用的物理内存；
 *   2) 清空 Windows 系统「备用内存列表」（NtSetSystemInformation / MemoryPurgeStandbyList），
 *      把待机缓存归还给系统，给游戏腾出更多可用内存。
 *
 * 第 2 步需要管理员权限。若当前未提权，会通过 UAC 弹窗申请一次管理员权限
 * （与 PCL 的行为一致）。任何一步失败都不会影响游戏启动。
 */
export class MemoryOptimizer {
  /**
   * @param {{ report?: (msg: string) => void }} [opts]
   * @returns {Promise<{ ok: boolean, elevated: boolean, purged: boolean }>}
   */
  static async optimize({ report = () => {} } = {}) {
    if (process.platform !== 'win32') {
      return { ok: false, elevated: false, purged: false }
    }

    const pid = process.pid

    // ---------- 第 1 次：不提权尝试（可完成工作集清理） ----------
    report('正在清理启动器内存占用…')
    let first = null
    try {
      first = await this._run(this._buildScript(pid, this._resultPath(1)), false)
    } catch {
      first = null
    }
    if (first?.elevated) {
      // 已经是管理员，一次搞定
      return { ok: first.purged, elevated: true, purged: first.purged }
    }

    // ---------- 第 2 次：申请管理员权限以清空系统备用内存 ----------
    report('内存优化需要管理员权限，正在请求…')
    let second = null
    try {
      second = await this._run(this._buildScript(pid, this._resultPath(2)), true)
    } catch {
      second = null
    }

    if (second?.purged) {
      return { ok: true, elevated: true, purged: true }
    }
    // UAC 被拒绝或失败：至少完成了工作集清理
    return { ok: false, elevated: !!second?.elevated, purged: false }
  }

  /* ================= 内部实现 ================= */

  static _resultPath(n) {
    return path.join(os.tmpdir(), `allaylauncher-memopt-${process.pid}-${n}.txt`)
  }

  /** 生成 PowerShell 脚本：清理工作集 + 清空备用内存列表，并把结果写入临时文件 */
  static _buildScript(pid, resultPath) {
    const out = String(resultPath).replace(/'/g, "''")
    return `
$ErrorActionPreference = 'SilentlyContinue'
$out = '${out}'
try { Remove-Item -LiteralPath $out -Force } catch {}
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class ZenithMemOpt {
    [DllImport("psapi.dll", SetLastError = true)]
    public static extern bool EmptyWorkingSet(IntPtr hProcess);
    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern IntPtr OpenProcess(int access, bool inherit, int pid);
    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern bool CloseHandle(IntPtr h);
    [DllImport("ntdll.dll")]
    public static extern int NtSetSystemInformation(int InfoClass, IntPtr Info, int Length);
    [DllImport("ntdll.dll")]
    public static extern int RtlAdjustPrivilege(int Privilege, bool Enable, bool CurrentThread, out bool Enabled);

    public static bool TrimProcess(int pid) {
        const int PROCESS_SET_QUOTA = 0x0100;
        const int PROCESS_QUERY_INFORMATION = 0x0400;
        IntPtr h = OpenProcess(PROCESS_SET_QUOTA | PROCESS_QUERY_INFORMATION, false, pid);
        if (h == IntPtr.Zero) return false;
        bool ok = EmptyWorkingSet(h);
        CloseHandle(h);
        return ok;
    }

    public static int PurgeStandbyList() {
        // SeProfileSingleProcessPrivilege = 13，调用前必须先启用该特权
        bool prev;
        RtlAdjustPrivilege(13, true, false, out prev);
        // SystemMemoryListInformation = 0x50, MemoryPurgeStandbyList = 4
        IntPtr p = Marshal.AllocHGlobal(sizeof(int));
        Marshal.WriteInt32(p, 4);
        int status = NtSetSystemInformation(0x50, p, sizeof(int));
        Marshal.FreeHGlobal(p);
        return status;
    }
}
'@
$elev = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
$trim = [ZenithMemOpt]::TrimProcess(${pid})
$status = [ZenithMemOpt]::PurgeStandbyList()
Set-Content -LiteralPath $out -Value @("ELEVATED=$elev", "TRIM=$trim", "PURGE=$status") -Encoding UTF8
`
  }

  /**
   * 执行脚本。
   * @param {string} script
   * @param {boolean} elevate 是否通过 UAC 以管理员身份运行
   */
  static _run(script, elevate) {
    return new Promise((resolve, reject) => {
      const encoded = Buffer.from(script, 'utf16le').toString('base64')
      const inner = `-NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand ${encoded}`

      const args = elevate
        ? [
            '-NoProfile',
            '-NonInteractive',
            '-ExecutionPolicy',
            'Bypass',
            '-Command',
            `Start-Process -FilePath 'powershell.exe' -Verb RunAs -Wait -WindowStyle Hidden -ArgumentList ${this._psArgs(inner)}`
          ]
        : ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded]

      const proc = spawn('powershell.exe', args, {
        windowsHide: true,
        stdio: ['ignore', 'ignore', 'ignore']
      })

      let done = false
      const finish = (ok, err) => {
        if (done) return
        done = true
        clearTimeout(timer)
        if (ok) resolve(this._readResult(script, elevate))
        else reject(err || new Error('powershell 执行失败'))
      }

      const timer = setTimeout(() => {
        try {
          proc.kill()
        } catch {
          /* ignore */
        }
        finish(true)
      }, elevate ? 60000 : 20000)

      proc.on('error', (err) => finish(false, err))
      proc.on('exit', () => finish(true))
    })
  }

  /** 把内层命令拆成 -ArgumentList 的 PowerShell 数组字面量 */
  static _psArgs(inner) {
    const parts = inner.split(' ')
    return '@(' + parts.map((p) => `'${p.replace(/'/g, "''")}'`).join(',') + ')'
  }

  /** 读取脚本写入的临时结果文件 */
  static _readResult(script, elevate) {
    // 从脚本里解析出输出路径（正则匹配 $out = '...'）
    const match = script.match(/\$out = '([^']*)'/)
    const outPath = match ? match[1] : null
    if (!outPath) return { elevated: elevate, purged: false }
    try {
      const raw = fs.readFileSync(outPath, 'utf8')
      const elevated2 = /ELEVATED=True/i.test(raw)
      const purge = Number((raw.match(/PURGE=(-?\d+)/) || [])[1] ?? -1)
      try {
        fs.unlinkSync(outPath)
      } catch {
        /* ignore */
      }
      return { elevated: elevated2, purged: purge === 0 }
    } catch {
      return { elevated: !!elevate, purged: false }
    }
  }
}

export default MemoryOptimizer
