FROM node:24-bookworm-slim

WORKDIR /app
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
COPY package.json package-lock.json ./
RUN npm ci && ./node_modules/.bin/playwright-core install --with-deps chromium && rm -rf /var/lib/apt/lists/*
COPY prisma.config.ts tsconfig.json ./
COPY prisma ./prisma
COPY scripts/migrate-on-deploy.mjs ./scripts/
COPY shared ./shared
COPY src ./src
COPY public ./public
RUN npm run prisma:generate && npm run build

ENV NODE_ENV=production
USER node
EXPOSE 3000
CMD ["node", "dist/src/server.js"]
