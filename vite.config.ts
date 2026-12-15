import { defineConfig, loadEnv, type Plugin } from 'vite';

/**
 * Khi chạy `npm run dev`, phục vụ luôn /api/assistant (Trợ lý AI) bằng chính mã
 * máy chủ trong server/assistant-core.ts, để không cần Netlify/Vercel CLI.
 * Khóa ANTHROPIC_API_KEY đọc từ .env.local (KHÔNG có tiền tố VITE_, nên không
 * bao giờ bị đóng gói vào mã trình duyệt).
 */
function assistantDevApi(env: Record<string, string>): Plugin {
  return {
    name: 'safemap-assistant-dev-api',
    configureServer(server) {
      for (const k of ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'OPENAI_MODEL', 'GEMINI_API_KEY', 'GEMINI_MODEL', 'ASSISTANT_ALLOW_GUESTS']) {
        if (env[k] && !process.env[k]) process.env[k] = env[k];
      }
      server.middlewares.use('/api/assistant', async (req, res) => {
        try {
          const mod = await server.ssrLoadModule('/server/assistant-core.ts');
          const chunks: Buffer[] = [];
          for await (const c of req) chunks.push(c as Buffer);
          const headers = new Headers();
          for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
          const request = new Request('http://localhost/api/assistant', {
            method: req.method,
            headers,
            body: req.method === 'GET' || req.method === 'HEAD' ? undefined : Buffer.concat(chunks),
          });
          const opts = mod.optionsFromEnv({ ...env, ...process.env });
          if (env.VITE_USE_EMULATORS === 'true') opts.insecureDecodeTokens = true;
          const response: Response = await mod.handleAssistantRequest(request, opts);
          res.statusCode = response.status;
          response.headers.forEach((v, k) => res.setHeader(k, v));
          res.end(Buffer.from(await response.arrayBuffer()));
        } catch (err) {
          res.statusCode = 500;
          res.setHeader('content-type', 'application/json');
          res.end(JSON.stringify({ error: (err as Error).message }));
        }
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  return {
    plugins: [assistantDevApi(env)],
    define: {
      // Shown in the footer so testers can tell which build is deployed.
      __BUILD_DATE__: JSON.stringify(new Date().toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })),
    },
    build: {
      outDir: 'dist',
      sourcemap: false,
      chunkSizeWarningLimit: 900,
      rollupOptions: {
        output: {
          // Firebase and Leaflet change rarely: separate chunks cache better between deploys.
          manualChunks: {
            firebase: ['firebase/app', 'firebase/auth', 'firebase/firestore', 'firebase/app-check'],
            leaflet: ['leaflet'],
          },
        },
      },
    },
    server: {
      port: 5173,
      open: false,
    },
  };
});
