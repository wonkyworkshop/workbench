FROM node:24-alpine AS build
ARG SOURCE_COMMIT=unknown
ENV VITE_SOURCE_COMMIT=$SOURCE_COMMIT
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:24-alpine
WORKDIR /app
RUN apk add --no-cache ffmpeg
ENV NODE_ENV=production
ENV PORT=8080
ENV WORKBENCH_DATA_DIR=/data
COPY package*.json ./
RUN npm ci --omit=dev
COPY server.mjs ./
COPY backend/repository.mjs ./backend/repository.mjs
COPY --from=build /app/dist ./dist
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME ["/data"]
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD wget -q -O /dev/null http://127.0.0.1:8080/api/auth/status || exit 1
CMD ["node", "server.mjs"]
