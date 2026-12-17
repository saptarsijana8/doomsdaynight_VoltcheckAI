FROM node:22-slim
WORKDIR /app
COPY package.json bun.lock* ./
RUN npm install --no-audit --no-fund
COPY . .
RUN npm run build
ENV NODE_ENV=production
EXPOSE 3000
CMD ["sh", "-c", "npx drizzle-kit push --config=src/db/drizzle.config.ts --force && npx tsx server.ts"]
