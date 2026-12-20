#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Build the self-hosted Noto Serif SC display subset for the Christmas Tree UI.

What it does
------------
1. Collects characters from:
   - the built-in BASE_UI copy below (brand, landing, auth, tree page, report,
     owner management, admin, errors, time strings, common punctuation),
   - every .md in docs/,
   - the front-end / core / server sources (when they exist),
   - printable ASCII, digits and a set of CJK / typographic punctuation.
2. Optionally limits the variable `wght` axis of NotoSerifSC-VF.ttf to 400-700.
3. Subsets to WOFF2 with fontTools (pyftsubset) and writes
   apps/web/public/assets/fonts/noto-serif-sc-display.woff2 plus a coverage report
   in design/font-coverage.txt.

Re-run after UI copy changes (it picks up new Chinese/Latin characters from
apps/web/src, packages/core/src and apps/server/src automatically):

    python scripts/subset-fonts.py
    python scripts/subset-fonts.py --source C:/Windows/Fonts/NotoSerifSC-VF.ttf
    python scripts/subset-fonts.py --no-weight-limit

Requirements: `pip install fonttools brotli`
"""
from __future__ import annotations

import argparse
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_SOURCE = Path(r"C:\Windows\Fonts\NotoSerifSC-VF.ttf")
DEFAULT_OUT = ROOT / "apps" / "web" / "public" / "assets" / "fonts" / "noto-serif-sc-display.woff2"
REPORT_PATH = ROOT / "design" / "font-coverage.txt"

# ---------------------------------------------------------------------------
# 1. Built-in static UI copy (brand, landing, auth, tree, report, admin, errors)
# ---------------------------------------------------------------------------
BASE_UI = """
Christmas Tree · A TREE OF WISHES · 圣诞树 · 把祝福，留在时间里
一棵只属于你的圣诞树。把想说的话挂上枝头，等时间到了，再一起拆开。
在平安夜里，把想说的话挂上枝头。等时间到了，再一起拆开。
一盏灯，一句话，一整年的心愿。 安静平安夜，深松林，暖金烛光，手工饰品，旧式贺卡。
每一份祝福，都值得被认真等待。 在揭晓之前，任何人都读不到留言内容。

首页 返回首页 回到首页 去看看 了解更多 开始 立即开始 创建我的圣诞树 我的圣诞树 创建圣诞树
登录 注册 退出 退出登录 修改密码 修改昵称 账号设置 我的账号 账号 管理入口 管理后台
已有账号？ 还没有账号？ 立即登录 立即注册 去登录 去注册 已有账号？去登录 还没有账号？立即注册
登录你的账号 注册新账号 欢迎回来 很高兴认识你 第一次来？ 用用户名和密码，留下一棵属于你的树。

用户名 密码 确认密码 新密码 旧密码 当前密码 记住我 忘记密码？ 忘记密码请联系管理员重置
请输入用户名 请输入密码 请再次输入密码 请输入新密码 请输入当前密码
用户名需为 2–20 位，可包含中英文、数字和下划线 密码至少 8 位 密码需为 8–72 位
两次输入的密码不一致 用户名或密码错误 用户名不正确或密码错误 用户名已被占用 该用户名已被使用
该账号已被禁用 账号已被禁用，请联系管理员 该账号已被管理员禁用 登录成功 注册成功 已退出登录
请先登录 请先登录后再操作 无权限访问 无权限 仅管理员可访问 仅管理员可操作 你没有权限执行此操作
登录中… 注册中… 正在登录… 正在注册… 正在提交… 请稍候 请稍等 加载中… 加载中
登录状态已失效，请重新登录 会话已过期，请重新登录 请重新登录

树名 给树取个名字 给你的树起个名字 例如：写给二零二六的我们 例如：给远方的你
揭晓时间 设置揭晓时间 选择揭晓时间 祝福将在这一刻揭晓 选择一个日期和时间 请选择日期和时间
必须晚于当前时间 揭晓时间必须晚于当前时间 揭晓时间不能超过 400 天后 最多可设置 400 天后
创建后不可修改，请认真选择 创建后不可更改 创建 正在创建… 创建成功 每个用户同时只能有一棵活跃的圣诞树
你已有一棵圣诞树 前往我的圣诞树 你已有一棵进行中的圣诞树 管理我的树 树设置 编辑树名
树名不能为空 树名需为 1–30 个字符 树名不能超过 30 个字符 请填写树名 保存 已保存 保存成功 修改成功

分享 分享链接 分享我的树 复制链接 复制 已复制 复制成功 链接已复制 长按复制 打开链接
分享给朋友 邀请朋友 邀请朋友来挂祝福 打开链接即可留言，无需登录 无需登录 无需注册 直接留言
把链接分享给朋友 让朋友们把祝福挂上枝头 微信 朋友圈 微博 链接 分享码 二维码 下载
倒计时 距离揭晓还有 天 小时 分 秒 还剩 已揭晓 已解锁 未解锁 已封存 等待揭晓 揭晓 时间到了
到点自动揭晓 揭晓时间 已结束 进行中 即将开始 已过期 永久 有效 无效
已拆开 未拆开 已拆 还剩 共 条祝福 共 条留言 最多 48 条 剩余名额 已满 已满员 名额已满
祝福已封存 留言已截止 已截止 此刻，祝福正在路上 时间到了，一起拆开这份心意
树主人 访客 你正在查看自己的树 这是朋友的树 这是你自己的树 给 TA 的祝福 给 TA 写祝福
给 TA 挂上祝福 给 TA 挂祝福 给朋友的树挂上祝福 树主人的话 来自 的祝福 送给 的祝福
写下你的祝福 写下你想对 TA 说的话… 写下你想说的话 写下祝福 祝福内容 祝福 留言
署名 匿名 昵称 显示为 匿名访客 不留下名字 留下你的名字 让 TA 知道是你 你的名字 最多 20 个字符
祝福内容 还可以输入 字 请填写祝福内容 祝福内容不能为空 祝福内容需为 1–500 个字符 内容过长
发送祝福 挂上祝福 送出祝福 发送 正在发送… 发送中… 发送成功 祝福已挂上枝头 已挂上枝头
每棵树最多 48 条祝福 每人最多 5 条 每名发送者最多 5 条 发送间隔 6 秒 两次发送需间隔 6 秒
发送太频繁，请稍后再试 操作太频繁，请稍后再试 请求过于频繁，请稍后再试 请稍后再试
到揭晓时间后才能留言 揭晓后不可再留言 只有揭晓前可以留言 你的祝福将在揭晓后显示
匿名留言不会显示你的身份 匿名身份不会向任何人透露 匿名留言对所有人隐藏身份
看看我的祝福 祝福册 已拆开的祝福 拆开 拆开祝福 拆开它 已拆开，点击再次查看 轻触装饰物，拆开一份祝福
点击树上的装饰物，拆开一份祝福 再拆一个 继续拆 全部拆开 已拆 共 条 重读 再次阅读 再次查看
删除 删除留言 举报 举报留言 确认删除 确认删除这条留言？删除后不可恢复 取消 确定 关闭 返回
上一条 下一条 上一位 下一位 暂无留言 还没有人挂上祝福，把链接分享给朋友吧 成为第一个挂上祝福的人
还没有拆开的祝福 还没有已拆开的祝福 祝福内容已隐藏 无法读取该留言 留言不存在或已被删除 该留言已被删除
加载失败，请重试 加载失败 刷新 重试 网络异常，请稍后重试 网络错误，请检查网络连接 网络连接失败
出错了 发生错误 未知错误 服务器开小差了，请稍后再试 服务器繁忙，请稍后再试 页面加载失败 返回上一页
页面不存在 你访问的页面不存在或已被移动 该圣诞树不存在或已被删除 该圣诞树已被屏蔽 树已屏蔽 已被屏蔽
该分享链接无效 分享链接无效 链接无效 该树已封存 该圣诞树暂不可访问 无法访问 已被封禁 已被删除

举报这条留言 举报 举报原因 垃圾广告 骚扰辱骂 色情低俗 违法有害 侵犯隐私 其他 补充说明 选填
请描述具体情况 最多 100 个字符 提交举报 已提交举报 我们会在核实后处理 感谢你的反馈 举报成功
你已举报过这条留言 该留言已被举报，正在处理中 等待处理 已处理 已忽略 请选择举报原因 举报类型
举报详情 被举报留言 留言内容 留言者 举报人 举报时间 处理时间 原因 说明 处理结果 备注
请填写处理备注 处理备注 忽略 忽略举报 确认忽略 查看留言 查看详情

修改树名 删除圣诞树 删除整棵树 确认删除圣诞树？删除后所有祝福将一并清除，且不可恢复
危险操作 此操作不可恢复 请输入树名确认 请输入你的密码确认 确认删除 取消 我已了解，继续删除
删除成功 已删除 树已删除 删除失败 操作失败 操作成功 成功 提示 警告 信息 系统

管理后台 举报处理 举报管理 用户管理 圣诞树管理 树管理 概览 数据概览 管理概览 后台首页
待处理举报 已处理举报 全部举报 全部 待处理 已处理 已忽略 搜索 搜索用户名 搜索树名 搜索分享码
搜索用户 搜索圣诞树 筛选 重置筛选 输入关键词搜索 按时间排序 按状态筛选 状态 正常 已屏蔽 已删除
已禁用 已启用 启用 禁用 重置密码 设为管理员 设为普通用户 取消管理员 角色 管理员 普通用户
创建时间 更新时间 最近登录 操作 查看 处理 忽略 屏蔽 恢复 解除屏蔽 永久删除 确认永久删除？此操作不可恢复
确认屏蔽该圣诞树？ 确认恢复该圣诞树？ 确认禁用该用户？ 确认启用该用户？ 确认删除该用户？
已屏蔽 已恢复 已禁用 已启用 已删除 密码已重置 新密码 新密码已复制 请妥善保管并告知用户
该用户暂无圣诞树 该用户没有圣诞树 该用户还没有圣诞树 共 位用户 共 棵圣诞树 共 条举报
没有找到相关结果 没有找到 没有待处理的举报 暂无举报 暂无用户 暂无圣诞树 暂无数据 暂无记录
加载更多 上一页 下一页 第 页 每页 条 共 条 记录 显示 到 条 跳转 前往 页 首页 末页
取消 确认 确定要删除该用户吗？ 确定要删除该圣诞树吗？ 已处理 已忽略 处理结果 处理时间
举报人 被举报人 树主人 分享码 树名 用户 用户名 注册时间 留言数 树数量 活跃 已封存
无 暂无 未知 匿名 是的 否 已复制 操作成功 操作失败 保存成功 删除成功 设置成功
退出管理后台 返回前台 管理员账号 当前登录 总用户数 总树数 总留言数 总举报数 今日新增
搜索用户、树名或分享码 支持用户名 / 树名 / 分享码搜索

请输入正确的用户名 用户名不能为空 密码不能为空 密码长度至少为 8 位 密码强度不足
两次输入的密码不一致 用户名已存在 用户名或密码错误 登录失败，请检查用户名和密码
内容不能为空 内容过长 内容包含敏感信息 内容包含链接或联系方式，请修改后重试
请勿发布广告、联系方式或外部链接 请勿填写联系方式、广告或链接 输入有误，请检查后重试
请选择揭晓时间 树名不能为空 不能给自己的树留言 你无法给自己的树留言 树主人不能给自己的树留言
你已向这棵树发送 5 条祝福，感谢你的心意 你已向这棵树发送 5 条祝福 这棵树已经收到 48 条祝福，已满员
这棵树已满员 树主人暂未开放留言 该树尚未到揭晓时间 留言尚未揭晓 请等待揭晓时间 尚未揭晓
该留言已被举报，正在处理中 无法举报自己的留言 仅树主人可查看 仅树主人可操作 仅树主人可拆开
只有树主人可以拆开祝福 只有树主人可以查看祝福内容 请先登录后再操作
请输入 请填写 请选择 请确认 请检查 请修改 请重试 请稍后 请刷新页面 请勿重复提交
最多 最少 至少 不能 不可 无法 不是 不能超过 不能为空 格式不正确 长度不符 已超过

年 月 日 星期 周 一 二 三 四 五 六 日 上午 下午 时 分 秒 今天 明天 昨天 刚刚
分钟前 小时前 天前 周前 月前 年前 已结束 进行中 即将开始 已过期 永久 有效 无效
是 否 的 了 吧 呢 啊 呀 哦 和 与 或 及 请 你 我 他 她 它 们 这 那 个 位 条 棵 份 次 每 共
全部 更多 减少 好 很 太 最新 最近 大小 中 无 有 不 没 已 未 可以 能够 需要 想要 让 把 被 从 到
在 于 为 对 向 给 跟 等 地 得 着 过 来 去 上 下 里 外 前 后 内 间 时候 现在 开始 结束 完成
成功 失败 错误 正常 异常 确认 取消 提交 发送 保存 删除 编辑 修改 查看 搜索 筛选 排序
分页 加载 刷新 重试 返回 关闭 打开 复制 粘贴 分享 举报 屏蔽 恢复 禁用 启用 重置 密码
登录 注册 退出 账号 管理员 用户 圣诞树 祝福 留言 装饰 饰物 装饰物 揭晓 解锁 倒计时
匿名 署名 昵称 链接 分享码 时间 日期 字符 数量 名额 容量 上限 下限 间隔 次数 原因 类型
详情 备注 状态 操作 记录 总数 统计 概览 数据 系统 设置 帮助 反馈 关于 版本 隐私 条款
协议 声明 版权 所有 权利 保留 联系 我们 客服 邮箱 电话 地址 公司 团队 制作 设计 开发
圣诞 平安夜 平安 喜乐 快乐 新年 愿望 心愿 祝福语 愿你 愿所有 美好 如期而至 温柔 温暖
冬夜 烛光 星光 雪 雪花 松林 松枝 松果 暖金 灯串 丝带 蝴蝶结 铃铛 糖果 星星 礼物 礼物盒
挂上 挂 拆开 拆 留 留在 时间 里 一只 一棵 一盏 一片 一句 一年 一整年 一起 一个 一份 一切
愿你被世界温柔以待 愿所有美好如期而至 平安喜乐，万事胜意 圣诞快乐，新年快乐
Merry Christmas and a Happy New Year

·—–…“”‘’「」『』《》〈〉【】（）〔〕；：，。！？、～￥×÷≥≤→←↑↓•©®™°′″
"""

# ASCII + digits + typographic punctuation that the display face should always carry.
ASCII = "".join(chr(c) for c in range(0x20, 0x7F))
EXTRA_PUNCT = "·—–…“”‘’「」『』《》〈〉【】（）〔〕；：，。！？、～￥×÷≥≤→←↑↓•©®™°′″ ' \" " + "　"

SCAN_GLOBS = [
    ("apps/web/src", ("ts", "tsx", "js", "jsx", "css", "html", "json")),
    ("packages/core/src", ("ts", "tsx", "js", "jsx", "json")),
    ("apps/server/src", ("ts", "tsx", "js", "jsx", "json")),
    ("apps/web", ("html",)),
]


def is_kept(ch: str) -> bool:
    o = ord(ch)
    if 0x20 <= o <= 0x7E:  # ASCII
        return True
    if 0x4E00 <= o <= 0x9FFF:  # CJK unified ideographs
        return True
    if 0x3400 <= o <= 0x4DBF:
        return True
    if ch in EXTRA_PUNCT:
        return True
    if 0x3000 <= o <= 0x303F:  # CJK symbols and punctuation
        return True
    if 0xFF00 <= o <= 0xFFEF:  # full-width forms
        return True
    if 0x2010 <= o <= 0x2027:  # dashes, quotes, ellipsis
        return True
    if 0x2190 <= o <= 0x21FF:  # arrows
        return True
    if 0x00A0 <= o <= 0x00FF:  # latin-1 symbols (× ÷ ° © etc.)
        return True
    return False


def collect_chars(base_text: str, extra_files: list[Path]) -> tuple[str, dict[str, int]]:
    texts: dict[str, str] = {"base": base_text}
    for p in extra_files:
        try:
            texts[str(p.relative_to(ROOT))] = p.read_text(encoding="utf-8", errors="ignore")
        except OSError:
            continue
    # Scan only source-like files for CJK/Latin; markdown is scanned too but its
    # ASCII is already covered. We keep every CJK char found, plus ASCII letters.
    chars: set[str] = set()
    counts: dict[str, int] = {}
    for name, text in texts.items():
        for ch in text:
            if is_kept(ch):
                chars.add(ch)
                counts[name] = counts.get(name, 0) + 1
    # Always include ASCII + digits + punctuation set.
    for ch in ASCII + EXTRA_PUNCT:
        chars.add(ch)
    ordered = "".join(sorted(chars))
    return ordered, counts


def find_files() -> list[Path]:
    files: list[Path] = []
    for base, exts in SCAN_GLOBS:
        d = ROOT / base
        if not d.exists():
            continue
        if base == "apps/web":
            p = d / "index.html"
            if p.is_file():
                files.append(p)
            continue
        for f in sorted(d.rglob("*")):
            if f.is_file() and f.suffix.lstrip(".") in exts:
                files.append(f)
    return [p for p in files if p.is_file()]


def run(cmd: list[str]) -> subprocess.CompletedProcess:
    print("  $", " ".join(str(c) for c in cmd[:4]), "…")
    return subprocess.run(cmd, check=True, capture_output=True, text=True, encoding="utf-8", errors="replace")


def main() -> int:
    ap = argparse.ArgumentParser(description="Subset Noto Serif SC for the Christmas Tree UI")
    ap.add_argument("--source", default=str(DEFAULT_SOURCE), help="Path to NotoSerifSC-VF.ttf")
    ap.add_argument("--out", default=str(DEFAULT_OUT), help="Output .woff2 path")
    ap.add_argument("--weight-limit", default="400:700", help="wght range to keep (e.g. 400:700); empty = full axis")
    ap.add_argument("--no-hinting", action="store_true", default=True)
    ap.add_argument("--keep-hinting", dest="no_hinting", action="store_false")
    ap.add_argument("--max-bytes", type=int, default=200 * 1024)
    args = ap.parse_args()

    source = Path(args.source)
    out = Path(args.out)
    if not source.exists():
        print(f"ERROR: font source not found: {source}", file=sys.stderr)
        return 1
    try:
        import fontTools  # noqa: F401
        import brotli  # noqa: F401
    except Exception:
        print("ERROR: missing dependencies. Run: pip install fonttools brotli", file=sys.stderr)
        return 1

    extra = find_files()
    chars, counts = collect_chars(BASE_UI, extra)
    cjk = [c for c in chars if "\u4e00" <= c <= "\u9fff"]
    print(f"[1/4] collected {len(chars)} unique characters ({len(cjk)} CJK) from base copy + {len(extra)} files")
    for name, n in sorted(counts.items()):
        print(f"      {name}: {n} chars")

    with tempfile.TemporaryDirectory(prefix="ct-font-") as tmp:
        tmpdir = Path(tmp)
        src = source
        if args.weight_limit:
            from fontTools.ttLib import TTFont
            from fontTools.varLib import instancer

            lo, hi = (float(x) for x in args.weight_limit.split(":"))
            print(f"[2/4] limiting variable wght axis to {lo:g}-{hi:g} (default 400)")
            font = TTFont(str(source))
            limited = instancer.instantiateVariableFont(font, {"wght": (lo, hi)})
            src = tmpdir / "NotoSerifSC-limited.ttf"
            limited.save(str(src))
            print(f"      temp VF: {src.stat().st_size / 1024:.0f} KB")

        charfile = tmpdir / "chars.txt"
        charfile.write_text(chars, encoding="utf-8")
        cmd = [
            sys.executable, "-m", "fontTools.subset", str(src),
            f"--text-file={charfile}",
            f"--output-file={out}",
            "--flavor=woff2",
            "--layout-features=kern,liga,ccmp,locl,mark,mkmk",
            "--name-IDs=1,2,3,4,5,6,13,14,16,17",
            "--name-languages=0x409",
            "--notdef-outline",
            "--recommended-glyphs",
            "--drop-tables+=DSIG",
            "--no-subset-tables+=fvar,STAT,avar",
        ]
        if args.no_hinting:
            cmd.append("--no-hinting")
        print("[3/4] subsetting to WOFF2 …")
        run(cmd)

    # Verify the result can be re-opened and every requested char that exists in
    # the source is covered by the subset's cmap.
    from fontTools.ttLib import TTFont

    src_font = TTFont(str(source), lazy=True)
    src_cmap = src_font.getBestCmap()
    out_font = TTFont(str(out))
    out_cmap = out_font.getBestCmap()
    missing_in_source = sorted(c for c in chars if ord(c) not in src_cmap)
    missing_in_subset = sorted(c for c in chars if ord(c) in src_cmap and ord(c) not in out_cmap)
    n_glyphs = len(out_font.getGlyphOrder())
    size = out.stat().st_size
    usable = [c for c in chars if ord(c) in src_cmap and c not in "\n\r\t"]
    cjk_usable = [c for c in usable if "\u4e00" <= c <= "\u9fff"]
    axes = [(a.axisTag, a.minValue, a.defaultValue, a.maxValue) for a in out_font["fvar"].axes] if "fvar" in out_font else []
    print(f"[4/4] wrote {out} — {size / 1024:.1f} KB, {n_glyphs} glyphs, {len(usable)} covered chars ({len(cjk_usable)} CJK)")
    print(f"      variable axes: {axes or 'static'}")
    if missing_in_source:
        print(f"      not present in source font ({len(missing_in_source)}): {''.join(missing_in_source)[:120]}")
    if missing_in_subset:
        print(f"      WARNING missing in subset: {''.join(missing_in_subset)[:200]}", file=sys.stderr)
    if size > args.max_bytes:
        print(f"      WARNING: {size / 1024:.1f} KB exceeds target {args.max_bytes / 1024:.0f} KB", file=sys.stderr)
    else:
        print(f"      size OK: under {args.max_bytes / 1024:.0f} KB target")

    # Coverage report for the team (handy when the UI copy changes).
    try:
        REPORT_PATH.parent.mkdir(parents=True, exist_ok=True)
        lines = [
            "Noto Serif SC display subset — coverage report",
            "==============================================",
            f"generated by: scripts/subset-fonts.py",
            f"source      : {source}",
            f"output      : {out.relative_to(ROOT)}",
            f"size        : {size} bytes ({size / 1024:.1f} KB)",
            f"glyphs      : {n_glyphs}",
            f"axes        : {axes or 'static (no fvar)'}",
            f"chars       : {len(usable)} covered ({len(cjk_usable)} CJK, {len(usable) - len(cjk_usable)} other)",
            f"missing in source : {''.join(missing_in_source) or '(none)'}",
            f"missing in subset : {''.join(missing_in_subset) or '(none)'}",
            f"scanned files: {len(extra)}",
            "",
            "Covered characters (CJK):",
            "".join(cjk_usable),
            "",
            "Covered characters (other):",
            "".join(c for c in usable if c not in cjk_usable),
            "",
        ]
        REPORT_PATH.write_text("\n".join(lines), encoding="utf-8")
        print(f"      coverage report: {REPORT_PATH.relative_to(ROOT)}")
    except Exception as e:  # pragma: no cover
        print(f"      (coverage report skipped: {e})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
