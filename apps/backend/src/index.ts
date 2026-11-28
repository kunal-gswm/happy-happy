import { buildApp } from './server.js';

async function main() {
  const { app, config, dbContext } = await buildApp();

  const shutdown = async () => {
    await app.close();
    await dbContext.close();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  await app.listen({ port: config.port, host: config.host });
  console.log(
    `[${config.appName}] Backend running at http://${config.host}:${config.port} (DB: ${dbContext.mode}, Docs: /docs)`
  );
}

main().catch((err) => {
  console.error('Failed to start backend:', err);
  process.exit(1);
});
