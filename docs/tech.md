# yn-php-dev 技术选型

第一版是 Windows 命令行程序。Node 进程只负责询问、写配置、启动和停止外部进程。PHP 请求不经过 Node。

## 运行时和包管理

| 选择 | 决定 |
| --- | --- |
| 语言 | TypeScript |
| 运行时 | Node.js 20 |
| 包管理 | pnpm |
| 模块 | ESM |
| 发布形态 | npm 包 `yn-php-dev`，`bin` 指向编译后的入口 |

TypeScript 用来约束配置文件的结构。Node 20 自带稳定的 `fetch` 以外，主要用 `node:child_process`、`node:fs`、`node:readline` 这一层，不需要额外运行时。pnpm 和全局安装方式一致：`pnpm add -g yn-php-dev`。

编译用 `tsc` 输出到 `dist/`。`package.json` 的 `bin` 为：

```json
{
  "bin": {
    "yn-php-dev": "./dist/cli.js"
  }
}
```

入口文件首行是 `#!/usr/bin/env node`。Windows 上 pnpm 会据此生成 `yn-php-dev.cmd`，全局安装后可直接执行。

## 命令和交互

| 用途 | 库 |
| --- | --- |
| 子命令 | `commander` |
| 提问、确认、上下箭头选择 | `@inquirer/prompts` |
| 配置校验 | `zod` |
| 终端颜色 | `picocolors` |
| 启动外部进程 | Node 自带的 `child_process` |

`commander` 只注册 `create`、`start`、`stop`，不在这里做问答。问答集中在 `@inquirer/prompts`：路径和域名用 `input`，是否继续添加项目、是否写入 Nginx 用 `confirm`，`start` 的项目列表用 `select`。`select` 支持上下箭头和回车，Esc 取消。

不使用 `inquirer` 旧的大包。`@inquirer/prompts` 可以按函数单独引入。不使用 `prompts`，它的选择列表在 Windows 终端里对方向键的处理和退出没有 `@inquirer/select` 稳。

颜色只用 `picocolors`。不引入 `chalk`，避免再带一层颜色检测。

进程启动不用 `execa`。场景只有四条：启动 `php-cgi.exe`、启动 `nginx.exe`、`nginx.exe -t`、`nginx.exe -s quit`。`spawn` 足够，少一个依赖，也少一层对退出码和 Windows 引号的封装差异。

## 配置

路径：`%USERPROFILE%\.yn-php-dev\config.json`。

```json
{
  "nginxDir": "D:\\env\\nginx-1.30.9\\nginx-1.30.9",
  "phpCgi": "C:\\path\\to\\php-cgi.exe",
  "host": "ya.test",
  "projects": [
    {
      "name": "storev2",
      "publicDir": "D:\\phpStormProject\\storev2_back\\public"
    }
  ]
}
```

`host` 为空字符串表示用 IP，对应 Nginx 的 `default_server`。读写前用 `zod` 校验，字段缺失或路径类型不对就提示重新 `create`，不带半份配置去改 Nginx。

配置目录在第一次 `create` 时创建。文件编码 UTF-8。

## Nginx 与 PHP

站点文件固定为 `<nginxDir>\conf\yn-php-dev.conf`。主配置 `<nginxDir>\conf\nginx.conf` 只追加一行：

```nginx
include yn-php-dev.conf;
```

追加时匹配 `http { ... }` 里是否已有这一行，避免重复 include。改文件前把原文件复制为同目录下的 `.bak`，当次 `nginx -t` 失败时用备份写回。

`start` 切换项目时只替换 `root` 那一行，不重写整份服务器块。替换用一行正则，限定行首可有空白、以 `root` 开头、以分号结尾。

`php-cgi` 的启动参数和现在的脚本一致：

```text
php-cgi.exe -b 127.0.0.1:9000
```

环境变量 `PHP_FCGI_MAX_REQUESTS=10000`。不传 `-n`，不设置 `PHPRC`，让它加载自身目录的 `php.ini`。Xdebug 因此仍按该 `php.ini` 自动生效，调试端口保持 `9003`，工具不占用这个端口。

查找 `php-cgi.exe` 的顺序：`where.exe php-cgi`，然后才询问用户。用户给出的路径写入配置，之后 `start` 不再搜索 PATH。

## 停止进程

先按可执行文件完整路径识别进程，再用端口兜底。

1. `nginx.exe -s quit`，工作目录必须是配置里的 Nginx 目录，否则找不到 `logs\nginx.pid`。
2. 用 `Win32_Process` 查询 `ExecutablePath` 与配置路径一致的 `nginx.exe`、`php-cgi.exe`。
3. 仍存在则 `taskkill /PID <pid> /T /F`。`/T` 带上工作进程，避免主进程退出后 80 端口仍被占。
4. 用 `Get-NetTCPConnection` 查看 80 和 9000 的监听进程。路径仍匹配时再结束一次；路径是别的程序则只打印，不结束。

这些查询通过 `powershell.exe` 执行。Node 的 `process` 列表拿不到其他进程的完整可执行路径，自己解析 Windows API 不值得。PowerShell 是这一版已经在用的系统组件。

## 目录

```text
php-dev-cli/
  docs/prd.md
  docs/tech.md
  src/cli.ts
  src/commands/create.ts
  src/commands/start.ts
  src/commands/stop.ts
  src/nginx.ts
  src/config.ts
  src/process.ts
  package.json
  tsconfig.json
```

`create.ts` 负责提问、核对和调用写入。`nginx.ts` 只生成配置文本、改 `include`、执行 `nginx -t`。`process.ts` 负责启动和按路径结束进程。命令文件不直接拼 Nginx 配置字符串。

## 明确不选的

| 方案 | 原因 |
| --- | --- |
| 继续用 bat / ps1 当正式入口 | 不能作为 npm 包全局安装，项目列表和箭头选择也不好扩展 |
| 命令名叫 `php` | 与本机 PHP 冲突 |
| 用 Node 自己监听 80 再转 FastCGI | 重复实现 Nginx，和现在已经在用的站点规则不一致 |
| 把 Xdebug 配进这个工具 | 调试发生在 `php-cgi.exe` 内部，工具只负责不要用另一份 PHP 或 `-n` 把它绕开 |
| 第一版支持 PHP-FPM | Windows 官方 PHP 没有 php-fpm，当前环境就是 `php-cgi.exe` |
