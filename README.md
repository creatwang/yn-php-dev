# yn-php-dev

在 Windows 上用一份 Nginx 和 `php-cgi.exe` 切换本地 PHP 项目。工具负责询问配置、写入 Nginx 站点、启动和停止进程。PHP 代码仍由 `php-cgi.exe` 执行，Xdebug 仍使用这份 PHP 自己的 `php.ini`。

第一版只支持 Windows，并且只支持 Laravel。`dev` 跟随的日志是项目里的 `storage\logs\laravel.log`。

## 环境

- Node.js 20 或更高版本
- pnpm
- 已安装的 Nginx
- 带 `php-cgi.exe` 的 PHP。断点调试需要这份 PHP 已经加载 Xdebug

## 安装

在本目录先编译：

```powershell
pnpm install
pnpm build
pnpm add -g .
```

安装后可以在任意目录执行 `php-dev`。查看版本：

```powershell
php-dev -v
```

## 初始化

没有现成的 Nginx 时用这个命令。它会先停掉工具启动的 Nginx 和 `php-cgi`，删掉以前下载的 Nginx 目录，再用上下键选择一个稳定版。下载完成后直接进入项目和域名配置，不用填 Nginx 目录，也不用手写版本号。

```powershell
php-dev init
```

文件放在 `%USERPROFILE%\.yn-php-dev\nginx\nginx-版本号`。每次执行 `init` 都会重新下载。

已经初始化过、想改项目、域名、PHP 路径或 Nginx 版本时：

```powershell
php-dev update
php-dev update -domain
```

`update -domain` 只改虚拟域名，并写进 Nginx。直接回车保持现在的域名。改完后如果 Nginx 正在运行，会重新加载配置。hosts 仍要自己改。

这一步可以填版本号，也可以填本机 Nginx 目录。直接回车保持现在的目录。版本号形如 `1.30.9`，会下载并改用新目录。本机目录里要有 `nginx.exe` 和 `conf\nginx.conf`，填了就直接用这一份，不再下载。

配了多个项目时，用上下键选一个，回车后重新填备注名和 `public` 目录。其他项目保持原样。选「完成」就不再改项目。只有一个项目时，直接重新填写，回车保持原值。

## 配置

```powershell
php-dev create
```

按提示输入：

1. Nginx 安装目录。目录里要有 `nginx.exe` 和 `conf\nginx.conf`。
2. 项目备注名，以及 `public` 目录。该目录下要有 `index.php`。可以连续添加多个项目。
3. 虚拟域名。直接回车则用 `http://127.0.0.1`，不需要改 hosts。

问完后会先打印核对结果，确认后才写入 Nginx：

- 站点文件：`<Nginx目录>\conf\yn-php-dev.conf`
- 主配置里追加 `include yn-php-dev.conf;`
- 项目监听 `80 default_server`，并认 `localhost`。IP、`127.0.0.1`、`localhost` 和虚拟域名都进项目。欢迎页仍听 80，只是不再占用 `localhost` 这个名字

工具不修改 hosts。使用域名时，需要自己用管理员身份加上：

```text
127.0.0.1 ya.test
```

配置保存在 `%USERPROFILE%\.yn-php-dev\config.json`。再次执行 `create` 会覆盖它。已经初始化之后，可以单独加项目，或查看本机路径：

```powershell
php-dev add -project
php-dev config -path
```

`add -project` 只问备注名和 `public` 目录，追加到现有配置里。`config -path` 打印 php-dev 目录、配置文件、下载的 Nginx 目录，以及当前正在使用的 Nginx 目录。

## 启动和停止

```powershell
php-dev dev
php-dev dev -p 4523
php-dev log
php-dev stop
```

`dev` 用上下箭头选择项目，把站点 `root` 改成该项目的 `public` 目录，然后启动或重新加载 Nginx，并在 `127.0.0.1:4523` 启动 `php-cgi.exe`。`-p` 或 `--port` 可以换成其他 FastCGI 端口，同时改 Nginx 的 `fastcgi_pass`。这个端口会写进配置，下次不带 `-p` 仍用上次的值。`80` 和 `9003` 不能拿来给 `php-cgi`。启动成功后留在当前窗口，打印 HTTP 端口、FastCGI 端口、虚拟域名、局域网 IP、对外 IP 和 localhost，并只跟着刷该项目的 `storage\logs\laravel.log`。按 `Ctrl+C` 会同时停掉 Nginx 和 `php-cgi.exe`。

`log` 输出 Nginx 的 `logs\error.log`。按 `Ctrl+C` 只停止查看，不会关闭站点。

`stop` 用于窗口已经关掉、进程还在的时候。它先让这份 Nginx 正常退出，再结束对应的 `php-cgi.exe`。80 或当前 FastCGI 端口若被别的程序占用，只提示进程名，不强制结束。

## 队列

只支持 Laravel。队列名从项目代码里的 `onQueue(...)` 扫出来，并带上 `default`。字符串会直接收录；`JobEnum::PROCESS_CREATE_SUB`、`ImportTaskService::IMPORT_QUEUE` 这类类常量会先解析成实际队列名。

```powershell
php-dev queue work redis
php-dev queue:listen database
```

运行模式和驱动都是你输入的，会原样传给 Laravel，不限制成某几个固定值。上面的 `work`、`listen`、`redis`、`database` 只是例子。省略时会再问一次，驱动输入框会带上该项目 `.env` 里的 `QUEUE_CONNECTION`，可以改掉。

实际执行的是：

```text
php artisan queue:你输入的模式 你输入的驱动 --queue=选中的队列
```

回车后是多选列表。可以输入字符过滤，上下键移动，空格打勾，再回车开始。选 `all` 会把扫到的队列放进同一个进程。每个项目会记住上次的勾选，下次打开时已经勾上，队列名从代码里消失后会自动去掉。

列表里靠前的队列先被处理。按 `Ctrl+C` 只停这个队列进程，不停 Nginx 和站点。

## 调试

`php-cgi.exe` 启动时不加 `-n`，因此会加载它旁边的 `php.ini`。其中如果有：

```ini
xdebug.mode=debug
xdebug.start_with_request=yes
xdebug.client_port=9003
```

每个页面请求都会自动连接 PhpStorm。在 PhpStorm 里打开 **Start Listening for PHP Debug Connections**（工具栏电话筒），并在代码行号处打断点。

PhpStorm 没在监听时，Xdebug 会等待大约 200 毫秒后继续打开页面，这不是启动失败。本工具不占用、也不关闭 9003 端口。
