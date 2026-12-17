# yn-php-dev 产品说明

目录名 `php-dev-cli`，发布到 npm 的包名是 `yn-php-dev`。这是一个 Windows 上的本地 PHP 开发启动器：记录 Nginx 目录和若干 PHP 项目，把网站目录写进 Nginx，再用同一个域名或 IP 在这些项目之间切换。

它不替代 PHP，也不参与调试。页面仍由 Nginx 接收，`php-cgi.exe` 执行。Xdebug 留在这份 PHP 的 `php.ini` 里，断点仍由 PhpStorm 监听 `9003`。

## 命令名

安装：

```text
pnpm add -g yn-php-dev
```

之后直接执行 `yn-php-dev`。还没全局安装时，用 `npx yn-php-dev`。

不提供 `npx php create`。`php` 会和本机的 `php.exe` 重名，终端里分不清调用的是哪一个。三个子命令都挂在 `yn-php-dev` 下：

| 命令 | 作用 |
| --- | --- |
| `yn-php-dev create` | 第一次配置，并写入 Nginx |
| `yn-php-dev start` | 用上下箭头选一个项目并启动 |
| `yn-php-dev stop` | 停掉本工具启动的 Nginx 和 `php-cgi.exe` |

## 用户是谁

在 Windows 上用 Nginx + `php-cgi.exe` 跑 Laravel 或其他以 `public/index.php` 为入口的 PHP 项目。机器上已经有一份 Nginx 和一个带 Xdebug 的 PHP。用户不想每次手改 `root`、开两个终端。

第一版只支持 Windows。

## create

`yn-php-dev create` 按顺序询问。必填项空着不能进入下一步。

### 1. Nginx 目录（必填）

用户输入 Nginx 安装目录，里面要能找到 `nginx.exe` 和 `conf\nginx.conf`。例如：

```text
D:\env\nginx-1.30.9\nginx-1.30.9
```

目录不存在，或缺少这两个文件，停在这一步并说明缺什么。

### 2. 项目（必填，可多条）

每一条包含：

- 备注名：启动菜单里显示的名字，不能为空，不能重复
- 项目目录：PHP 入口所在的 `public` 目录，不是项目根目录

目录里必须有 `index.php`。没有就提示重新输入。至少一条。输完一条后询问是否继续添加，直到用户停止。

示例：

```text
storev2 | D:\phpStormProject\storev2_back\public
PDMS    | D:\phpStormProject\pdms3_back\public
```

### 3. 虚拟域名（可选）

用户可以输入域名，例如 `ya.test`。直接回车则不使用域名，站点用本机 IP 访问：`http://127.0.0.1`。

选了域名之后，控制台明确告诉用户：

- 浏览器地址是 `http://这个域名`
- `hosts` 需要有 `127.0.0.1 这个域名`
- 工具这一版不改 `hosts`。写 `hosts` 需要管理员权限，只提示要加的那一行

没选域名时，控制台明确告诉用户：用 `http://127.0.0.1` 打开，不需要 `hosts`。

不使用 `.dev`、`.app` 这类会被浏览器强制跳成 HTTPS 的后缀。用户仍然输入了的话，验证阶段警告：当前 Nginx 只监听 80，浏览器会改去访问 443，页面打不开。

## 验证

三项都问完后，先不改 Nginx。控制台列出一份核对表，每一项标明是否通过，不通过时写明要改哪里。

| 检查项 | 通过 | 不通过时告诉用户 |
| --- | --- | --- |
| Nginx 目录 | 存在 `nginx.exe`、`conf\nginx.conf` | 路径错误，重新执行 create 或改配置文件里的 nginx 路径 |
| 每个项目目录 | 该目录下有 `index.php` | 指出是哪一条备注、当前路径，应改为包含 `index.php` 的 `public` 目录 |
| 域名 | 未填域名，或 `hosts` 里已有 `127.0.0.1 域名` | 给出要写入的那一行。没有这一行时，浏览器找不到本机 |
| PHP | 能在 PATH 里找到 `php-cgi.exe`，或之后询问得到的路径存在 | 写明要安装 PHP，或输入 `php-cgi.exe` 的完整路径 |
| 端口 | 80 和 9000 没被别的程序占用，或占用者就是即将使用的 Nginx / php-cgi | 写明端口、进程名。80 被 IIS 或其他 Nginx 占用时，先停掉那个程序 |

PATH 里找不到 `php-cgi.exe` 时，验证前再追问一次完整路径。这是启动所必需的，不写进「可选域名」那一步，避免用户还没配 PHP 就以为配置已经完成。

核对表打印后，询问「以上是否正确，现在写入 Nginx 配置？」

- 否：配置保存在用户目录，不改 Nginx。用户改完路径或 hosts 后重新执行 create。
- 是：进入同步。

## 同步 Nginx

确认后，按现在这套站点规则写一份配置，并让主配置引用它。

生成的站点文件是 Nginx 目录下的 `conf\yn-php-dev.conf`：

```nginx
server {
    listen       80;
    server_name  ya.test;

    root   D:/phpStormProject/storev2_back/public;
    index  index.php index.html;

    client_max_body_size 32m;

    location / {
        try_files $uri $uri/ /index.php?$query_string;
    }

    location ~ \.php$ {
        fastcgi_pass   127.0.0.1:9000;
        fastcgi_index  index.php;
        include        fastcgi.conf;
    }

    location ~ /\. {
        deny all;
    }
}
```

规则：

- 有域名时，`server_name` 用该域名。`root` 先写成项目列表的第一条，`start` 再按所选项目改写这一行。
- 没选域名时，`listen 80 default_server;`，`server_name _;`。这样 `http://127.0.0.1` 进这个站点。
- PHP 请求转到 `127.0.0.1:9000`，由 `php-cgi.exe -b 127.0.0.1:9000` 执行。
- 路径写成正斜杠。
- `conf\nginx.conf` 的 `http` 块里如果还没有 `include yn-php-dev.conf;`，就加上。
- 写入前执行 `nginx.exe -t`。语法失败则不替换正在使用的配置，并把 Nginx 的报错原文打出来。

没选域名时，Nginx 自带的 `server_name localhost` 也监听了 80。验证阶段要说明：IP 访问会和这份默认站点抢 80。同步时把默认站点的 `listen 80` 改成其他端口（`8088`），原来的欢迎页仍可用，只是不再占 80。改之前在核对表里写明这件事。

## start

```text
yn-php-dev start
```

还没成功执行过 create 时，提示先执行 create，然后退出。

用上下箭头选择备注名，旁边显示 `public` 路径。回车确认，Esc 取消。

选定之后：

1. 把 `yn-php-dev.conf` 的 `root` 改成该项目的 `public` 目录。
2. 若 `php-cgi.exe` 还没在 `127.0.0.1:9000` 监听，则启动它：`php-cgi.exe -b 127.0.0.1:9000`，并设置 `PHP_FCGI_MAX_REQUESTS=10000`。
3. 执行 `nginx.exe -t`。通过后，Nginx 没运行就启动，已运行就 `nginx.exe -s reload`。
4. 打印项目备注、访问地址、实际 `root`。

启动使用的就是 create 里确认过的那份 `php-cgi.exe`。不添加 `-n`，不改 `PHPRC`，因此会加载该 PHP 自带的 `php.ini`。`xdebug.start_with_request=yes` 时，每个请求都会自动去连 PhpStorm 的 `9003`。工具不监听、不占用、不结束 `9003`。

PhpStorm 没开监听时，Xdebug 会等待大约 200 毫秒后继续执行页面。这不是启动失败。

## stop

```text
yn-php-dev stop
```

停掉本工具启动的这两样：

- 配置里那个 Nginx 目录下的 `nginx.exe`
- create 里记录的那个 `php-cgi.exe`

顺序：

1. 在 Nginx 目录执行 `nginx.exe -s quit`，最多等 5 秒。
2. 进程还在，就按进程树强制结束。
3. `php-cgi.exe` 直接按进程树结束。
4. 再看 `80` 和 `9000`。只有占用者仍是上述 Nginx 或这份 `php-cgi.exe` 时才强制结束。别的程序占着端口时，打印进程名和 PID，不杀掉。
5. 结束后打印结果。两者都没了，说明已停止；还在则打印 PID。

不结束 PhpStorm，不结束占用 `9003` 的进程。

## 配置放在哪

全局命令和当前打开的项目目录无关。配置写在：

```text
%USERPROFILE%\.yn-php-dev\config.json
```

其中保存 Nginx 目录、`php-cgi.exe` 路径、域名或「使用 IP」、项目备注和 `public` 路径。`create` 再执行一次会覆盖这份配置，并在覆盖前说明将替换旧配置。

## 不在第一版里

- macOS、Linux、PHP-FPM
- 自动写入 `hosts`
- 自动改项目 `.env` 的 `APP_URL`
- 管理 Xdebug 或 PhpStorm
- 同时用多个域名跑多个项目。第一版是一个站点，`start` 切换 `root`
- 安装 Nginx 或 PHP
