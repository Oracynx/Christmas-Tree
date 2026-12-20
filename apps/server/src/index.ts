import fs from 'node:fs';
import path from 'node:path';
import { createApp } from './app.js';
import { ensureAdmin } from './auth.js';
import { getConfig, loadEnvFile } from './config.js';
import { closeDatabase, openDatabase } from './db.js';

async function main(): Promise<void> {
  loadEnvFile();
  const config = getConfig();
  const db = openDatabase(config.dbPath);

  let bootstrap;
  try {
    bootstrap = await ensureAdmin(db, config, new Date());
  } catch (error) {
    closeDatabase(db);
    throw error;
  }

  if (!config.isProduction) {
    console.warn('[warn] 当前以开发模式运行（NODE_ENV 未设为 production）。');
  }

  const app = createApp({ db, config, serveStatic: true });
  const webReady = fs.existsSync(path.join(config.webDistDir, 'index.html'));

  const server = app.listen(config.port, config.host, () => {
    const shownHost = config.host === '0.0.0.0' || config.host === '::' ? 'localhost' : config.host;
    console.log('');
    console.log('  Christmas Tree · 把祝福留在时间里');
    console.log(`  服务地址   http://${shownHost}:${config.port}`);
    console.log(`  运行模式   ${config.nodeEnv}`);
    console.log(`  数据文件   ${config.dbPath}`);
    if (webReady) {
      console.log('  前端页面   已就绪（apps/web/dist）');
    } else if (config.isProduction) {
      console.warn('  [warn] 找不到 apps/web/dist，请先运行 npm run build；当前只提供 API。');
    } else {
      console.log('  前端页面   开发模式：请另开终端运行 npm run dev:web（http://localhost:5173）');
    }
    if (bootstrap.created) {
      console.log(`  管理员     已创建账号 ${bootstrap.username}`);
    }
    if (bootstrap.generatedPassword) {
      console.log('');
      console.log('  ┌────────────────────────────────────────────────────────────┐');
      console.log('  │ 开发模式临时管理员（仅显示于本次启动日志）                 │');
      console.log(`  │ 用户名：${bootstrap.username.padEnd(48)} │`);
      console.log(`  │ 密　码：${bootstrap.generatedPassword.padEnd(48)} │`);
      console.log('  │ 生产部署请设置 ADMIN_USERNAME / ADMIN_PASSWORD，或运行 setup │');
      console.log('  └────────────────────────────────────────────────────────────┘');
    }
    if (!bootstrap.generatedPassword && !bootstrap.created && config.adminPassword) {
      console.log(`  管理员     使用现有管理员账号（ADMIN_PASSWORD 仅在首次初始化时生效）`);
    }
    console.log('');
    if (config.isProduction && config.cookieSecure && !config.publicBaseUrl) {
      console.log('  提示：建议在 .env 中设置 PUBLIC_BASE_URL，以便分享卡片使用正确的绝对地址。');
    }
    if (config.isProduction && config.cookieSecure && !config.trustProxy) {
      console.log('  提示：若通过 Nginx/Caddy 反向代理提供 HTTPS，请把 TRUST_PROXY 设为 1。');
    }
  });

  server.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code === 'EADDRINUSE') {
      console.error(`[fatal] 端口 ${config.port} 已被占用。请在 .env 中修改 PORT，或停止占用该端口的进程。`);
    } else {
      console.error('[fatal] 服务启动失败：', error.message);
    }
    closeDatabase(db);
    process.exit(1);
  });

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`\n[${signal}] 正在安全关闭…`);
    const forceTimer = setTimeout(() => {
      console.warn('[warn] 关闭超时，强制退出。');
      closeDatabase(db);
      process.exit(0);
    }, 5000);
    forceTimer.unref();
    server.close(() => {
      clearTimeout(forceTimer);
      closeDatabase(db);
      console.log('已关闭。');
      process.exit(0);
    });
    server.closeIdleConnections?.();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error('\n[fatal] 启动失败：', message);
  process.exit(1);
});
