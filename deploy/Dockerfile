FROM node:22-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
RUN npm ci
COPY . .
RUN npm run build && chown -R node:node /app/.next
ENV NODE_ENV=production STORAGE_DIR=/data/files PORT=3000
EXPOSE 3000
# 보관 폴더 권한을 맞춘 뒤 node 사용자로 내려가 앱을 띄운다(deploy/start.sh)
CMD ["sh", "/app/deploy/start.sh"]
