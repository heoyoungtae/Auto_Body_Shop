FROM node:22-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
# 번호판 판독(onnxruntime-node)은 리눅스 것만 남긴다(맥·윈도 실행 파일 약 220MB 덜어냄). CUDA 파일은 .npmrc 로 받지 않음
RUN npm ci && rm -rf node_modules/onnxruntime-node/bin/napi-v*/darwin node_modules/onnxruntime-node/bin/napi-v*/win32
COPY . .
# 형식 검사는 병합 전 자동 검사(CI)가 이미 하므로 여기서는 건너뛴다(대표 2026-12-23: 미니 PC에서 검사가 Node 기본 메모리 한도를 넘어 실패).
# 만들기 프로그램 메모리 한도도 4G로 넉넉히
RUN SKIP_TYPECHECK=1 NODE_OPTIONS=--max-old-space-size=4096 npm run build && chown -R node:node /app/.next
ENV NODE_ENV=production STORAGE_DIR=/data/files PORT=3000
EXPOSE 3000
# 보관 폴더 권한을 맞춘 뒤 node 사용자로 내려가 앱을 띄운다(deploy/start.sh)
CMD ["sh", "/app/deploy/start.sh"]
