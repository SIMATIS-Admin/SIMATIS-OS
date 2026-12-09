FROM node:24-alpine AS whisper
RUN apk add --no-cache git cmake make g++
# Version officielle figée ; binaire CPU portable, sans dépendance au MacBook.
RUN git clone --depth 1 --branch v1.9.6 https://github.com/ggml-org/whisper.cpp.git /whisper \
 && cd /whisper && git checkout 00c1630c14fc8fc187aa4c5ae3975d81ac2e6517 \
 && cmake -B build -DCMAKE_BUILD_TYPE=Release -DGGML_NATIVE=OFF -DGGML_OPENMP=OFF -DBUILD_SHARED_LIBS=OFF -DWHISPER_BUILD_TESTS=OFF \
 && cmake --build build --config Release --target whisper-cli -j2

FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json tsconfig.build.json vite.config.ts ./
COPY src ./src
COPY web ./web
RUN npm run build

FROM node:24-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY drizzle ./drizzle
RUN apk add --no-cache ffmpeg git openssh-client libstdc++
COPY --from=whisper /whisper/build/bin/whisper-cli /usr/local/bin/whisper-cli
USER node
EXPOSE 3000
CMD ["node", "dist/server.js"]
