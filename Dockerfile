FROM node:22-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force
ENV NODE_ENV=production
COPY proto proto
COPY src src
COPY migrations migrations
COPY --chmod=755 checksum-binary/checksum-generator checksum-binary/checksum-generator
USER node
EXPOSE 3000
CMD ["node", "--experimental-transform-types", "src/server.ts"]
