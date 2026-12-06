import { bindings, defineConfig, defineWorker } from "cf/config";

export default defineConfig({
  worker: defineWorker({
    name: "metodichka-rzd6",
    entrypoint: "vinext/server/fetch-handler",
    compatibilityDate: "2026-10-31",
    compatibilityFlags: ["nodejs_compat"],
    assets: {
      htmlHandling: "none",
      notFoundHandling: "none",
      runWorkerFirst: ["/*", "!/_next/static/*", "!/*/_next/static/*"],
    },
    env: {
      ASSETS: bindings.assets(),
      IMAGES: bindings.images(),
      VINEXT_KV_CACHE: bindings.kv({ id: "2e137f8c4c4c48d084226f284bdab91a" }),

      // Public / non-sensitive
      NEXT_PUBLIC_APP_URL: bindings.text("https://metodichka-rzd6.egorsofronov120452.workers.dev"),
      NEXT_PUBLIC_SUPABASE_URL: bindings.text("https://dxefccrogyqhwvvzfdvf.supabase.co"),
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: bindings.text("sb_publishable_1nSni1LDgK7pxNhR9HKmqg_3C0-HnP8"),
      SUPABASE_URL: bindings.text("https://dxefccrogyqhwvvzfdvf.supabase.co"),
      SUPABASE_PUBLISHABLE_KEY: bindings.text("sb_publishable_1nSni1LDgK7pxNhR9HKmqg_3C0-HnP8"),
      POSTGRES_DATABASE: bindings.text("postgres"),
      POSTGRES_HOST: bindings.text("db.dxefccrogyqhwvvzfdvf.supabase.co"),
      POSTGRES_USER: bindings.text("postgres"),
      GOOGLE_SHEET_ID: bindings.text("1hJNbc8TuU9Plrv8_1Ho5xq8RpXkZ4peFC8_pREO__So"),
      GOOGLE_CLIENT_ID: bindings.text("549758084455-893qcp96f6q0vqkrb9k00o93cftn6kga.apps.googleusercontent.com"),
      NEON_PGHOST=ep-icy-flower-bbhvwnti-pooler.c-15.us-east-1.aws.neon.tech
      NEON_PGDATABASE=neondb
      NEON_DATABASE_URL_UNPOOLED=postgresql://neondb_owner:npg_aSBV7k6oHPgp@ep-icy-flower-bbhvwnti.c-15.us-east-1.aws.neon.tech/neondb?sslmode=require
      NEON_DATABASE_URL=postgresql://neondb_owner:npg_aSBV7k6oHPgp@ep-icy-flower-bbhvwnti-pooler.c-15.us-east-1.aws.neon.tech/neondb?channel_binding=require&sslmode=require
      NEON_PROJECT_ID=little-sound-01884070
      NEON_POSTGRES_USER=neondb_owner
      NEON_POSTGRES_HOST=ep-icy-flower-bbhvwnti-pooler.c-15.us-east-1.aws.neon.tech
      NEON_PGUSER=neondb_owner
      NEON_PGPASSWORD=npg_aSBV7k6oHPgp
      NEON_POSTGRES_PASSWORD=npg_aSBV7k6oHPgp
      NEON_POSTGRES_PRISMA_URL=postgresql://neondb_owner:npg_aSBV7k6oHPgp@ep-icy-flower-bbhvwnti-pooler.c-15.us-east-1.aws.neon.tech/neondb?channel_binding=require&connect_timeout=15&sslmode=require
      NEON_VITE_NEON_AUTH_URL=https://ep-icy-flower-bbhvwnti.neonauth.c-15.us-east-1.aws.neon.tech/neondb/auth
      NEON_POSTGRES_URL_NO_SSL=postgresql://neondb_owner:npg_aSBV7k6oHPgp@ep-icy-flower-bbhvwnti-pooler.c-15.us-east-1.aws.neon.tech/neondb
      NEON_POSTGRES_URL_NON_POOLING=postgresql://neondb_owner:npg_aSBV7k6oHPgp@ep-icy-flower-bbhvwnti.c-15.us-east-1.aws.neon.tech/neondb?channel_binding=require&sslmode=require
      NEON_PGHOST_UNPOOLED=ep-icy-flower-bbhvwnti.c-15.us-east-1.aws.neon.tech
      NEON_POSTGRES_URL=postgresql://neondb_owner:npg_aSBV7k6oHPgp@ep-icy-flower-bbhvwnti-pooler.c-15.us-east-1.aws.neon.tech/neondb?channel_binding=require&sslmode=require
      NEON_POSTGRES_DATABASE=neondb
      NEON_AUTH_BASE_URL=https://ep-icy-flower-bbhvwnti.neonauth.c-15.us-east-1.aws.neon.tech/neondb/auth
      GROQ_API_KEY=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
      // Secrets — значения хранятся в дашборде, здесь только объявление
      GOOGLE_CLIENT_SECRET: bindings.secret(),
      GROQ_API_KEY: bindings.secret(),
      GOOGLE_REFRESH_TOKEN: bindings.secret(),
      GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY: bindings.secret(),
      GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY_2: bindings.secret(),
      POSTGRES_PASSWORD: bindings.secret(),
      POSTGRES_PRISMA_URL: bindings.secret(),
      POSTGRES_URL: bindings.secret(),
      POSTGRES_URL_NON_POOLING: bindings.secret(),
      SUPABASE_ANON_KEY: bindings.secret(),
      SUPABASE_JWT_SECRET: bindings.secret(),
      SUPABASE_SECRET_KEY: bindings.secret(),
      SUPABASE_SERVICE_ROLE_KEY: bindings.secret(),
      VK_SERVICE_TOKEN: bindings.secret(),
    },
  }),
});
