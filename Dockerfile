# Backend container (any Docker host: Railway, Fly.io, a VPS…)
FROM node:22-slim
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY client/package.json client/
RUN npm ci --workspace server --include-workspace-root
COPY shared shared
COPY server server
RUN npm run build -w server
ENV NODE_ENV=production PORT=4000
EXPOSE 4000
CMD ["sh", "-c", "npm run db:migrate -w server && npm run start -w server"]
