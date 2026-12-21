FROM node:22-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/cricket-engine/package.json packages/cricket-engine/
COPY apps/api/package.json apps/api/

RUN npm ci --workspace=@krikbuzz/shared --workspace=@krikbuzz/cricket-engine --workspace=@krikbuzz/api

COPY packages/shared packages/shared
COPY packages/cricket-engine packages/cricket-engine
COPY apps/api apps/api

RUN npm run build --workspace=@krikbuzz/shared \
  && npm run build --workspace=@krikbuzz/cricket-engine \
  && npm run build --workspace=@krikbuzz/api

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production

COPY --from=builder /app/package.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/packages/shared/package.json ./packages/shared/
COPY --from=builder /app/packages/shared/dist ./packages/shared/dist
COPY --from=builder /app/packages/cricket-engine/package.json ./packages/cricket-engine/
COPY --from=builder /app/packages/cricket-engine/dist ./packages/cricket-engine/dist
COPY --from=builder /app/apps/api/package.json ./apps/api/
COPY --from=builder /app/apps/api/dist ./apps/api/dist
COPY --from=builder /app/apps/api/drizzle ./apps/api/drizzle

WORKDIR /app/apps/api
EXPOSE 3001
CMD ["node", "dist/server.js"]
